from functools import cached_property
from google.adk.agents import LlmAgent
from google.adk.models import Gemini
from google.genai import Client
from google.adk.tools import agent_tool
from google.adk.tools.google_search_tool import GoogleSearchTool
from google.adk.tools import url_context

class GlobalGemini(Gemini):
  """Pins the Vertex AI client to the `global` location.

  gemini-3 series models are only served from `global`; the default ADK
  `Gemini` integration constructs a `google.genai.Client` whose location
  defaults to the AgentEngine instance's region (e.g. `us-central1`) and
  fails with model-not-found for these models. Subclassing per the override
  pattern documented on `google.adk.models.google_llm.Gemini` lets the agent
  keep running in its regional AgentEngine instance while routing the model
  request to the global endpoint.
  """

  @cached_property
  def api_client(self) -> Client:
    return Client(vertexai=True, location="global")

# Define get_reference_folder_metadata tool for Option 3 / Subagent 3
def get_reference_folder_metadata(folder_name: str) -> list:
  """Retrieves files list and metadata for a specified reference folder in Firebase Storage.

  Args:
      folder_name: The name of the reference folder (e.g., 'redoakalpine', 'redoakserengeti', 'selectwhitemaple')
  """
  from firebase_admin import storage
  try:
    bucket = storage.bucket()
    blobs = bucket.list_blobs(prefix=f"{folder_name}/")
    return [
      {
        "name": blob.name,
        "content_type": blob.content_type,
        "size": blob.size,
        "updated": blob.updated.isoformat() if blob.updated else None
      }
      for blob in blobs
    ]
  except Exception as e:
    return [{"error": str(e)}]

# --- Agent Instructions ---

root_agent_instruction = (
    "Intake & Validation: Receives the raw image payload directly from the Cloud Function. "
    "Performs an initial visual scan of the image quality. If the image is blurry, too dark, "
    "out of focus, or otherwise unanalyzable, you must fail the process immediately. Return status 'ERROR' "
    "with an appropriate error code (e.g., 'IMAGE_QUALITY_UNACCEPTABLE') and a descriptive reason. "
    "Otherwise, set status to 'OK' and proceed.\n\n"
    "Baseline Extraction: Identify the dominant base color category (e.g., Woodgrain, Texture).\n\n"
    "Data Packaging & Routing: Package the validated baseline data and original image reference "
    "and route them to the subagents (Species Classifier, Stain Profiler, Firebase Matcher, and React Liaison) "
    "for sequence processing."
)

subagent_1_instruction = (
    "Identify the wood species from the image. You must classify the wood species as either "
    "'Red Oak' or 'Select White Maple'. Do not generate any conversational text, pleasantries, "
    "or markups. Your output must strictly be a single key-value JSON block conforming to: "
    '{"species": "<species_name>"}.'
)

subagent_2_instruction = (
    "Take the species classification output from Subagent 1 and analyze the color profile of the "
    "image to identify the specific stain finish. The possible stains are 'Alpine', 'Serengeti', and "
    "'Chocolate'. Knowing the species helps you accurately distinguish stains (e.g., distinguishing "
    "an 'Alpine' finish from a 'Serengeti' finish on 'Red Oak'). Do not generate any conversational "
    "text, pleasantries, or markups. Your output must strictly be a single key-value JSON block "
    'conforming to: {"stain": "<stain_name>"}.'
)

subagent_3_instruction = (
    "Use the get_reference_folder_metadata tool to read the metadata of the reference folder "
    "corresponding to the identified species and stain. Compare the visual features of the uploaded "
    "image against these reference records. Compute a numerical confidence score (between 0.0 and 1.0) "
    "based on visual similarity. Return a JSON block conforming strictly to: "
    '{"matchedFolder": "<folder_name>", "confidenceScore": <score>}.'
)

