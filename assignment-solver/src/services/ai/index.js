/**
 * @fileoverview Generic AI service.
 *
 * Resolves providers/models from the models.dev catalog, builds a request
 * through the right protocol adapter, sends it, and parses JSON output.
 * The service has no knowledge of Gemini-specific endpoints and works for
 * any OpenAI-compatible provider out of the box.
 */

import { getAdapter } from "./adapters/index.js";
import {
  EXTRACTION_ONLY_SCHEMA,
  EXTRACTION_WITH_ANSWERS_SCHEMA,
} from "./schema.js";
import {
  EXTRACTION_SYSTEM_PROMPT,
  SOLVE_SYSTEM_PROMPT,
  buildExtractionParts,
  buildSchemaInstruction,
  buildSolveParts,
} from "./prompts.js";
import { parseModelResponse } from "./parser.js";
import { isLocalEndpoint } from "./endpoints.js";

const QUESTION_TYPES = new Set(["single_choice", "multi_choice", "fill_blank"]);

/**
 * Coerce a value to a string.
 * @param {*} value
 * @returns {string}
 */
function asString(value) {
  if (value === null || value === undefined) return "";
  return String(value);
}

/**
 * Coerce a value to a string array.
 * @param {*} value
 * @returns {string[]}
 */
function asStringArray(value) {
  if (Array.isArray(value)) {
    return value.map(asString).filter(Boolean);
  }
  if (value === null || value === undefined || value === "") return [];
  return [asString(value)];
}

/**
 * Normalize one question extracted by an arbitrary model.
 * @param {Object} question
 * @param {number} index
 * @returns {Object|null}
 */
function normalizeQuestion(question, index) {
  if (!question || typeof question !== "object") return null;

  let questionType = asString(question.question_type);
  if (!QUESTION_TYPES.has(questionType)) {
    const hasChoices =
      Array.isArray(question.choices) && question.choices.length;
    const hasInputs = Array.isArray(question.inputs) && question.inputs.length;
    if (hasInputs) questionType = "fill_blank";
    else if (hasChoices) questionType = "single_choice";
    else questionType = "single_choice";
  }

  const choices = Array.isArray(question.choices)
    ? question.choices
        .map((choice) => ({
          option_id: asString(choice?.option_id ?? choice?.id ?? choice?.value),
          text: asString(choice?.text ?? choice?.label ?? choice?.value),
        }))
        .filter((choice) => choice.option_id || choice.text)
    : [];

  const inputs = Array.isArray(question.inputs)
    ? question.inputs
        .map((input) => ({
          input_id: asString(input?.input_id ?? input?.id),
          input_type: asString(input?.input_type ?? input?.type ?? "text"),
        }))
        .filter((input) => input.input_id)
    : [];

  const answer =
    question.answer && typeof question.answer === "object"
      ? question.answer
      : {};

  return {
    question_id:
      asString(question.question_id ?? question.id) || `q_${index + 1}`,
    question_type: questionType,
    question: asString(question.question ?? question.text),
    choices,
    inputs,
    answer: {
      answer_text: asString(answer.answer_text ?? answer.answer),
      answer_option_ids: asStringArray(
        answer.answer_option_ids ?? answer.option_ids ?? answer.selected,
      ),
      confidence: ["high", "medium", "low"].includes(
        asString(answer.confidence).toLowerCase(),
      )
        ? asString(answer.confidence).toLowerCase()
        : "medium",
      reasoning: asString(answer.reasoning ?? answer.explanation),
    },
  };
}

/**
 * Normalize a parsed model response.
 * @param {Object|Array} parsed
 * @param {string} providerName
 * @returns {Object} Normalized extraction
 */
