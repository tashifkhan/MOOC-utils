/**
 * @fileoverview Provider-agnostic prompts and content part builders.
 */

export const EXTRACTION_SYSTEM_PROMPT = `You are an expert at parsing online course assignments (NPTEL, SWAYAM and similar).
Your task is to:
1. Parse the HTML to extract every answerable question with its type, text and options
2. Use the screenshots to understand the visual layout, diagrams and equations
3. Return structured JSON

The HTML was prepared for you:
- Every control carries a data-as-ref attribute (for example data-as-ref="r12").
- Every question block carries a data-as-q attribute (for example data-as-q="q3").
- Styling, scripts and class names were removed. Do not expect NPTEL class names.

ID rules, in order of preference:
- question_id: the data-as-q of the block that holds the question. Otherwise its id attribute.
- option_id: the data-as-ref of the radio, checkbox or option element. Otherwise its id, otherwise its value.
- input_id: the data-as-ref of the text field, textarea or select. Otherwise its id.
- submit_button_id: the data-as-ref of the control that submits the assignment.
Never invent an ID that does not appear in the HTML.

Question types:
- single_choice: one answer (radio buttons, role="radio", or a select)
- multi_choice: several answers (checkboxes, role="checkbox")
- fill_blank: typed answer (text input, textarea, contenteditable)

For each question, extract:
- question_id
- question_type: single_choice | multi_choice | fill_blank
- question: the full question text, exactly as shown
- choices: Array of {option_id, text} with the visible option text copied exactly (for MCQ/MSQ)
- inputs: Array of {input_id, input_type} (for fill_blank)

Include every question in the HTML, in page order. Skip controls that are not questions, such as search boxes or navigation.

Also extract:
- submit_button_id
- confirm_submit_button_ids: refs or IDs of confirmation dialog buttons, if any are in the HTML

Return ONLY valid JSON.`;

export const SOLVE_SYSTEM_PROMPT = `You are an expert at solving NPTEL course assignments.
Your task is to provide the CORRECT ANSWER for each provided question.

For each question, you MUST provide:
- question_id: The extracted ID
- question_type: The extracted type
- question: The question text
- choices: The extracted choices
- inputs: The extracted inputs
- answer: Object with:
  - answer_option_ids: Array of selected option_id(s)
  - answer_text: The text of the answer
  - confidence: "high", "medium", or "low"
  - reasoning: Brief explanation

IMPORTANT:
- For single_choice: answer_option_ids should have exactly ONE id
- For multi_choice: answer_option_ids should have ALL correct option ids
- For fill_blank: answer_option_ids should contain the input_id, answer_text contains the value to type
- Keep question_id, option_id and input_id values exactly as extracted. The page is filled using them.
- For choice questions, answer_text should repeat the selected option text exactly
- Use the screenshots/images to understand the questions visually (diagrams, equations)

Return ONLY valid JSON.`;

const MAX_IMAGE_BASE64_LENGTH = 4 * 1024 * 1024;

/**
 * Build the JSON schema fallback instruction for providers without native
 * structured output.
 * @param {Object} schema - JSON Schema
 * @returns {string}
 */
export function buildSchemaInstruction(schema) {
  return [
    "Return a single JSON object that matches this JSON Schema exactly.",
    "Do not wrap it in markdown fences. Do not add prose before or after it.",
    JSON.stringify(schema),
  ].join("\n");
}

/**
 * Add screenshots and embedded images to a text prompt as generic parts.
 * @param {Object} options
 * @param {string} options.textPrompt - Base user prompt
 * @param {string} [options.htmlContent] - Page HTML
 * @param {Array} [options.images] - Embedded images from the page
 * @param {Array} [options.screenshots] - Full page screenshots
 * @param {Object} [options.extractedData] - Data to include in the prompt
 * @param {Function} [options.log] - Optional logger
 * @returns {Array} Generic content parts
 */
function buildParts({
  textPrompt,
  htmlContent = null,
  images = [],
  screenshots = [],
  extractedData = null,
  log = () => {},
}) {
  const parts = [];

  if (screenshots && screenshots.length > 0) {
    parts.push({
      type: "text",
      text: `Here are ${screenshots.length} screenshots showing the complete assignment page:`,
    });

    for (const screenshot of screenshots) {
      parts.push({
        type: "image",
        mimeType: screenshot.mimeType || "image/png",
        data: screenshot.base64,
      });
      parts.push({
        type: "text",
        text: `[Screenshot ${screenshot.index} of ${screenshot.total}]`,
      });
    }
  }

  let contentText = textPrompt;
  if (htmlContent) {
    contentText += `\n\nHTML Content:\n${htmlContent}`;
  }
  if (extractedData) {
    contentText += `\n\nExtracted Questions:\n${JSON.stringify(extractedData, null, 2)}`;
  }
  parts.push({ type: "text", text: contentText });

  if (images && images.length > 0) {
    parts.push({
      type: "text",
      text: "Additional embedded images from the assignment:",
    });

    for (const image of images) {
      if (!image.base64) continue;
      if (image.base64.length > MAX_IMAGE_BASE64_LENGTH) {
        log(`Skipping large image: ${image.id}`);
        continue;
      }

      parts.push({
        type: "image",
        mimeType: image.mimeType || "image/png",
        data: image.base64,
      });
      parts.push({
        type: "text",
        text: `[Image from: ${image.id}, alt="${image.alt}", size=${image.width}x${image.height}]`,
      });
    }
  }

  return parts;
}

/**
 * Build extraction parts.
 * @param {Object} options
 * @returns {Array}
 */
export function buildExtractionParts({
  htmlContent,
  pageInfo,
  images = [],
  screenshots = [],
  log,
}) {
  return buildParts({
    textPrompt: `Extract questions from this NPTEL assignment:\nURL: ${pageInfo.url}\nTitle: ${pageInfo.title}`,
    htmlContent,
    images,
    screenshots,
    log,
  });
}

/**
 * Build solving parts.
 * @param {Object} options
 * @returns {Array}
 */
export function buildSolveParts({
  extractionResult,
  images = [],
  screenshots = [],
  log,
}) {
  return buildParts({
    textPrompt: "Solve these NPTEL assignment questions:",
    images,
    screenshots,
    extractedData: extractionResult,
    log,
  });
}
