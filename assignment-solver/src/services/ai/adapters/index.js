/**
 * @fileoverview Protocol adapter registry.
 */

import { geminiAdapter } from "./gemini.js";
import { openaiAdapter } from "./openai.js";
import { anthropicAdapter } from "./anthropic.js";
import { cohereAdapter } from "./cohere.js";
import { azureAdapter } from "./azure.js";

const ADAPTERS = {
  gemini: geminiAdapter,
  openai: openaiAdapter,
  anthropic: anthropicAdapter,
  cohere: cohereAdapter,
  azure: azureAdapter,
};

/**
 * Get the adapter for a protocol.
 * @param {string} protocol
 * @returns {Object|null} Adapter or null when unsupported
 */
export function getAdapter(protocol) {
  return ADAPTERS[protocol] || null;
}

/**
 * List supported protocols.
 * @returns {string[]}
 */
export function listProtocols() {
  return Object.keys(ADAPTERS);
}