subagent_4_instruction = (
    "Receive the outputs from all previous agents (Gateway Agent, Subagent 1, Subagent 2, and Option 3). "
    "Assemble them into a finalized JSON block conforming to this strict JSON structure: "
    '{"status": "OK" | "ERROR", "species": "<species>", "stain": "<stain>", '
    '"matchedFolder": "<folder>", "confidenceScore": <score>}. Your only job is to format this JSON block. "
    "Do not output any markdown code blocks, conversational text, or explanation."
)


# --- Subagent 1 ---
subagent_1__color_classifier_google_search_agent = LlmAgent(
  name='Subagent_1__Color_Classifier_google_search_agent',
  model=GlobalGemini(model='gemini-3.5-flash'),
  description=(
      'Agent specialized in performing Google searches.'
  ),
  sub_agents=[],
  instruction='Use the GoogleSearchTool to find information on the web.',
  tools=[
    GoogleSearchTool()
  ],
)
subagent_1__color_classifier_url_context_agent = LlmAgent(
  name='Subagent_1__Color_Classifier_url_context_agent',
  model=GlobalGemini(model='gemini-3.5-flash'),
  description=(
      'Agent specialized in fetching content from URLs.'
  ),
  sub_agents=[],
  instruction='Use the UrlContextTool to retrieve content from provided URLs.',
  tools=[
    url_context
  ],
)
subagent_1_color_classifier = LlmAgent(
  name='subagent_1_color_classifier',
  model=GlobalGemini(model='gemini-3.5-flash'),
  description=(
      'Identify wood species; output key-value only.'
  ),
  sub_agents=[],
  instruction=subagent_1_instruction,
  tools=[
    agent_tool.AgentTool(agent=subagent_1__color_classifier_google_search_agent),
    agent_tool.AgentTool(agent=subagent_1__color_classifier_url_context_agent)
  ],
)

# --- Subagent 2 ---
subagent_2__firestore_archiver___analytics_google_search_agent = LlmAgent(
  name='Subagent_2__Firestore_Archiver___Analytics_google_search_agent',
  model=GlobalGemini(model='gemini-3.5-flash'),
  description=(
      'Agent specialized in performing Google searches.'
  ),
  sub_agents=[],
  instruction='Use the GoogleSearchTool to find information on the web.',
  tools=[
    GoogleSearchTool()
  ],
)
subagent_2__firestore_archiver___analytics_url_context_agent = LlmAgent(
  name='Subagent_2__Firestore_Archiver___Analytics_url_context_agent',
  model=GlobalGemini(model='gemini-3.5-flash'),
  description=(
      'Agent specialized in fetching content from URLs.'
  ),
  sub_agents=[],
  instruction='Use the UrlContextTool to retrieve content from provided URLs.',
  tools=[
    url_context
  ],
)
subagent_2_firestore_archiver__analytics = LlmAgent(
  name='subagent_2_firestore_archiver__analytics',
  model=GlobalGemini(model='gemini-3.5-flash'),
  description=(
      'Identify stain; leverage species context; output key-value only.'
  ),
  sub_agents=[],
  instruction=subagent_2_instruction,
  tools=[
    agent_tool.AgentTool(agent=subagent_2__firestore_archiver___analytics_google_search_agent),
    agent_tool.AgentTool(agent=subagent_2__firestore_archiver___analytics_url_context_agent)
  ],
)

# --- Subagent 3 ---
subagent_3__the_quality_assurance_focus_google_search_agent = LlmAgent(
  name='Subagent_3__The_Quality_Assurance_Focus_google_search_agent',
  model=GlobalGemini(model='gemini-3.5-flash'),
  description=(
      'Agent specialized in performing Google searches.'
  ),
  sub_agents=[],
  instruction='Use the GoogleSearchTool to find information on the web.',
  tools=[
    GoogleSearchTool()
  ],
)
subagent_3__the_quality_assurance_focus_url_context_agent = LlmAgent(
  name='Subagent_3__The_Quality_Assurance_Focus_url_context_agent',
  model=GlobalGemini(model='gemini-3.5-flash'),
  description=(
      'Agent specialized in fetching content from URLs.'
  ),
  sub_agents=[],
  instruction='Use the UrlContextTool to retrieve content from provided URLs.',
  tools=[
    url_context
  ],
)
subagent_3_the_quality_assurance_focus_2 = LlmAgent(
  name='subagent_3_the_quality_assurance_focus_2',
  model=GlobalGemini(model='gemini-3.5-flash'),
  description=(
      'Compares the analyzed color/texture against reference records. Checks Firebase metadata from stored bucket images to calculate visual similarity score (0.0 to 1.0).'
  ),
  sub_agents=[],
  instruction=subagent_3_instruction,
  tools=[
    get_reference_folder_metadata,
    agent_tool.AgentTool(agent=subagent_3__the_quality_assurance_focus_google_search_agent),
    agent_tool.AgentTool(agent=subagent_3__the_quality_assurance_focus_url_context_agent)
  ],
)

