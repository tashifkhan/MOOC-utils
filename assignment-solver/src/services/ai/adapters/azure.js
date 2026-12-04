/**
 * @fileoverview Azure OpenAI adapter.
 * Azure uses deployment-scoped URLs and an `api-key` header instead of
 * a bearer token.
 */

import { buildOpenAIBody, parseOpenAIResponse } from "./openai.js";

const API_VERSION = "2024-10-21";

/**
 * Azure protocol adapter.
 */
export const azureAdapter = {
  id: "azure",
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
    schemaName,
    temperature,
    reasoningLevel,
  }) {
    const base = String(endpoint).replace(/\/+$/, "");
    const url = base.includes("/chat/completions")
      ? base
      : `${base}/openai/deployments/${encodeURIComponent(modelId)}/chat/completions?api-version=${API_VERSION}`;

    return {
      url,
      headers: {
        "Content-Type": "application/json",
        ...(apiKey ? { "api-key": apiKey } : {}),
      },
      body: buildOpenAIBody({
        modelId,
        model,
        systemPrompt,
        parts,
        schema,
        schemaName,
        temperature,
        reasoningLevel,
        nativeJsonSchema: model.structuredOutput,
      }),
    };
  },

  parse: parseOpenAIResponse,
};
