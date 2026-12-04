/**
 * @fileoverview OpenAI Chat Completions adapter.
 * Also used for every OpenAI-compatible provider (DeepSeek, Groq, xAI,
 * OpenRouter, Mistral, local servers, etc.).
 */

/**
 * Build a chat completions URL from a base endpoint.
 * @param {string} endpoint
 * @returns {string}
 */
function buildChatCompletionsUrl(endpoint) {
  const base = String(endpoint).replace(/\/+$/, "");
  return base.endsWith("/chat/completions") ? base : `${base}/chat/completions`;
}

/**
 * Convert generic parts to chat message content.
 * @param {Array} parts
 * @returns {string|Array}
 */
function toChatContent(parts) {
  const hasImages = parts.some((part) => part.type === "image");
  if (!hasImages) {
    return parts
      .filter((part) => part.type === "text")
      .map((part) => part.text)
      .join("\n\n");
  }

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
 * Reasoning params supported by this model.
 * @param {Object} model
 * @param {string} reasoningLevel
 * @returns {string|null}
 */
function reasoningEffort(model, reasoningLevel) {
  if (!model.reasoning) return null;
  const effort = (model.reasoningOptions || []).find(
    (option) => option.type === "effort",
  );
  if (!effort) return null;

  const allowed = effort.values || ["low", "medium", "high"];
  if (reasoningLevel === "none") {
    return allowed.includes("none") ? "none" : null;
  }
  if (allowed.includes(reasoningLevel)) return reasoningLevel;
  return allowed.includes("medium") ? "medium" : null;
}

/**
 * Build the shared OpenAI-style request body.
 * @param {Object} params
 * @returns {Object}
 */
export function buildOpenAIBody({
  modelId,
  model,
  systemPrompt,
  parts,
  schema,
  schemaName = "response",
  temperature,
  reasoningLevel,
  nativeJsonSchema,
}) {
  const body = {
    model: modelId,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: toChatContent(parts) },
    ],
    stream: false,
  };

  if (model.temperature !== false && typeof temperature === "number") {
    body.temperature = temperature;
  }

  const effort = reasoningEffort(model, reasoningLevel);
  if (effort) body.reasoning_effort = effort;

  if (schema) {
    if (nativeJsonSchema) {
      body.response_format = {
        type: "json_schema",
        json_schema: { name: schemaName, schema, strict: false },
      };
    } else {
      body.response_format = { type: "json_object" };
    }
  }

  return body;
}

/**
 * Parse an OpenAI-style response.
 * @param {Object} data
 * @returns {{text: string, finishReason: string}}
 */
export function parseOpenAIResponse(data) {
  const choice = data?.choices?.[0];
  if (!choice) {
    const message = data?.error?.message;
    throw new Error(message || "No choices returned");
  }

  const content = choice.message?.content;
  let text = "";
  if (typeof content === "string") {
    text = content;
  } else if (Array.isArray(content)) {
    text = content
      .map((part) => part?.text || part?.content || "")
      .filter(Boolean)
      .join("\n");
  }

  const rawFinish = choice.finish_reason || "";
  const finishReason =
    rawFinish === "length"
      ? "MAX_TOKENS"
      : rawFinish === "content_filter"
        ? "BLOCKED"
        : rawFinish;

  if (finishReason === "BLOCKED") {
    throw new Error("Response was blocked by the provider's content filter");
  }

  return { text, finishReason };
}

/**
 * OpenAI protocol adapter.
 */
export const openaiAdapter = {
  id: "openai",
  nativeSchema: true,

  /**
   * @param {Object} params
   * @returns {{url: string, headers: Object, body: Object}}
   */
  build({
    endpoint,
    apiKey,
    providerId,
    modelId,
    model,
    systemPrompt,
    parts,
    schema,
    schemaName,
    temperature,
    reasoningLevel,
  }) {
    const headers = {
      "Content-Type": "application/json",
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    // OpenRouter recommends attribution headers and rejects some requests
    // without an HTTP-Referer in production.
    if (providerId === "openrouter") {
      headers["HTTP-Referer"] = "https://github.com/tashifkhan/MOOC-utils";
      headers["X-Title"] = "Assignment Solver";
    }

    // GitHub Copilot rejects requests that do not identify an editor client.
    if (providerId === "github-copilot") {
      headers["Copilot-Integration-Id"] = "vscode-chat";
      headers["Editor-Version"] = "vscode/1.95.0";
      headers["Editor-Plugin-Version"] = "copilot-chat/0.26.0";
    }

    return {
      url: buildChatCompletionsUrl(endpoint),
      headers,
      body: buildOpenAIBody({
        modelId,
        model,
        systemPrompt,
        parts,
        schema,
        schemaName,
        temperature,
        reasoningLevel,
        nativeJsonSchema: providerId === "openai" && model.structuredOutput,
      }),
    };
  },

  parse: parseOpenAIResponse,
};
