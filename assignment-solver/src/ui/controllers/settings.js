/**
 * @fileoverview Settings controller for provider, key, endpoint, and model
 * selection. Every provider and model option comes from the live models.dev
 * catalog; nothing is hardcoded.
 */

import { isLocalEndpoint } from "../../services/ai/endpoints.js";

const REASONING_LABELS = {
  none: "None",
  low: "Low",
  medium: "Med",
  high: "High",
};

const DEFAULT_PREFS = {
  extractionProvider: "",
  extractionModel: "",
  extractionReasoningLevel: "high",
  solvingProvider: "",
  solvingModel: "",
  solvingReasoningLevel: "high",
};

/**
 * Format a context window size.
 * @param {number} tokens
 * @returns {string}
 */
function formatTokens(tokens) {
  if (!tokens) return "—";
  if (tokens >= 1_000_000) {
    const millions = tokens / 1_000_000;
    return `${Number.isInteger(millions) ? millions : millions.toFixed(1)}M`;
  }
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}K`;
  return String(tokens);
}

/**
 * Format a relative timestamp.
 * @param {number} timestamp
 * @returns {string}
 */
function relativeTime(timestamp) {
  if (!timestamp) return "never";
  const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

/**
 * Build a concise model summary.
 * @param {Object} model
 * @returns {string}
 */
function modelMeta(model) {
  const bits = [
    model.vision ? "Vision" : "Text only",
    `${formatTokens(model.contextWindow)} context`,
  ];
  if (model.reasoning) bits.push("Reasoning");
  bits.push(model.structuredOutput ? "JSON schema" : "JSON mode");
  if (model.cost?.input != null && model.cost?.output != null) {
    bits.push(`$${model.cost.input}/$${model.cost.output} per 1M`);
  }
  return bits.join(", ");
}

/**
 * Pick a sensible default model for a purpose from the catalog.
 * Shared with onboarding so both pick the same models.
 * @param {Object} provider
 * @param {"extraction"|"solving"} purpose
 * @returns {string} Model id
 */
export function pickDefaultModel(provider, purpose) {
  const available = provider.models.filter(
    (model) => model.status !== "deprecated",
  );
  const withVision = available.filter((model) => model.vision);
  const pool = withVision.length > 0 ? withVision : available;
  const patterns =
    purpose === "extraction"
      ? [/flash/i, /mini/i, /lite/i, /haiku/i, /small/i]
      : [/pro/i, /opus/i, /max/i, /large/i, /reasoning/i];

  for (const pattern of patterns) {
    const match = pool.find(
      (model) => pattern.test(model.id) || pattern.test(model.name),
    );
    if (match) return match.id;
  }

  return pool[0]?.id || available[0]?.id || "";
}

/**
 * Create the settings controller.
 * @param {Object} deps
 * @param {Object} deps.elements - DOM elements
 * @param {Object} deps.storage - Storage service
 * @param {Object} deps.catalogService - models.dev catalog service
 * @param {Function} [deps.logger] - Optional logger
 * @returns {Object} Settings controller
 */
export function createSettingsController({
  elements,
  storage,
  catalogService,
  logger = null,
}) {
  const log = logger?.log || (() => {});

  let catalog = null;
  let providerKeys = {};
  let endpointOverrides = {};
  let preferences = { ...DEFAULT_PREFS };
  let activeKeyProviderId = null;
  let loading = false;

  /**
   * Show a status message inside the modal footer.
   * @param {string} message
   * @param {"error"|"success"|"muted"} [type="muted"]
   */
  function setStatus(message, type = "muted") {
    if (!elements.settingsStatus) return;
    elements.settingsStatus.textContent = message || "";
    elements.settingsStatus.dataset.type = type;
  }

  /**
   * Find a provider in the loaded catalog.
   * @param {string} providerId
   * @returns {Object|null}
   */
  function getProvider(providerId) {
    return catalogService.getProvider(catalog, providerId);
  }

  /**
   * Find a model for a provider.
   * @param {string} providerId
   * @param {string} modelId
   * @returns {Object|null}
   */
  function getModel(providerId, modelId) {
    return catalogService.getModel(getProvider(providerId), modelId);
  }

  /**
   * Fall back to a provider that is already configured or Google.
   * @returns {string}
   */
  function fallbackProviderId() {
    if (!catalog) return "";
    const configured = catalog.providers.find(
      (provider) => providerKeys[provider.id],
    );
    if (configured) return configured.id;
    const google = catalog.providers.find(
      (provider) => provider.id === "google",
    );
    return google?.id || catalog.providers[0]?.id || "";
  }

  /**
   * Render the provider catalog list.
   */
  function renderProviderList() {
    const container = elements.catalogProviderList;
    if (!container || !catalog) return;

    container.textContent = "";
    if (catalog.providers.length === 0) {
      const empty = document.createElement("div");
      empty.className = "provider-catalog-empty";
      empty.textContent = "models.dev returned no providers.";
      container.appendChild(empty);
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const provider of catalog.providers) {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "provider-row";
      row.dataset.provider = provider.id;
      row.title =
        provider.endpoint || "No default endpoint; add one in settings";
      if (provider.id === activeKeyProviderId) row.classList.add("selected");
      if (provider.protocol === "unsupported") row.classList.add("unsupported");

      const main = document.createElement("span");
      main.className = "provider-row-main";

      const name = document.createElement("span");
      name.className = "provider-row-name";
      name.textContent = provider.name;

      const meta = document.createElement("span");
      meta.className = "provider-row-meta";
      meta.textContent = `${provider.models.length} models, ${
        provider.protocol === "unsupported" ? "cloud access" : provider.protocol
      }`;

      main.append(name, meta);

      const side = document.createElement("span");
      side.className = "provider-row-side";
      const dot = document.createElement("span");
      dot.className = "provider-dot";
      if (providerKeys[provider.id]) {
        dot.classList.add("has-key");
        dot.title = "API key saved";
      } else if (provider.env.length === 0) {
        dot.classList.add("no-key-needed");
        dot.title = "No API key listed";
      }
      side.appendChild(dot);

      row.append(main, side);
      fragment.appendChild(row);
    }
    container.appendChild(fragment);

    // Keep the active provider visible when the list has been re-rendered.
    const selected = container.querySelector(".provider-row.selected");
    if (selected) {
      const containerRect = container.getBoundingClientRect();
      const selectedRect = selected.getBoundingClientRect();
      if (containerRect.height > 0) {
        container.scrollTop +=
          selectedRect.top -
          containerRect.top -
          container.clientHeight / 2 +
          selectedRect.height / 2;
      }
    }
  }

  /**
   * Render catalog summary + counters.
   * @param {Object} [error]
   */
  function renderCatalogSummary(error = null) {
    if (error) {
      if (elements.catalogSummaryTitle) {
        elements.catalogSummaryTitle.textContent = "models.dev unavailable";
      }
      if (elements.catalogSummaryMeta) {
        elements.catalogSummaryMeta.textContent = error.message;
      }
      if (elements.catalogStatus) {
        elements.catalogStatus.textContent = "Sync failed";
      }
      return;
    }
    if (!catalog) return;

    const keyCount = Object.keys(providerKeys).length;
    if (elements.catalogSummaryTitle) {
      elements.catalogSummaryTitle.textContent = `${catalog.providerCount} providers from models.dev`;
    }
    if (elements.catalogSummaryMeta) {
      elements.catalogSummaryMeta.textContent = `${catalog.modelCount.toLocaleString()} text models, ${keyCount} key${
        keyCount === 1 ? "" : "s"
      } configured`;
    }
    if (elements.catalogProviderCount) {
      elements.catalogProviderCount.textContent = catalog.providerCount;
    }
    if (elements.catalogModelCount) {
      elements.catalogModelCount.textContent =
        catalog.modelCount.toLocaleString();
    }
    if (elements.catalogKeyCount) {
      elements.catalogKeyCount.textContent = keyCount;
    }
    if (elements.catalogStatus) {
      elements.catalogStatus.textContent = `Synced ${relativeTime(
        catalog.fetchedAt,
      )}${catalog.stale ? " (cached)" : ""}`;
    }
  }

  /**
   * Render provider options into a select.
   * @param {HTMLSelectElement} select
   * @param {string} selectedId
   */
  function renderProviderOptions(select, selectedId) {
    if (!select) return;
    select.textContent = "";

    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "Choose provider…";
    select.appendChild(placeholder);

    for (const provider of catalog.providers) {
      const option = document.createElement("option");
      option.value = provider.id;

      let suffix = `, ${provider.models.length} models`;
      if (providerKeys[provider.id]) suffix += ", key";
      if (provider.protocol === "unsupported") suffix += ", cloud access";
      else if (!provider.endpoint && provider.protocol !== "azure") {
        suffix += ", endpoint needed";
      }
      option.textContent = `${provider.name}${suffix}`;
      select.appendChild(option);
    }

    select.value = selectedId || "";
    select.disabled = false;
  }

  /**
   * Render model options for a provider.
   * @param {HTMLSelectElement} select
   * @param {string} providerId
   * @param {string} preferredId
   * @param {"extraction"|"solving"} purpose
   */
  function renderModelOptions(select, providerId, preferredId, purpose) {
    if (!select) return;
    select.textContent = "";

    const provider = getProvider(providerId);
    if (!provider) {
      const placeholder = document.createElement("option");
      placeholder.value = "";
      placeholder.textContent = "Select a provider";
      select.appendChild(placeholder);
      select.disabled = true;
      return;
    }

    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "Choose model…";
    select.appendChild(placeholder);

    const ids = new Set();
    for (const model of provider.models) {
      ids.add(model.id);
      const option = document.createElement("option");
      option.value = model.id;
      const suffix =
        model.status === "deprecated"
          ? ", deprecated"
          : `, ${formatTokens(model.contextWindow)} ctx`;
      option.textContent = `${model.name}${suffix}`;
      if (model.status === "deprecated") option.classList.add("deprecated");
      select.appendChild(option);
    }

    if (preferredId && !ids.has(preferredId)) {
      const custom = document.createElement("option");
      custom.value = preferredId;
      custom.textContent = `${preferredId}, custom`;
      select.appendChild(custom);
    }

    const fallback = pickDefaultModel(provider, purpose);
    select.value = preferredId || fallback;
    select.disabled = false;
  }

  /**
   * Update the small metadata line under a model picker.
   * @param {string} providerId
   * @param {string} modelId
   * @param {HTMLElement} metaEl
   * @param {HTMLSelectElement} reasoningSelect
   * @param {HTMLElement} reasoningLabel
   */
  function updateModelMeta(
    providerId,
    modelId,
    metaEl,
    reasoningSelect,
    reasoningLabel,
  ) {
    const provider = getProvider(providerId);
    const model = getModel(providerId, modelId);

    if (!provider || !model) {
      if (metaEl) metaEl.textContent = "Select a provider and model.";
      if (reasoningSelect) reasoningSelect.disabled = true;
      if (reasoningLabel) reasoningLabel.textContent = "Not supported";
      return;
    }

    let text = modelMeta(model);
    if (provider.protocol === "unsupported") {
      text = provider.note;
    } else if (!provider.endpoint && provider.protocol !== "azure") {
      text += ", add an endpoint";
    }
    if (metaEl) metaEl.textContent = text;

    if (reasoningSelect) {
      reasoningSelect.disabled = !model.reasoning;
      if (!model.reasoning) {
        reasoningLabel.textContent = "Not supported";
      } else {
        reasoningLabel.textContent =
          REASONING_LABELS[reasoningSelect.value] || "High";
      }
    }
  }

  /**
   * Update the reasoning badge label from its select.
   * @param {HTMLSelectElement} select
   * @param {HTMLElement} label
   */
  function syncReasoningLabel(select, label) {
    if (!select || !label) return;
    label.textContent = REASONING_LABELS[select.value] || "High";
  }

  /**
   * Load the key panel for a provider.
   * @param {string} providerId
   * @param {boolean} [commit=true]
   */
  function setKeyProvider(providerId, commit = true) {
    if (commit) commitKeyPanel();

    const provider = getProvider(providerId);
    if (!provider) {
      activeKeyProviderId = null;
      if (elements.apiKeyProviderSelect) {
        elements.apiKeyProviderSelect.value = "";
      }
      if (elements.apiKeyInput) {
        elements.apiKeyInput.value = "";
        elements.apiKeyInput.placeholder = "Select a provider first";
      }
      if (elements.endpointInput) elements.endpointInput.value = "";
      if (elements.providerStatusBadge) {
        elements.providerStatusBadge.textContent = "No provider selected";
        elements.providerStatusBadge.dataset.state = "muted";
      }
      return;
    }

    activeKeyProviderId = provider.id;
    if (elements.apiKeyProviderSelect) {
      elements.apiKeyProviderSelect.value = provider.id;
    }
    if (elements.apiKeyInput) {
      elements.apiKeyInput.value = providerKeys[provider.id] || "";
      elements.apiKeyInput.placeholder = `Enter ${provider.name} API key`;
    }
    if (elements.endpointInput) {
      elements.endpointInput.value =
        endpointOverrides[provider.id] || provider.endpoint || "";
    }

    // Key hint with a docs link.
    if (elements.apiKeyHint) {
      elements.apiKeyHint.textContent = "";
      if (provider.docs) {
        elements.apiKeyHint.append("Get a key from the provider. ");
        const link = document.createElement("a");
        link.href = provider.docs;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = "Open provider docs";
        elements.apiKeyHint.appendChild(link);
      } else {
        elements.apiKeyHint.append("Keys stay in this browser.");
      }
    }

    if (elements.endpointHint) {
      elements.endpointHint.textContent = provider.endpoint
        ? "Default endpoint resolved from models.dev. Edit for proxies or self-hosted servers."
        : "No default endpoint. Enter the base URL for completions.";
    }

    refreshProviderBadge();
    renderProviderList();
  }

  /**
   * Update the provider status badge from current inputs.
   */
  function refreshProviderBadge() {
    const provider = getProvider(activeKeyProviderId);
    const badge = elements.providerStatusBadge;
    if (!badge || !provider) return;

    const endpoint =
      elements.endpointInput?.value?.trim() || provider.endpoint || "";
    const key = elements.apiKeyInput?.value?.trim() || "";

    badge.dataset.state = "muted";
    if (provider.protocol === "unsupported") {
      badge.textContent = "Cloud access required";
      badge.dataset.state = "error";
    } else if (key) {
      badge.textContent = "Key ready";
      badge.dataset.state = "ok";
    } else if (isLocalEndpoint(endpoint)) {
      badge.textContent = "Local endpoint";
      badge.dataset.state = "ok";
    } else if (!endpoint) {
      badge.textContent = "Endpoint required";
      badge.dataset.state = "error";
    } else {
      badge.textContent = "No key";
    }
  }

  /**
   * Commit the key + endpoint inputs into memory.
   */
  function commitKeyPanel() {
    const provider = getProvider(activeKeyProviderId);
    if (!provider) return;

    const key = elements.apiKeyInput?.value?.trim() || "";
    if (key) providerKeys[provider.id] = key;
    else delete providerKeys[provider.id];

    const endpoint = elements.endpointInput?.value?.trim() || "";
    if (endpoint && endpoint !== provider.endpoint) {
      endpointOverrides[provider.id] = endpoint;
    } else {
      delete endpointOverrides[provider.id];
    }
  }

  /**
   * Full load: preferences, keys, endpoints, catalog, and selects.
   * @param {Object} [options]
   * @param {boolean} [options.force=false]
   * @param {string} [options.focusProvider]
   */
  async function load({ force = false, focusProvider = null } = {}) {
    if (loading) return;
    loading = true;
    setStatus("");
    if (elements.saveSettingsBtn) elements.saveSettingsBtn.disabled = true;
    if (elements.catalogSummaryTitle) {
      elements.catalogSummaryTitle.textContent = "Loading providers…";
    }
    if (elements.catalogSummaryMeta) {
      elements.catalogSummaryMeta.textContent =
        "Fetching the live catalog from models.dev";
    }

    try {
      const [keys, endpoints, prefs] = await Promise.all([
        storage.getProviderKeys(),
        storage.getProviderEndpoints(),
        storage.getModelPreferences(),
      ]);
      providerKeys = keys;
      endpointOverrides = endpoints;
      preferences = { ...DEFAULT_PREFS, ...prefs };

      catalog = await catalogService.getCatalog({ force });
      log(
        `Catalog loaded: ${catalog.providerCount} providers, ${catalog.modelCount} models`,
      );

      const extractionProviderId =
        getProvider(preferences.extractionProvider)?.id || fallbackProviderId();
      const extractionModelId =
        getModel(extractionProviderId, preferences.extractionModel)?.id ||
        pickDefaultModel(getProvider(extractionProviderId), "extraction");
      const solvingProviderId =
        getProvider(preferences.solvingProvider)?.id || extractionProviderId;
      const solvingModelId =
        getModel(solvingProviderId, preferences.solvingModel)?.id ||
        pickDefaultModel(getProvider(solvingProviderId), "solving");

      renderProviderOptions(
        elements.apiKeyProviderSelect,
        focusProvider || extractionProviderId,
      );
      renderProviderOptions(
        elements.extractionProviderSelect,
        extractionProviderId,
      );
      renderProviderOptions(elements.solvingProviderSelect, solvingProviderId);

      renderModelOptions(
        elements.extractionModelSelect,
        extractionProviderId,
        extractionModelId,
        "extraction",
      );
      renderModelOptions(
        elements.solvingModelSelect,
        solvingProviderId,
        solvingModelId,
        "solving",
      );

      if (elements.extractionReasoningSelect) {
        elements.extractionReasoningSelect.value =
          preferences.extractionReasoningLevel || "high";
      }
      if (elements.solvingReasoningSelect) {
        elements.solvingReasoningSelect.value =
          preferences.solvingReasoningLevel || "high";
      }

      setKeyProvider(focusProvider || extractionProviderId, false);
      updateModelMeta(
        extractionProviderId,
        elements.extractionModelSelect?.value,
        elements.extractionModelMeta,
        elements.extractionReasoningSelect,
        elements.extractionReasoningLabel,
      );
      updateModelMeta(
        solvingProviderId,
        elements.solvingModelSelect?.value,
        elements.solvingModelMeta,
        elements.solvingReasoningSelect,
        elements.solvingReasoningLabel,
      );

      renderCatalogSummary();
      renderProviderList();

      if (elements.saveSettingsBtn) elements.saveSettingsBtn.disabled = false;
    } catch (error) {
      log(`Settings load failed: ${error.message}`);
      catalog = null;
      renderCatalogSummary(error);
      if (elements.catalogProviderList) {
        elements.catalogProviderList.textContent = "";
        const empty = document.createElement("div");
        empty.className = "provider-catalog-empty";
        empty.textContent = `Could not load models.dev: ${error.message}`;
        elements.catalogProviderList.appendChild(empty);
      }
      setStatus(
        "Catalog unavailable. Check your connection and retry.",
        "error",
      );
    } finally {
      loading = false;
    }
  }

  /**
   * Switch the visible settings tab.
   * @param {string} name - models, keys or appearance
   * @param {boolean} [focus=false] - move focus to the tab button
   */
  function selectTab(name, focus = false) {
    const modal = elements.settingsModal;
    if (!modal) return;
    modal.querySelectorAll("[data-settings-tab]").forEach((tab) => {
      const active = tab.dataset.settingsTab === name;
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
      if (active && focus) tab.focus();
      const panel = document.getElementById(tab.getAttribute("aria-controls"));
      if (panel) panel.hidden = !active;
    });
    modal.querySelector(".modal-body")?.scrollTo({ top: 0 });
  }

  const controller = {
    /**
     * Show the settings modal.
     * @param {Object} [options]
     * @param {string} [options.focusProvider]
     */
    async show(options = {}) {
      if (elements.settingsModal) {
        selectTab(options.focusProvider ? "keys" : "models");
        elements.settingsModal.classList.remove("hidden");
        void elements.settingsModal.offsetWidth;
        elements.settingsModal.classList.remove("opacity-0");
      }
      await load({ focusProvider: options.focusProvider });
    },

    /**
     * Hide the settings modal.
     */
    hide() {
      if (!elements.settingsModal) return;
      elements.settingsModal.classList.add("opacity-0");
      setTimeout(() => {
        elements.settingsModal.classList.add("hidden");
      }, 200);
    },

    /**
     * Persist all settings.
     * @returns {Promise<boolean>}
     */
    async save() {
      commitKeyPanel();

      if (!catalog) {
        setStatus("Load the provider catalog first.", "error");
        return false;
      }

      const extractionProvider = elements.extractionProviderSelect?.value;
      const extractionModel = elements.extractionModelSelect?.value;
      const extractionReasoning =
        elements.extractionReasoningSelect?.value || "high";
      const solvingProvider = elements.solvingProviderSelect?.value;
      const solvingModel = elements.solvingModelSelect?.value;
      const solvingReasoning = elements.solvingReasoningSelect?.value || "high";

      const issues = [];
      if (!extractionProvider || !extractionModel) {
        issues.push("Choose an extraction provider and model.");
      }
      if (!solvingProvider || !solvingModel) {
        issues.push("Choose a solving provider and model.");
      }

      for (const providerId of new Set([extractionProvider, solvingProvider])) {
        const provider = getProvider(providerId);
        if (!provider) continue;
        if (provider.protocol === "unsupported") {
          issues.push(`${provider.name} needs cloud credentials.`);
          continue;
        }
        const endpoint =
          endpointOverrides[provider.id] || provider.endpoint || "";
        if (!endpoint) {
          issues.push(`Add a completion endpoint for ${provider.name}.`);
        } else if (!providerKeys[provider.id] && !isLocalEndpoint(endpoint)) {
          issues.push(`Add an API key for ${provider.name}.`);
        }
      }

      if (issues.length > 0) {
        setStatus(issues[0], "error");
        return false;
      }

      try {
        await Promise.all([
          storage.saveProviderKeys(providerKeys),
          storage.saveProviderEndpoints(endpointOverrides),
          storage.saveModelPreferences({
            extractionProvider,
            extractionModel,
            extractionReasoningLevel: extractionReasoning,
            solvingProvider,
            solvingModel,
            solvingReasoningLevel: solvingReasoning,
          }),
        ]);
        preferences = {
          extractionProvider,
          extractionModel,
          extractionReasoningLevel: extractionReasoning,
          solvingProvider,
          solvingModel,
          solvingReasoningLevel: solvingReasoning,
        };
        setStatus("Saved", "success");

        // Refresh option labels so key markers stay accurate.
        renderProviderOptions(
          elements.apiKeyProviderSelect,
          activeKeyProviderId,
        );
        renderProviderOptions(
          elements.extractionProviderSelect,
          extractionProvider,
        );
        renderProviderOptions(elements.solvingProviderSelect, solvingProvider);
        renderCatalogSummary();
        renderProviderList();
        return true;
      } catch (error) {
        setStatus(`Could not save settings: ${error.message}`, "error");
        return false;
      }
    },

    /**
     * Initialize event listeners.
     * @param {Object} [callbacks]
     * @param {Function} [callbacks.onSaved]
     */
    initEventListeners(callbacks = {}) {
      elements.settingsBtn?.addEventListener("click", () => this.show());
      elements.closeSettingsBtn?.addEventListener("click", () => this.hide());
      elements.settingsModal?.addEventListener("keydown", (event) => {
        if (event.key === "Escape") this.hide();
      });

      const tabs = [
        ...(elements.settingsModal?.querySelectorAll("[data-settings-tab]") ||
          []),
      ];
      tabs.forEach((tab, index) => {
        tab.addEventListener("click", () => selectTab(tab.dataset.settingsTab));
        tab.addEventListener("keydown", (event) => {
          if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
          event.preventDefault();
          const step = event.key === "ArrowRight" ? 1 : -1;
          const next = tabs[(index + step + tabs.length) % tabs.length];
          selectTab(next.dataset.settingsTab, true);
        });
      });

      elements.saveSettingsBtn?.addEventListener("click", async () => {
        if (await this.save()) {
          callbacks.onSaved?.();
          this.hide();
        }
      });

      elements.apiKeyProviderSelect?.addEventListener("change", (event) => {
        setKeyProvider(event.target.value);
      });

      elements.apiKeyInput?.addEventListener("input", () => {
        refreshProviderBadge();
      });

      elements.endpointInput?.addEventListener("input", () => {
        refreshProviderBadge();
      });

      elements.refreshCatalogBtn?.addEventListener("click", async () => {
        setStatus("Refreshing models.dev…", "muted");
        await load({ force: true, focusProvider: activeKeyProviderId });
        if (catalog && !catalog.stale) {
          setStatus(`Synced ${catalog.providerCount} providers`, "success");
        }
      });

      elements.extractionProviderSelect?.addEventListener("change", (event) => {
        commitKeyPanel();
        const providerId = event.target.value;
        renderModelOptions(
          elements.extractionModelSelect,
          providerId,
          "",
          "extraction",
        );
        updateModelMeta(
          providerId,
          elements.extractionModelSelect?.value,
          elements.extractionModelMeta,
          elements.extractionReasoningSelect,
          elements.extractionReasoningLabel,
        );
        setKeyProvider(providerId, false);
      });

      elements.solvingProviderSelect?.addEventListener("change", (event) => {
        commitKeyPanel();
        const providerId = event.target.value;
        renderModelOptions(
          elements.solvingModelSelect,
          providerId,
          "",
          "solving",
        );
        updateModelMeta(
          providerId,
          elements.solvingModelSelect?.value,
          elements.solvingModelMeta,
          elements.solvingReasoningSelect,
          elements.solvingReasoningLabel,
        );
        setKeyProvider(providerId, false);
      });

      elements.extractionModelSelect?.addEventListener("change", (event) => {
        updateModelMeta(
          elements.extractionProviderSelect?.value,
          event.target.value,
          elements.extractionModelMeta,
          elements.extractionReasoningSelect,
          elements.extractionReasoningLabel,
        );
      });

      elements.solvingModelSelect?.addEventListener("change", (event) => {
        updateModelMeta(
          elements.solvingProviderSelect?.value,
          event.target.value,
          elements.solvingModelMeta,
          elements.solvingReasoningSelect,
          elements.solvingReasoningLabel,
        );
      });

      elements.extractionReasoningSelect?.addEventListener(
        "change",
        (event) => {
          syncReasoningLabel(event.target, elements.extractionReasoningLabel);
        },
      );

      elements.solvingReasoningSelect?.addEventListener("change", (event) => {
        syncReasoningLabel(event.target, elements.solvingReasoningLabel);
      });

      elements.catalogProviderList?.addEventListener("click", (event) => {
        const row = event.target.closest("[data-provider]");
        if (!row) return;
        setKeyProvider(row.dataset.provider);
        elements.settingsModal
          ?.querySelector(".modal-body")
          ?.scrollTo({ top: 0, behavior: "smooth" });
        elements.apiKeyInput?.focus({ preventScroll: true });
      });
    },
  };

  // Keep the initial badge in sync when the modal is first opened.
  syncReasoningLabel(
    elements.extractionReasoningSelect,
    elements.extractionReasoningLabel,
  );
  syncReasoningLabel(
    elements.solvingReasoningSelect,
    elements.solvingReasoningLabel,
  );

  return controller;
}
