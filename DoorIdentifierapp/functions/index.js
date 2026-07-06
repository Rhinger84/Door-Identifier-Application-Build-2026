const { setGlobalOptions } = require("firebase-functions");
const { onObjectFinalized } = require("firebase-functions/v2/storage");
const logger = require("firebase-functions/logger");
const admin = require("firebase-admin");
const { VertexAI } = require("@google-cloud/vertexai");

// Initialize Firebase Admin if not already initialized
if (!admin.apps.length) {
  admin.initializeApp();
}
const db = admin.firestore();

// Initialize Vertex AI
// This pulls the project ID dynamically from your Firebase environment
const project = process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT;
const location = 'us-central1'; // Make sure this matches your deployed Vertex AI region
const vertexAI = new VertexAI({ project, location });

// Initialize the Gateway Agent model
// You can adjust the specific Gemini model version here based on your Vertex Studio setup
const gatewayAgent = vertexAI.getGenerativeModel({
  model: 'gemini-1.5-pro-preview-0409', 
  generationConfig: { 
    // Enforcing JSON output ensures Subagent 4 passes data cleanly to Firestore
    responseMimeType: "application/json" 
  }
});

// Set global options for your functions
setGlobalOptions({ maxInstances: 10 });

/**
 * Cloud Storage trigger function to analyze and identify uploaded doors.
 * @param {Object} event Cloud Storage event object
 * @return {Promise<void>}
 */
exports.generateDoorIdentifierMetadata = onObjectFinalized(async (event) => {
  const fileBucket = event.data.bucket;
  const filePath = event.data.name;
  const contentType = event.data.contentType;

  logger.info(`Processing file: ${filePath} in bucket: ${fileBucket}`);

  // 1. Filter: only process images in user_uploads/ directory
  if (!contentType || !contentType.startsWith("image/")) {
    logger.info(`File ${filePath} is not an image. Skipping classification.`);
    return;
  }

  if (!filePath.startsWith("user_uploads/")) {
    logger.info(`File ${filePath} is not in user_uploads/ directory. Skipping classification.`);
    return;
  }

  const gcsUri = `gs://${fileBucket}/${filePath}`;

  try {
    logger.info(`Running Gateway Agent pipeline for ${gcsUri} (${contentType})`);

    // 2. Call the API: Pass the uploaded image URI to the Gateway Agent
    const request = {
      contents: [
        {
          role: 'user',
          parts: [
            { fileData: { fileUri: gcsUri, mimeType: contentType } },
            { text: `System Instruction: You are the Gateway Agent. Validate this door sample image for lighting and blurriness. If it fails, return an error code. If it passes, route it through the analysis pipeline to extract species, stain, and a statistical confidence score against our baseline reference models. Return the output strictly as a JSON object.` }
          ]
        }
      ]
    };

    // 3. Await the Output: Wait for the Subagent 4 final JSON response
    const responseStream = await gatewayAgent.generateContent(request);
    const responseText = responseStream.response.candidates[0].content.parts[0].text;
    
    // Parse the payload returned from Vertex AI
    const result = JSON.parse(responseText);
    logger.info("Pipeline completed. Result:", result);

    // 4. Write to Firestore: Push the formatted JSON directly into the database
    const docRef = await db.collection("door_classifications").add({
      filePath: filePath,
      filename: filePath.split("/").pop(),
      status: result.status || "SUCCESS",
      species: result.species || null,
      stain: result.stain || null,
      matchedFolder: result.matchedFolder || null,
      confidenceScore: result.confidenceScore !== undefined ? result.confidenceScore : null,
      error: result.error || null,
      reason: result.reason || null,
      timestamp: admin.firestore.FieldValue.serverTimestamp(),
    });

    logger.info(`Successfully stored classification document ${docRef.id} in Firestore.`);
    
  } catch (err) {
    logger.error(`Error processing image classification: ${err.message}`);
    
    // Fallback Firestore write for intake failures (e.g., blurry image rejection)
    try {
      await db.collection("door_classifications").add({
        filePath: filePath,
        filename: filePath.split("/").pop(),
        status: "ERROR",
        error: "PIPELINE_ERROR",
        reason: err.message,
        timestamp: admin.firestore.FieldValue.serverTimestamp(),
      });
    } catch (writeErr) {
      logger.error(`Failed to write error status to Firestore: ${writeErr.message}`);
    }
  }
});