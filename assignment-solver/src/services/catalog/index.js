/**
 * @fileoverview models.dev catalog service.
 *
 * Fetches every provider and model from https://models.dev/api.json,
 * normalizes the payload into the small shape the extension needs, and
 * caches it in browser storage. No provider list is hardcoded.
 */

import {
  inferProtocol,
  resolveEndpoint,
  protocolNote,
} from "../ai/endpoints.js";

const CATALOG_URL = "https://models.dev/api.json";
const CACHE_VERSION = 3;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Check whether a models.dev model can answer chat-style requests.
 * @param {Object} model
 * @returns {boolean}
 */
function isChatModel(model) {
  const type = model.type || "language";
  if (!["language", "text"].includes(type)) return false;

  const output = model.modalities?.output || ["text"];
  if (!output.includes("text")) return false;

  // Exclude image/audio/video/music generators that happen to include text
  // in their output modalities. Chat models only emit text.
  if (output.some((modality) => modality !== "text")) return false;

  const input = model.modalities?.input || ["text"];
  return input.includes("text");
}

/**
 * Normalize a models.dev model.
 * @param {Object} model
 * @returns {Object}
 */
function normalizeModel(model) {
  const inputModalities = model.modalities?.input || ["text"];
  const cost = model.cost || null;

  return {
    id: model.id,
    name: model.name || model.id,
    family: model.family || "",
    status: model.status || "stable",
    releaseDate: model.release_date || "",
    contextWindow: model.limit?.context || 0,
    maxOutput: model.limit?.output || 0,
    vision: inputModalities.includes("image"),
    inputModalities,
    reasoning: Boolean(model.reasoning),
    reasoningOptions: model.reasoning_options || [],
    structuredOutput: Boolean(model.structured_output),
    temperature: model.temperature !== false,
    cost: cost
      ? {
          input: cost.input ?? null,
          output: cost.output ?? null,
          cacheRead: cost.cache_read ?? null,
          cacheWrite: cost.cache_write ?? null,
        }
      : null,
  };
}

/**
 * Normalize one models.dev provider.
 * @param {string} id
 * @param {Object} provider
 * @returns {Object|null}
 */
function normalizeProvider(id, provider) {
  const models = Object.values(provider.models || {})
    .filter(isChatModel)
    .map(normalizeModel)
    .filter((model) => model.id);

  if (models.length === 0) return null;

  models.sort((a, b) => {
    const aDeprecated = a.status === "deprecated" ? 1 : 0;
    const bDeprecated = b.status === "deprecated" ? 1 : 0;
    if (aDeprecated !== bDeprecated) return aDeprecated - bDeprecated;
    if (a.releaseDate !== b.releaseDate) {
      return b.releaseDate.localeCompare(a.releaseDate);
    }
    return a.name.localeCompare(b.name);
  });

  const protocol = inferProtocol({
    id,
    npm: provider.npm,
    api: provider.api,
  });

  return {
    id,
    name: provider.name || id,
    api: provider.api || "",
    npm: provider.npm || "",
    docs: provider.doc || "",
    env: provider.env || [],
    protocol,
    endpoint: resolveEndpoint({ id, api: provider.api }),
    note: protocolNote(protocol),
    models,
  };
}

/**
 * Normalize a full models.dev payload.
 * @param {Object} payload
 * @param {number} fetchedAt
 * @returns {Object} Catalog
 */
export function normalizeCatalog(payload, fetchedAt = Date.now()) {
  const providers = Object.entries(payload || {})
    .map(([id, provider]) => normalizeProvider(id, provider))
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    version: CACHE_VERSION,
    fetchedAt,
    providers,
    providerCount: providers.length,
    modelCount: providers.reduce(
      (total, provider) => total + provider.models.length,
      0,
    ),
  };
}

/**
 * Create the models.dev catalog service.
 * @param {Object} deps
 * @param {Object} deps.storage - Storage service with catalog methods
 * @param {Function} [deps.fetchImpl] - Fetch implementation
 * @param {Function} [deps.logger] - Optional logger
 * @returns {Object} Catalog service
 */
export function createCatalogService({
  storage,
  fetchImpl = null,
  logger = null,
}) {
  const doFetch = fetchImpl || globalThis.fetch.bind(globalThis);
  const log = logger?.log || (() => {});
  let memory = null;
  let inflight = null;

  async function download() {
    log("Downloading models.dev catalog...");
    const response = await doFetch(CATALOG_URL, {
      headers: { Accept: "application/json" },
    });

    if (!response.ok) {
      throw new Error(
        `models.dev returned ${response.status} ${response.statusText}`,
      );
    }

    const payload = await response.json();
    const catalog = normalizeCatalog(payload, Date.now());
    log(
      `Catalog ready: ${catalog.providerCount} providers, ${catalog.modelCount} models`,
    );
    await storage.saveModelsCatalog(catalog);
    return catalog;
  }

  async function refresh() {
    if (inflight) return inflight;
    inflight = download().finally(() => {
      inflight = null;
    });
    return inflight;
  }

  return {
    /**
     * Get the catalog, using memory, then storage, then models.dev.
     * @param {Object} [options]
     * @param {boolean} [options.force=false] - Skip caches
     * @returns {Promise<Object>} Catalog
     */
    async getCatalog({ force = false } = {}) {
      const now = Date.now();

      if (!force && memory && now - memory.fetchedAt < CACHE_TTL_MS) {
        return memory;
      }

      if (!force) {
        const cached = await storage.getModelsCatalog();
        if (
          cached &&
          cached.version === CACHE_VERSION &&
          now - cached.fetchedAt < CACHE_TTL_MS
        ) {
          log("Using cached models.dev catalog");
          memory = cached;
          return cached;
        }
      }

      try {
        memory = await refresh();
        return memory;
      } catch (error) {
        log(`Catalog refresh failed: ${error.message}`);
        const cached = memory || (await storage.getModelsCatalog());
        if (cached && cached.version === CACHE_VERSION) {
          memory = { ...cached, stale: true };
          return memory;
        }
        throw error;
      }
    },

    /**
     * Find a provider by id.
     * @param {Object} catalog
     * @param {string} providerId
     * @returns {Object|null}
     */
    getProvider(catalog, providerId) {
      if (!catalog || !providerId) return null;
      return (
        catalog.providers.find((provider) => provider.id === providerId) || null
      );
    },

    /**
     * Find a model inside a provider.
     * @param {Object} provider
     * @param {string} modelId
     * @returns {Object|null}
     */
    getModel(provider, modelId) {
      if (!provider || !modelId) return null;
      return provider.models.find((model) => model.id === modelId) || null;
    },

    /**
     * Clear the cached catalog.
     * @returns {Promise<void>}
     */
    async clearCache() {
      memory = null;
      await storage.clearModelsCatalog();
    },
  };
}
