/**
 * @fileoverview Storage service for API keys, model preferences, and cache.
 */

const LEGACY_GEMINI_KEY = "geminiApiKey";

/**
 * Create a storage service.
 * @param {Object} deps
 * @param {Object} deps.storage - Storage adapter
 * @param {Function} [deps.logger] - Optional logger
 * @returns {Object} Storage service
 */
export function createStorageService({ storage, logger = null }) {
  const log = logger?.log || (() => {});

  return {
    // ---------------------------------------------------------------------
    // Provider API keys
    // ---------------------------------------------------------------------

    /**
     * Load every stored provider key.
     * @returns {Promise<Object<string, string>>}
     */
    async getProviderKeys() {
      const result = await storage.get(["providerApiKeys", LEGACY_GEMINI_KEY]);
      const keys = { ...(result.providerApiKeys || {}) };

      // Migrate the old single Gemini key into the Google entry.
      if (!keys.google && result[LEGACY_GEMINI_KEY]) {
        keys.google = result[LEGACY_GEMINI_KEY];
      }
      return keys;
    },

    /**
     * Replace the full provider key map.
     * @param {Object<string, string>} keys
     * @returns {Promise<void>}
     */
    async saveProviderKeys(keys) {
      log("Saving provider keys");
      return storage.set({ providerApiKeys: keys || {} });
    },

    /**
     * Save a key for one provider.
     * @param {string} providerId
     * @param {string} key
     * @returns {Promise<void>}
     */
    async saveApiKey(providerId, key) {
      if (!providerId) throw new Error("providerId is required");
      const keys = await this.getProviderKeys();
      const trimmed = String(key || "").trim();
      if (trimmed) keys[providerId] = trimmed;
      else delete keys[providerId];
      return this.saveProviderKeys(keys);
    },

    /**
     * Read a provider key.
     * @param {string} providerId
     * @returns {Promise<string|null>}
     */
    async getApiKey(providerId) {
      if (!providerId) return null;
      const keys = await this.getProviderKeys();
      return keys[providerId] || null;
    },

    /**
     * Remove a provider key.
     * @param {string} providerId
     * @returns {Promise<void>}
     */
    async removeApiKey(providerId) {
      const keys = await this.getProviderKeys();
      delete keys[providerId];
      return this.saveProviderKeys(keys);
    },

    // ---------------------------------------------------------------------
    // Endpoint overrides
    // ---------------------------------------------------------------------

    /**
     * Read endpoint overrides keyed by provider id.
     * @returns {Promise<Object<string, string>>}
     */
    async getProviderEndpoints() {
      const result = await storage.get("providerEndpoints");
      return result.providerEndpoints || {};
    },

    /**
     * Replace all endpoint overrides.
     * @param {Object<string, string>} endpoints
     * @returns {Promise<void>}
     */
    async saveProviderEndpoints(endpoints) {
      log("Saving provider endpoints");
      return storage.set({ providerEndpoints: endpoints || {} });
    },

    /**
     * Read the endpoint override for one provider.
     * @param {string} providerId
     * @returns {Promise<string|null>}
     */
    async getProviderEndpoint(providerId) {
      const endpoints = await this.getProviderEndpoints();
      return endpoints[providerId] || null;
    },

    // ---------------------------------------------------------------------
    // Model catalog
    // ---------------------------------------------------------------------

    /**
     * Cache the normalized models.dev catalog.
     * @param {Object} catalog
     * @returns {Promise<void>}
     */
    async saveModelsCatalog(catalog) {
      return storage.set({ modelsCatalog: catalog });
    },

    /**
     * Read the cached catalog.
     * @returns {Promise<Object|null>}
     */
    async getModelsCatalog() {
      const result = await storage.get("modelsCatalog");
      return result.modelsCatalog || null;
    },

    /**
     * Drop the cached catalog.
     * @returns {Promise<void>}
     */
    async clearModelsCatalog() {
      return storage.remove("modelsCatalog");
    },

    // ---------------------------------------------------------------------
    // Extraction cache
    // ---------------------------------------------------------------------

    async saveExtraction(data) {
      const cacheEntry = {
        data,
        timestamp: Date.now(),
        url: data.url,
      };
      log("Saving extraction cache");
      return storage.set({ currentExtraction: cacheEntry });
    },

    async getExtraction() {
      const result = await storage.get("currentExtraction");
      return result.currentExtraction?.data || null;
    },

    async clearExtraction() {
      log("Clearing extraction cache");
      return storage.remove("currentExtraction");
    },

    // ---------------------------------------------------------------------
    // User answers
    // ---------------------------------------------------------------------

    async saveAnswers(answers) {
      log("Saving user answers");
      return storage.set({ userAnswers: answers });
    },

    async getAnswers() {
      const result = await storage.get("userAnswers");
      return result.userAnswers || {};
    },

    async clearAnswers() {
      return storage.remove("userAnswers");
    },

    // ---------------------------------------------------------------------
    // Model preferences
    // ---------------------------------------------------------------------

    /**
     * Read extraction/solving provider + model preferences.
     * @returns {Promise<Object>}
     */
    async getModelPreferences() {
      const result = await storage.get("modelPreferences");
      const prefs = result.modelPreferences || {};

      // Migrate the old Gemini-only preference shape.
      const extractionProvider =
        prefs.extractionProvider || (prefs.extractionModel ? "google" : "");
      const solvingProvider =
        prefs.solvingProvider || (prefs.solvingModel ? "google" : "");

      return {
        extractionProvider,
        extractionModel: prefs.extractionModel || "",
        extractionReasoningLevel: prefs.extractionReasoningLevel || "high",
        solvingProvider,
        solvingModel: prefs.solvingModel || "",
        solvingReasoningLevel: prefs.solvingReasoningLevel || "high",
      };
    },

    /**
     * Save extraction/solving preferences.
     * @param {Object} preferences
     * @returns {Promise<void>}
     */
    async saveModelPreferences(preferences) {
      log("Saving model preferences");
      return storage.set({
        modelPreferences: {
          extractionProvider: preferences.extractionProvider || "",
          extractionModel: preferences.extractionModel || "",
          extractionReasoningLevel:
            preferences.extractionReasoningLevel || "high",
          solvingProvider: preferences.solvingProvider || "",
          solvingModel: preferences.solvingModel || "",
          solvingReasoningLevel: preferences.solvingReasoningLevel || "high",
        },
      });
    },

    // ---------------------------------------------------------------------
    // Onboarding and panel preferences
    // ---------------------------------------------------------------------

    /**
     * Whether the first-run setup has been finished or skipped.
     * @returns {Promise<boolean>}
     */
    async getOnboardingComplete() {
      const result = await storage.get("onboardingComplete");
      return Boolean(result.onboardingComplete);
    },

    /**
     * Record whether the first-run setup is done.
     * @param {boolean} [done=true]
     * @returns {Promise<void>}
     */
    async setOnboardingComplete(done = true) {
      return storage.set({ onboardingComplete: Boolean(done) });
    },

    /**
     * Read the saved auto-submit choice.
     * @returns {Promise<boolean|null>} null when the user never chose
     */
    async getAutoSubmit() {
      const result = await storage.get("autoSubmit");
      return typeof result.autoSubmit === "boolean" ? result.autoSubmit : null;
    },

    /**
     * Save the auto-submit choice.
     * @param {boolean} enabled
     * @returns {Promise<void>}
     */
    async saveAutoSubmit(enabled) {
      return storage.set({ autoSubmit: Boolean(enabled) });
    },

    // ---------------------------------------------------------------------
    // Export formats
    // ---------------------------------------------------------------------

    async getFullExtraction() {
      const extraction = await this.getExtraction();
      return extraction || null;
    },

    async getAnswerOnlyExport() {
      const extraction = await this.getExtraction();
      const answers = await this.getAnswers();

      if (!extraction) return null;

      const data = extraction.questions.map((question) => {
        const answer = answers[question.question_id] || {};
        return {
          question_id: question.question_id,
          question: question.question,
          answer_text: answer.answer_text || "",
          answer_option_id:
            answer.answer_option_ids?.length === 1
              ? answer.answer_option_ids[0]
              : answer.answer_option_ids || "",
        };
      });

      return {
        submit_button_id: extraction.submit_button_id,
        data,
      };
    },
  };
}
