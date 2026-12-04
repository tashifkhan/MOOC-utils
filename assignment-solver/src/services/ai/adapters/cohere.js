/**
 * @fileoverview Cohere v2 chat adapter.
 */

/**
 * Convert generic parts to Cohere content blocks.
 * @param {Array} parts
 * @returns {Array}
 */
function toCohereContent(parts) {
  return parts.map((part) =>
    part.type === "image"
      ? {
          type: "image_url",
          image_url: {
            url: `data:${part.mimeType || "image/png"};base64,${part.data}`,
          },
        }
      : { type: "text", text: part.text || "" },
  );
}

/**
 * Cohere protocol adapter.
 */
export const cohereAdapter = {
  id: "cohere",
  nativeSchema: false,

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
  }) {
    const url = `${String(endpoint).replace(/\/+$/, "")}/v2/chat`;

    const body = {
      model: modelId,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: toCohereContent(parts) },
      ],
    };

    if (model.temperature !== false && typeof temperature === "number") {
      body.temperature = temperature;
    }
    if (schema) {
      body.response_format = { type: "json_object" };
    }

    return {
      url,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body,
    };
  },

  /**
   * @param {Object} data
   * @returns {{text: string, finishReason: string}}
   */
  parse(data) {
    const blocks = data?.message?.content || [];
    const text = blocks
      .filter((block) => block?.type === "text")
      .map((block) => block.text)
      .filter(Boolean)
      .join("\n");

    const rawFinish = data?.finish_reason || "";
    const finishReason =
      rawFinish === "MAX_TOKENS"
        ? "MAX_TOKENS"
        : rawFinish === "COMPLETE"
          ? "stop"
          : rawFinish;

    return { text, finishReason };
  },
};
