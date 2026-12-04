/**
 * @fileoverview Google Gemini generateContent adapter.
 */

const REASONING_FRACTIONS = {
  low: 0.25,
  medium: 0.5,
  high: 1,
};

/**
 * Build thinking config from models.dev capability metadata.
 * @param {Object} model - Normalized model
 * @param {string} reasoningLevel - none|low|medium|high
 * @returns {Object|undefined} thinkingConfig
 */
function buildThinkingConfig(model, reasoningLevel) {
  if (!model.reasoning || reasoningLevel === "none") return undefined;

  const options = model.reasoningOptions || [];
  const effort = options.find((option) => option.type === "effort");
  if (effort) {
    const allowed = effort.values || ["low", "medium", "high"];
    const level = allowed.includes(reasoningLevel)
      ? reasoningLevel
      : allowed[allowed.length - 1];
    return { thinkingLevel: level };
  }

  const budget = options.find((option) => option.type === "budget_tokens");
  if (budget) {
    const min = Number(budget.min) || 0;
    const max = Number(budget.max) || 24576;
    const fraction = REASONING_FRACTIONS[reasoningLevel] ?? 0.5;
    const value = Math.round(min + (max - min) * fraction);
    return { thinkingBudget: Math.min(Math.max(value, min), max) };
  }

  return undefined;
}

/**
 * Convert generic parts to Gemini parts.
 * @param {Array} parts
 * @returns {Array}
 */
function toGeminiParts(parts) {
  return parts.map((part) => {
    if (part.type === "image") {
      return {
        inline_data: {
          mime_type: part.mimeType || "image/png",
          data: part.data,
        },
      };
    }
    return { text: part.text || "" };
  });
}

/**
 * Gemini protocol adapter.
 */
export const geminiAdapter = {
  id: "gemini",
  nativeSchema: true,

  /**
   * Build a generateContent request.
   * @param {Object} params
   * @returns {{url: string, headers: Object, body: Object}}
   */
  build({
    endpoint,
    apiKey,
    modelId,
    systemPrompt,
    parts,
    schema,
    temperature,
    reasoningLevel,
    model,
  }) {
    const base = String(endpoint)
      .replace(/\/+$/, "")
      .replace(/\/models$/, "");
    const url = base.endsWith(":generateContent")
      ? base
      : `${base}/models/${encodeURIComponent(modelId)}:generateContent`;

    const generationConfig = {};
    if (model.temperature !== false && typeof temperature === "number") {
      generationConfig.temperature = temperature;
    }
    if (schema) {
      generationConfig.responseMimeType = "application/json";
      generationConfig.responseSchema = schema;
    }
    const thinkingConfig = buildThinkingConfig(model, reasoningLevel);
    if (thinkingConfig) {
      generationConfig.thinkingConfig = thinkingConfig;
    }

    return {
      url,
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: "user", parts: toGeminiParts(parts) }],
        generationConfig,
      },
    };
  },

  /**
   * Parse a generateContent response.
   * @param {Object} data
   * @returns {{text: string, finishReason: string}}
   */
  parse(data) {
    const candidate = data?.candidates?.[0];
    if (!candidate) {
      const blockReason = data?.promptFeedback?.blockReason;
      if (blockReason) throw new Error(`Request blocked: ${blockReason}`);
      throw new Error("No candidates returned");
    }

    const text = (candidate.content?.parts || [])
      .map((part) => part?.text)
      .filter(Boolean)
      .join("\n");

    const rawFinish = candidate.finishReason || "";
    const finishReason =
      rawFinish === "MAX_TOKENS"
        ? "MAX_TOKENS"
        : rawFinish === "SAFETY" ||
            rawFinish === "RECITATION" ||
            rawFinish === "BLOCKLIST" ||
            rawFinish === "PROHIBITED_CONTENT"
          ? "BLOCKED"
          : rawFinish;

    if (finishReason === "BLOCKED") {
      throw new Error(`Response was blocked (${rawFinish})`);
    }

    return { text, finishReason };
  },
};