# --- Subagent 4 ---
subagent_4__output_formatter___delivery_liaison_google_search_agent = LlmAgent(
  name='Subagent_4__Output_Formatter___Delivery_Liaison_google_search_agent',
  model=GlobalGemini(model='gemini-3.5-flash'),
  description=(
      'Agent specialized in performing Google searches.'
  ),
  sub_agents=[],
  instruction='Use the GoogleSearchTool to find information on the web.',
  tools=[
    GoogleSearchTool()
  ],
)
subagent_4__output_formatter___delivery_liaison_url_context_agent = LlmAgent(
  name='Subagent_4__Output_Formatter___Delivery_Liaison_url_context_agent',
  model=GlobalGemini(model='gemini-3.5-flash'),
  description=(
      'Agent specialized in fetching content from URLs.'
  ),
  sub_agents=[],
  instruction='Use the UrlContextTool to retrieve content from provided URLs.',
  tools=[
    url_context
  ],
)
subagent_4_output_formatter__delivery_liaison = LlmAgent(
  name='subagent_4_output_formatter__delivery_liaison',
  model=GlobalGemini(model='gemini-3.5-flash'),
  description=(
      'Formats and compiles final JSON payload'
  ),
  sub_agents=[],
  instruction=subagent_4_instruction,
  tools=[
    agent_tool.AgentTool(agent=subagent_4__output_formatter___delivery_liaison_google_search_agent),
    agent_tool.AgentTool(agent=subagent_4__output_formatter___delivery_liaison_url_context_agent)
  ],
)

# --- Gateway Agent (Root Router) ---
gateway_agent__gateway_agent__google_search_agent = LlmAgent(
  name='Gateway_Agent__Gateway_Agent__google_search_agent',
  model=GlobalGemini(model='gemini-3.5-flash'),
  description=(
      'Agent specialized in performing Google searches.'
  ),
  sub_agents=[],
  instruction='Use the GoogleSearchTool to find information on the web.',
  tools=[
    GoogleSearchTool()
  ],
)
gateway_agent__gateway_agent__url_context_agent = LlmAgent(
  name='Gateway_Agent__Gateway_Agent__url_context_agent',
  model=GlobalGemini(model='gemini-3.5-flash'),
  description=(
      'Agent specialized in fetching content from URLs.'
  ),
  sub_agents=[],
  instruction='Use the UrlContextTool to retrieve content from provided URLs.',
  tools=[
    url_context
  ],
)
root_agent = LlmAgent(
  name='Gateway_Agent__Gateway_Agent_',
  model=GlobalGemini(model='gemini-3.5-flash'),
  description=(
      'Agent Name: Gateway Agent: Intake & Validation Router\nFail on poor image quality (dark/blurry) and route'
  ),
  sub_agents=[subagent_1_color_classifier, subagent_2_firestore_archiver__analytics, subagent_3_the_quality_assurance_focus_2, subagent_4_output_formatter__delivery_liaison],
  instruction=root_agent_instruction,
  tools=[
    agent_tool.AgentTool(agent=gateway_agent__gateway_agent__google_search_agent),
    agent_tool.AgentTool(agent=gateway_agent__gateway_agent__url_context_agent)
  ],
)
