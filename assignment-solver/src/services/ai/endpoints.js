/**
 * @fileoverview Provider endpoint + protocol registry.
 *
 * models.dev describes providers and their models, but only some entries
 * expose an `api` base URL. This module fills the gaps for well-known
 * providers and decides which wire protocol to speak.
 */

/** Base URLs for providers whose models.dev entry has no `api` field. */
const PROVIDER_BASE_URLS = {
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com/v1",
  google: "https://generativelanguage.googleapis.com/v1beta",
  groq: "https://api.groq.com/openai/v1",
  mistral: "https://api.mistral.ai/v1",
  xai: "https://api.x.ai/v1",
  cerebras: "https://api.cerebras.ai/v1",
  togetherai: "https://api.together.xyz/v1",
  perplexity: "https://api.perplexity.ai",
  deepinfra: "https://api.deepinfra.com/v1/openai",
  cohere: "https://api.cohere.com",
  venice: "https://api.venice.ai/api/v1",
  aihubmix: "https://aihubmix.com/v1",
  vercel: "https://ai-gateway.vercel.sh/v1",
  "github-copilot": "https://api.githubcopilot.com",
};

/** Protocol inferred from the AI SDK package a provider is modelled after. */
const NPM_PROTOCOLS = {
  "@ai-sdk/openai": "openai",
  "@ai-sdk/anthropic": "anthropic",
  "@ai-sdk/google": "gemini",
  "@ai-sdk/azure": "azure",
  "@ai-sdk/cohere": "cohere",
  "@ai-sdk/openai-compatible": "openai",
  "@ai-sdk/amazon-bedrock": "unsupported",
  "@ai-sdk/google-vertex": "unsupported",
  "@ai-sdk/google-vertex/anthropic": "unsupported",
  "@ai-sdk/gateway": "openai",
  "@openrouter/ai-sdk-provider": "openai",
  "@ai-sdk/groq": "openai",
  "@ai-sdk/mistral": "openai",
  "@ai-sdk/xai": "openai",
  "@ai-sdk/cerebras": "openai",
  "@ai-sdk/togetherai": "openai",
  "@ai-sdk/perplexity": "openai",
  "@ai-sdk/deepinfra": "openai",
};

const UNSUPPORTED_PROVIDERS = new Set([
  "amazon-bedrock",
  "google-vertex",
  "google-vertex-anthropic",
]);

const UNSUPPORTED_REASON =
  "This provider needs cloud IAM credentials (AWS/Google Cloud), which a browser extension cannot sign. Use an OpenAI-compatible gateway instead.";

/**
 * Infer the wire protocol for a provider.
 * @param {Object} provider - Raw provider from models.dev
 * @param {string} provider.id
 * @param {string} [provider.npm]
 * @param {string} [provider.api]
 * @returns {"gemini"|"anthropic"|"openai"|"cohere"|"azure"|"unsupported"|"custom"}
 */
export function inferProtocol({ id, npm, api }) {
  if (UNSUPPORTED_PROVIDERS.has(id)) return "unsupported";
  if (id.startsWith("azure")) return "azure";
  if (npm && NPM_PROTOCOLS[npm]) return NPM_PROTOCOLS[npm];
  if (api) return "openai";
  return "custom";
}

/**
 * Resolve the default completion base URL for a provider.
 * @param {Object} provider - Raw provider from models.dev
 * @param {string} provider.id
 * @param {string} [provider.api]
 * @returns {string} Base URL or empty string when the user must supply one
 */
export function resolveEndpoint({ id, api }) {
  return api || PROVIDER_BASE_URLS[id] || "";
}

/**
 * Whether a provider is usable without an API key.
 * @param {string} endpoint - Completion endpoint
 * @returns {boolean}
 */
export function isLocalEndpoint(endpoint) {
  if (!endpoint) return false;
  try {
    const { hostname } = new URL(endpoint);
    return (
      hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname === "0.0.0.0" ||
      hostname === "::1" ||
      hostname.endsWith(".local")
    );
  } catch {
    return false;
  }
}

/**
 * Human readable note for providers that cannot be called directly.
 * @param {string} protocol
 * @returns {string} Note or empty string
 */
export function protocolNote(protocol) {
  return protocol === "unsupported" ? UNSUPPORTED_REASON : "";
}