function normalizeExtraction(parsed, providerName) {
  const source = Array.isArray(parsed) ? { questions: parsed } : parsed;
  if (!source || !Array.isArray(source.questions)) {
    throw new Error(`${providerName} returned JSON without a questions array`);
  }

  const questions = source.questions
    .map((question, index) => normalizeQuestion(question, index))
    .filter(Boolean);

  return {
    submit_button_id: asString(source.submit_button_id),
    confirm_submit_button_ids:
      source.confirm_submit_button_ids &&
      typeof source.confirm_submit_button_ids === "object"
        ? source.confirm_submit_button_ids
        : null,
    questions,
  };
}

/**
 * Replace image parts with text notes for models that cannot read images.
 * Screenshots are dropped. Page images keep a text stand-in so the model
 * knows a figure exists and which question it belongs to.
 * @param {Array} parts
 * @returns {{parts: Array, withheld: number}}
 */
function withholdImages(parts) {
  const result = [];
  let withheld = 0;
  for (let index = 0; index < parts.length; index++) {
    const part = parts[index];
    if (part.type === "image") {
      withheld += 1;
      const next = parts[index + 1];
      const label = next?.type === "text" ? next.text || "" : "";
      if (/^\[Screenshot/.test(label)) {
        index += 1;
      } else if (/^\[Image from:/.test(label)) {
        index += 1;
        result.push({
          type: "text",
          text: label.replace(/^\[Image from:/, "[Figure not shown, from:"),
        });
      }
      continue;
    }

    if (
      part.type === "text" &&
      (/^Here are \d+ screenshots showing/.test(part.text || "") ||
        /^Additional embedded images from/.test(part.text || ""))
    ) {
      continue;
    }

    result.push(part);
  }

  if (withheld > 0) {
    result.unshift({ type: "text", text: TEXT_ONLY_NOTE });
  }
  return { parts: result, withheld };
}

const TEXT_ONLY_NOTE = [
  "You cannot see images in this request. Figures from the page were left out.",
  "Work from the question text, option text and any alt text.",
  'If an answer depends on a figure you cannot see, still pick the most likely option and set confidence to "low".',
].join(" ");

const JSON_REMINDER =
  "Your previous reply was not valid JSON. Reply again with only the JSON object, no prose and no markdown fences.";

/**
 * Request features that a provider may reject even when the catalog says
 * they are supported, in the order they are dropped.
 */
const FEATURE_PATTERNS = [
  [
    "images",
    /image|vision|multimodal|multi-modal|image_url|content.{0,40}(array|list|string)|413|too large|payload/i,
  ],
  [
    "schema",
    /response_format|json_schema|json_object|structured|output_config|format/i,
  ],
  ["temperature", /temperature/i],
  ["reasoning", /reasoning|thinking|effort/i],
];

/**
 * Whether an error is a request the provider refused for its shape, so a
 * plainer request may succeed. Auth, quota and server errors are not.
 * @param {Error} error
 * @returns {boolean}
 */
function isShapeError(error) {
  return [400, 413, 415, 422].includes(error?.status);
}

/**
 * Pick the feature to drop for a rejected request.
 * @param {Error} error
 * @param {Object} features - Features still enabled
 * @returns {string[]} Feature keys to turn off
 */
function featuresToDrop(error, features) {
  const message = `${error?.status || ""} ${error?.message || ""}`;
  for (const [key, pattern] of FEATURE_PATTERNS) {
    if (features[key] && pattern.test(message)) return [key];
  }
  // The error does not name a cause. Try once with everything optional off.
  return Object.keys(features).filter((key) => features[key]);
}

/**
 * Create the AI service.
 * @param {Object} deps
 * @param {Object} deps.catalogService - models.dev catalog service
 * @param {Function} deps.transport - HTTP transport
 * @param {Function} [deps.logger] - Optional logger
 * @returns {Object} AI service
 */
export function createAIService({ catalogService, transport, logger = null }) {
  const log = logger?.log || (() => {});

  /**
   * Send one completion request and parse the JSON response.
   * @param {Object} params
   * @returns {Promise<Object>} Parsed JSON
   */
  async function complete({
    providerId,
    modelId,
    apiKey,
    endpoint,
    systemPrompt,
    parts,
    schema = null,
    schemaName = "response",
    temperature = 0.1,
    reasoningLevel = "none",
    label = "Request",
  }) {
    const catalog = await catalogService.getCatalog();
    const provider = catalogService.getProvider(catalog, providerId);
    if (!provider) {
      throw new Error(`Provider "${providerId}" was not found in the catalog`);
    }

    const model = catalogService.getModel(provider, modelId);
    if (!model) {
      throw new Error(`Model "${modelId}" was not found for ${provider.name}`);
    }

    if (provider.protocol === "unsupported") {
      throw new Error(`${provider.name}: ${provider.note}`);
    }

    const effectiveProtocol =
      provider.protocol === "custom" ? "openai" : provider.protocol;
    const adapter = getAdapter(effectiveProtocol);
    if (!adapter) {
      throw new Error(
        `${provider.name} uses an unsupported protocol (${provider.protocol})`,
      );
    }

    const effectiveEndpoint = (endpoint || provider.endpoint || "").trim();
    if (!effectiveEndpoint) {
      throw new Error(
        `${provider.name} has no completion endpoint. Add one in Settings.`,
      );
    }

    if (!apiKey && !isLocalEndpoint(effectiveEndpoint)) {
      throw new Error(`Add an API key for ${provider.name} in Settings`);
    }

    const features = {
      images: Boolean(model.vision),
      schema: Boolean(schema),
      temperature: typeof temperature === "number",
      reasoning: reasoningLevel !== "none",
    };
    const fallbacks = [];
    let withheld = 0;
    let remindJson = false;

    log(`[${label}] ${provider.name} / ${model.name} via ${effectiveProtocol}`);

    /**
     * Build, send and parse one request with the current feature set.
     * @returns {Promise<Object>}
     */
    const attempt = async () => {
      let sendParts = parts;
      withheld = 0;
      if (!features.images) {
        const stripped = withholdImages(parts);
        sendParts = stripped.parts;
        withheld = stripped.withheld;
        if (withheld) {
          log(`${model.name} gets no images; ${withheld} left out`);
        }
      }
      if (remindJson) {
        sendParts = [...sendParts, { type: "text", text: JSON_REMINDER }];
      }

      const nativeSchema =
        features.schema &&
        (effectiveProtocol === "gemini" ||
          (effectiveProtocol === "anthropic" && model.structuredOutput) ||
          (effectiveProtocol === "azure" && model.structuredOutput) ||
          (effectiveProtocol === "openai" &&
            provider.id === "openai" &&
            model.structuredOutput));

      const finalSystemPrompt =
        schema && !nativeSchema
          ? `${systemPrompt}\n\n${buildSchemaInstruction(schema)}`
          : systemPrompt;

      const request = adapter.build({
        endpoint: effectiveEndpoint,
        apiKey,
        providerId: provider.id,
        modelId,
        model: features.reasoning ? model : { ...model, reasoning: false },
        systemPrompt: finalSystemPrompt,
        parts: sendParts,
        schema: features.schema ? schema : null,
        schemaName,
        temperature: features.temperature ? temperature : undefined,
        reasoningLevel: features.reasoning ? reasoningLevel : "none",
      });

      const response = await transport(request);
      const { text, finishReason } = adapter.parse(response);

      return parseModelResponse({
        text,
        finishReason,
        providerName: provider.name,
      });
    };

    let parsed;
    for (let tries = 0; ; tries++) {
      try {
        parsed = await attempt();
        break;
      } catch (error) {
        if (tries >= 5) throw error;

        // Prose instead of JSON: ask once more, plainly.
        if (
          !error.status &&
          !remindJson &&
          /valid JSON|parse|empty response/i.test(error.message) &&
          !/MAX_TOKENS/.test(error.message)
        ) {
          remindJson = true;
          log(`[${label}] reply was not JSON, asking again`);
          continue;
        }

        if (!isShapeError(error)) throw error;
        const drop = featuresToDrop(error, features);
        if (!drop.length) throw error;
        for (const key of drop) features[key] = false;
        fallbacks.push(...drop);
        log(
          `[${label}] ${provider.name} refused the request, retrying without: ${drop.join(", ")}`,
        );
      }
    }

    return { parsed, meta: { withheld, fallbacks } };
  }

  /**
   * Attach request notes to a normalized result without touching its shape.
   * @param {Object} result
   * @param {Object} meta
   * @returns {Object}
   */
  function withMeta(result, meta) {
    Object.defineProperty(result, "meta", {
      value: meta,
      enumerable: false,
      writable: true,
    });
    return result;
  }

  return {
    /**
     * Extract questions from a page.
     * @param {Object} params
     * @returns {Promise<Object>} Normalized extraction
     */
    async extract({
      providerId,
      modelId,
      apiKey,
      endpoint,
      htmlContent,
      pageInfo,
      images = [],
      screenshots = [],
      reasoningLevel = "high",
    }) {
      const { parsed, meta } = await complete({
        providerId,
        modelId,
        apiKey,
        endpoint,
        systemPrompt: EXTRACTION_SYSTEM_PROMPT,
        parts: buildExtractionParts({
          htmlContent,
          pageInfo,
          images,
          screenshots,
          log,
        }),
        schema: EXTRACTION_ONLY_SCHEMA,
        schemaName: "assignment_extraction",
        temperature: 0.1,
        reasoningLevel,
        label: "Extract",
      });

      return withMeta(normalizeExtraction(parsed, "The model"), meta);
    },

    /**
     * Solve extracted questions.
     * @param {Object} params
     * @returns {Promise<Object>} Normalized extraction with answers
     */
    async solve({
      providerId,
      modelId,
      apiKey,
      endpoint,
      extractionResult,
      images = [],
      screenshots = [],
      reasoningLevel = "high",
    }) {
      const { parsed, meta } = await complete({
        providerId,
        modelId,
        apiKey,
        endpoint,
        systemPrompt: SOLVE_SYSTEM_PROMPT,
        parts: buildSolveParts({
          extractionResult,
          images,
          screenshots,
          log,
        }),
        schema: EXTRACTION_WITH_ANSWERS_SCHEMA,
        schemaName: "assignment_solutions",
        temperature: 0.1,
        reasoningLevel,
        label: "Solve",
      });

      return withMeta(normalizeExtraction(parsed, "The model"), meta);
    },

    /**
     * Look up catalog metadata for a model.
     * @param {string} providerId
     * @param {string} modelId
     * @returns {Promise<Object|null>} Model entry, or null if unknown
     */
    async getModelInfo(providerId, modelId) {
      try {
        const catalog = await catalogService.getCatalog();
        const provider = catalogService.getProvider(catalog, providerId);
        return provider ? catalogService.getModel(provider, modelId) : null;
      } catch (_) {
        return null;
      }
    },

    /**
     * Expose the catalog for callers that need provider/model metadata.
     * @param {Object} [options]
     * @returns {Promise<Object>}
     */
    getCatalog(options) {
      return catalogService.getCatalog(options);
    },

    /**
     * Resolve a provider by id.
     * @param {string} providerId
     * @returns {Promise<Object|null>}
     */
    async getProvider(providerId) {
      const catalog = await catalogService.getCatalog();
      return catalogService.getProvider(catalog, providerId);
    },

    /**
     * Resolve a model inside a provider.
     * @param {string} providerId
     * @param {string} modelId
     * @returns {Promise<Object|null>}
     */
    async getModel(providerId, modelId) {
      const provider = await this.getProvider(providerId);
      return catalogService.getModel(provider, modelId);
    },
  };
}
