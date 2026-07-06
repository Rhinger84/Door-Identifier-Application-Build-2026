const { GoogleGenAI } = require("@google/genai");
const admin = require("firebase-admin");

// Initialize Firebase Admin if not already done
if (!admin.apps.length) {
  admin.initializeApp();
}
const bucket = admin.storage().bucket();

/**
 * Lists files and retrieves metadata from reference folders in storage.
 * @param {string} folderName The name of the reference folder
 * @return {Promise<Array<Object>>} List of file metadata
 */
async function getReferenceFolderMetadata(folderName) {
  console.log(
    `[Tool Call] getReferenceFolderMetadata for folder: ${folderName}`
  );
  try {
    const [files] = await bucket.getFiles({ prefix: `${folderName}/` });
    return files.map((file) => ({
      name: file.name,
      contentType: file.metadata.contentType,
      size: file.metadata.size,
      updated: file.metadata.updated,
    }));
  } catch (err) {
    console.error(`[Tool Error] getReferenceFolderMetadata: ${err.message}`);
    return [];
  }
}

/**
 * Runs the door identification agent pipeline.
 * @param {string} gcsUri Google Cloud Storage URI of the image
 * @param {string} mimeType Mime type of the image
 * @return {Promise<Object>} Final classification metadata
 */
async function runAgentPipeline(gcsUri, mimeType) {
  const apiKey = process.env.GOOGLE_CLOUD_API_KEY || process.env.GEMINI_API_KEY;
  const modelName =
    process.env.GEMINI_MODEL || "gemini-2.5-flash-preview-09-2025";

  if (!apiKey) {
    throw new Error(
      "Missing API Key. Please set GOOGLE_CLOUD_API_KEY or " +
        "GEMINI_API_KEY environment variable."
    );
  }

  const ai = new GoogleGenAI({ apiKey });

  console.log(
    `[Pipeline] Starting pipeline for ${gcsUri} using model ${modelName}`
  );

  // 1. Gateway Agent (Intake)
  console.log("[Pipeline] Invoking Gateway Agent...");
  const gatewayConfig = {
    systemInstruction:
      "You are the Gateway Agent (Intake) for the Door Identifier " +
      "application. Your task is to analyze the door image at the " +
      "provided URI. If the image is blurry, dark, out of focus, or " +
      "otherwise unusable for wood species and stain identification, " +
      "you must fail the process and return a JSON response with status " +
      "'ERROR', and provide an appropriate error code and reason. " +
      "If the image is acceptable, return status 'OK'. Do not include " +
      "any conversational text.",
    responseMimeType: "application/json",
    responseSchema: {
      type: "OBJECT",
      properties: {
        status: { type: "STRING", enum: ["OK", "ERROR"] },
        error: { type: "STRING" },
        reason: { type: "STRING" },
      },
      required: ["status"],
    },
  };

  const gatewayResult = await ai.models.generateContent({
    model: modelName,
    contents: [
      {
        role: "user",
        parts: [
          { text: "Analyze the quality of this image." },
          { fileData: { fileUri: gcsUri, mimeType: mimeType } },
        ],
      },
    ],
    config: gatewayConfig,
  });

  const gatewayOutput = JSON.parse(gatewayResult.text);
  console.log("[Pipeline] Gateway Agent Output:", gatewayOutput);

  if (gatewayOutput.status === "ERROR") {
    return {
      status: "ERROR",
      error: gatewayOutput.error || "IMAGE_QUALITY_UNACCEPTABLE",
      reason: gatewayOutput.reason || "The image is too blurry or dark.",
    };
  }

  // 2. Subagent 1 (Species Wood Identifier)
  console.log("[Pipeline] Invoking Subagent 1 (Species)...");
  const speciesConfig = {
    systemInstruction:
      "You are Subagent 1 (Species Wood Identifier). Your task is " +
      "to identify the species of the door wood from the image. You " +
      "must classify the wood species as either 'Red Oak' or 'Select " +
      "White Maple'. Do not include any conversational text or " +
      "explanation. Only return the species in the required JSON " +
      "schema format.",
    responseMimeType: "application/json",
    responseSchema: {
      type: "OBJECT",
      properties: {
        species: { type: "STRING", enum: ["Red Oak", "Select White Maple"] },
      },
      required: ["species"],
    },
  };

  const speciesResult = await ai.models.generateContent({
    model: modelName,
    contents: [
      {
        role: "user",
        parts: [
          { text: "Identify the wood species of this door." },
          { fileData: { fileUri: gcsUri, mimeType: mimeType } },
        ],
      },
    ],
    config: speciesConfig,
  });

  const speciesOutput = JSON.parse(speciesResult.text);
  console.log("[Pipeline] Subagent 1 (Species) Output:", speciesOutput);

  // 3. Subagent 2 (Stain & Color Profiler)
  console.log("[Pipeline] Invoking Subagent 2 (Stain & Color Profiler)...");
  const stainConfig = {
    systemInstruction:
      "You are Subagent 2 (Stain & Color Profiler). Your task is " +
      "to identify the stain type from the image and the provided wood " +
      "species. Knowing the species helps you distinguish stains " +
      "accurately (e.g. distinguishing an 'Alpine' finish from a " +
      "'Serengeti' finish on 'Red Oak'). The possible stains are " +
      "'Alpine', 'Serengeti', and 'Chocolate'. Do not include any " +
      "conversational text or explanation. Only return the stain in " +
      "the required JSON schema format.",
    responseMimeType: "application/json",
    responseSchema: {
      type: "OBJECT",
      properties: {
        stain: { type: "STRING", enum: ["Alpine", "Serengeti", "Chocolate"] },
      },
      required: ["stain"],
    },
  };

  const stainResult = await ai.models.generateContent({
    model: modelName,
    contents: [
      {
        role: "user",
        parts: [
          {
            text:
              "Identify the wood stain of this door. The identified " +
              `wood species is: "${speciesOutput.species}".`,
          },
          { fileData: { fileUri: gcsUri, mimeType: mimeType } },
        ],
      },
    ],
    config: stainConfig,
  });

  const stainOutput = JSON.parse(stainResult.text);
  console.log("[Pipeline] Subagent 2 (Stain) Output:", stainOutput);

  // 4. Subagent 3 (Firebase Matcher)
  console.log("[Pipeline] Invoking Subagent 3 (Firebase Matcher)...");
  const tools = [
    {
      functionDeclarations: [
        {
          name: "getReferenceFolderMetadata",
          description:
            "Lists files and retrieves metadata for a specified " +
            "reference folder in Firebase Storage",
          parameters: {
            type: "OBJECT",
            properties: {
              folderName: {
                type: "STRING",
                description:
                  "The name of the reference folder (e.g., " +
                  "'redoakalpine', 'redoakserengeti', " +
                  "'selectwhitemaple')",
              },
            },
            required: ["folderName"],
          },
        },
      ],
    },
  ];

  const matcherPrompt =
    "Find the reference folder that best matches this door image. " +
    `The wood species is identified as "${speciesOutput.species}" ` +
    `and the stain is identified as "${stainOutput.stain}". ` +
    "Call the getReferenceFolderMetadata tool for the appropriate " +
    "folder to inspect its reference files metadata, then calculate " +
    "a visual similarity confidence score (from 0.0 to 1.0) compared " +
    "to our reference library.";

  const matcherContents = [
    {
      role: "user",
      parts: [
        { text: matcherPrompt },
        { fileData: { fileUri: gcsUri, mimeType: mimeType } },
      ],
    },
  ];

  let matcherResult = await ai.models.generateContent({
    model: modelName,
    contents: matcherContents,
    config: {
      systemInstruction:
        "You are Subagent 3 (Firebase Matcher). Your task is to " +
        "query metadata from reference folders in Firebase Storage " +
        "using the getReferenceFolderMetadata tool and generate a " +
        "confidence score (0.0 to 1.0) representing visual " +
        "similarity to the reference doors. Output only the " +
        "matched folder and confidence score.",
      tools: tools,
    },
  });

  const functionCalls = matcherResult.functionCalls;
  if (
    functionCalls &&
    functionCalls.length > 0 &&
    functionCalls[0].name === "getReferenceFolderMetadata"
  ) {
    const toolCall = functionCalls[0];
    const folderName = toolCall.args.folderName;
    const toolResult = await getReferenceFolderMetadata(folderName);

    matcherContents.push(matcherResult.candidates[0].content);
    matcherContents.push({
      role: "tool",
      parts: [
        {
          functionResponse: {
            name: "getReferenceFolderMetadata",
            response: { files: toolResult },
          },
        },
      ],
    });

    matcherResult = await ai.models.generateContent({
      model: modelName,
      contents: matcherContents,
      config: {
        systemInstruction:
          "You are Subagent 3 (Firebase Matcher). Your task is to " +
          "query metadata from reference folders in Firebase Storage " +
          "using the getReferenceFolderMetadata tool and generate a " +
          "confidence score (0.0 to 1.0) representing visual " +
          "similarity to the reference doors. Output only the " +
          "matched folder and confidence score in the required JSON " +
          "schema format.",
        tools: tools,
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          properties: {
            matchedFolder: { type: "STRING" },
            confidenceScore: { type: "NUMBER" },
          },
          required: ["matchedFolder", "confidenceScore"],
        },
      },
    });
  }

  const matcherOutput = JSON.parse(matcherResult.text);
  console.log("[Pipeline] Subagent 3 (Matcher) Output:", matcherOutput);

  // 5. Subagent 4 (React Liaison)
  console.log("[Pipeline] Invoking Subagent 4 (React Liaison)...");
  const aggregatedInput = JSON.stringify({
    gateway: gatewayOutput,
    species: speciesOutput,
    stain: stainOutput,
    matcher: matcherOutput,
  });

  const liaisonConfig = {
    systemInstruction:
      "You are Subagent 4 (React Liaison). Your only job is to " +
      "assemble the outputs from the previous agents into a " +
      "finalized JSON block conforming to the strict JSON schema. " +
      "Do not generate any conversational text.",
    responseMimeType: "application/json",
    responseSchema: {
      type: "OBJECT",
      properties: {
        status: { type: "STRING" },
        species: { type: "STRING" },
        stain: { type: "STRING" },
        matchedFolder: { type: "STRING" },
        confidenceScore: { type: "NUMBER" },
      },
      required: [
        "status",
        "species",
        "stain",
        "matchedFolder",
        "confidenceScore",
      ],
    },
  };

  const liaisonResult = await ai.models.generateContent({
    model: modelName,
    contents: [
      {
        role: "user",
        parts: [
          {
            text:
              "Assemble the following agent outputs into a single " +
              `finalized JSON block:\n${aggregatedInput}`,
          },
        ],
      },
    ],
    config: liaisonConfig,
  });

  const liaisonOutput = JSON.parse(liaisonResult.text);
  console.log("[Pipeline] Subagent 4 (Liaison) Output:", liaisonOutput);

  return liaisonOutput;
}

module.exports = {
  runAgentPipeline,
  getReferenceFolderMetadata,
};
