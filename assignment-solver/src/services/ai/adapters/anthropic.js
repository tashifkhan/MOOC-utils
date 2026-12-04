/**
 * @fileoverview Anthropic Messages API adapter.
 */

const ANTHROPIC_VERSION = "2026-10-21";

/**
 * Convert generic parts to Anthropic content blocks.
 * @param {Array} parts
 * @returns {Array}
 */
function toAnthropicContent(parts) {
  return parts.map((part) =>
    part.type === "image"
      ? {
          type: "image",
          source: {
            type: "base64",
            media_type: part.mimeType || "image/png",
            data: part.data,
          },
        }
      : { type: "text", text: part.text || "" },
  );
}

/**
 * Pick a supported effort value from models.dev metadata.
 * @param {Object} model
 * @param {string} reasoningLevel
 * @returns {string|null}
 */
function effortValue(model, reasoningLevel) {
  if (!model.reasoning || reasoningLevel === "none") return null;
  const effort = (model.reasoningOptions || []).find(
    (option) => option.type === "effort",
  );
  if (!effort) return null;
  const allowed = effort.values || ["low", "medium", "high"];
  if (allowed.includes(reasoningLevel)) return reasoningLevel;
  return allowed.includes("medium") ? "medium" : allowed[0];
}

/**
 * Anthropic structured outputs require `additionalProperties: false` on every
 * object. Gemini rejects that keyword, so the transformation happens here and
 * only for Anthropic requests.
 * @param {*} schema
 * @returns {*}
 */
function closeObjects(schema) {
  if (!schema || typeof schema !== "object") return schema;
  if (Array.isArray(schema)) return schema.map(closeObjects);

  const result = { ...schema };
  if (result.properties && typeof result.properties === "object") {
    result.properties = Object.fromEntries(
      Object.entries(result.properties).map(([key, value]) => [
        key,
        closeObjects(value),
      ]),
    );
    result.additionalProperties = false;
  } else if (result.type === "object") {
    result.additionalProperties = false;
  }
  if (result.items) result.items = closeObjects(result.items);
  return result;
}

/**
 * Anthropic protocol adapter.
 */
export const anthropicAdapter = {
  id: "anthropic",
  nativeSchema: true,

  /**
   * @param {Object} params
   * @returns {{url: string, headers: Object, body: Object}}
   */
  build({
    endpoint,
    apiKey,
    modelId,
    model,
    systemPrompt,
    parts,
    schema,
    temperature,
    reasoningLevel,
  }) {
    const url = `${String(endpoint).replace(/\/+$/, "")}/messages`;

    const maxTokens = Math.min(Number(model.maxOutput) || 8192, 16000) || 8192;

    const body = {
      model: modelId,
      max_tokens: maxTokens,
      system: systemPrompt,
      messages: [{ role: "user", content: toAnthropicContent(parts) }],
    };

    if (model.temperature !== false && typeof temperature === "number") {
      body.temperature = Math.min(temperature, 1);
    }

    const effort = effortValue(model, reasoningLevel);
    if (effort) {
      body.thinking = { type: "adaptive" };
      body.output_config = { effort };
    }

    if (schema && model.structuredOutput) {
      body.output_config = {
        ...(body.output_config || {}),
        format: { type: "json_schema", schema: closeObjects(schema) },
      };
    }

    return {
      url,
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": ANTHROPIC_VERSION,
        "anthropic-dangerous-direct-browser-access": "true",
      },
      body,
    };
  },

  /**
   * @param {Object} data
   * @returns {{text: string, finishReason: string}}
   */
  parse(data) {
    const blocks = data?.content || [];
    const text = blocks
      .filter((block) => block?.type === "text")
      .map((block) => block.text)
      .filter(Boolean)
      .join("\n");

    const rawFinish = data?.stop_reason || "";
    const finishReason =
      rawFinish === "max_tokens"
        ? "MAX_TOKENS"
        : rawFinish === "refusal"
          ? "BLOCKED"
          : rawFinish;

    if (finishReason === "BLOCKED") {
      throw new Error("Response was refused by the model");
    }

    return { text, finishReason };
  },
};
