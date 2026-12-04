/**
 * @fileoverview First-run setup: welcome, connect a provider, how a run works.
 *
 * Provider and model choices come from the models.dev catalog, using the same
 * default-model rules as Settings so both screens agree.
 */

import { isLocalEndpoint } from "../../services/ai/endpoints.js";
import { pickDefaultModel } from "./settings.js";

const STEP_COUNT = 3;
const OTHER = "__other__";

/** Providers shown as quick picks, in order. Missing ones are skipped. */
const FEATURED = [
  { id: "google", hint: "Gemini, with a free tier" },
  { id: "openai", hint: "GPT models" },
  { id: "anthropic", hint: "Claude models" },
  { id: "deepseek", hint: "Low cost" },
  { id: "openrouter", hint: "One key, many providers" },
];

/** Where to create a key, for providers whose docs page is not the key page. */
const KEY_PAGES = {
  google: "https://aistudio.google.com/apikey",
  openai: "https://platform.openai.com/api-keys",
  anthropic: "https://console.anthropic.com/settings/keys",
  deepseek: "https://platform.deepseek.com/api_keys",
  openrouter: "https://openrouter.ai/keys",
  groq: "https://console.groq.com/keys",
  mistral: "https://console.mistral.ai/api-keys",
  xai: "https://console.x.ai",
};

/**
 * Create the onboarding controller.
 * @param {Object} deps
 * @param {Object} deps.storage - Storage service
 * @param {Object} deps.catalogService - models.dev catalog service
 * @param {Function} [deps.onFinish] - Called with {autoSubmit} when setup ends
 * @param {Function} [deps.logger] - Optional logger
 * @returns {Object} Onboarding controller
 */
export function createOnboardingController({
  storage,
  catalogService,
  onFinish = null,
  logger = null,
}) {
  const log = logger?.log || (() => {});
  const $ = (id) => document.getElementById(id);

  const el = {
    root: $("onboarding"),
    stepLabel: $("onboardingStepLabel"),
    skip: $("onboardingSkip"),
    providers: $("onboardingProviders"),
    otherGroup: $("onboardingOtherGroup"),
    otherSelect: $("onboardingProviderSelect"),
    key: $("onboardingKey"),
    keyLink: $("onboardingKeyLink"),
    models: $("onboardingModels"),
    readyLede: $("onboardingReadyLede"),
    autoSubmit: $("onboardingAutoSubmit"),
    status: $("onboardingStatus"),
    back: $("onboardingBack"),
    next: $("onboardingNext"),
  };

  let step = 0;
  let catalog = null;
  let keys = {};
  let pick = "";
  let saving = false;
  let catalogLoad = null;

  /**
   * Show a message in the footer.
   * @param {string} message
   * @param {"error"|"muted"} [type="muted"]
   */
  function setStatus(message, type = "muted") {
    if (!el.status) return;
    el.status.textContent = message || "";
    el.status.dataset.type = type;
  }

  /**
   * Providers the extension can actually call.
   * @returns {Array<Object>}
   */
  function usableProviders() {
    return (catalog?.providers || []).filter(
      (provider) => provider.protocol !== "unsupported" && provider.endpoint,
    );
  }

  /**
   * The provider the user has chosen, from a quick pick or the full list.
   * @returns {Object|null}
   */
  function chosenProvider() {
    const id = pick === OTHER ? el.otherSelect?.value : pick;
    return catalogService.getProvider(catalog, id) || null;
  }

  /**
   * Whether the chosen provider works without a key (local servers).
   * @param {Object} provider
   * @returns {boolean}
   */
  function keyOptional(provider) {
    return Boolean(provider && isLocalEndpoint(provider.endpoint));
  }

  /**
   * Update the key field, key link and model preview for the chosen provider.
   */
  function renderProviderDetails() {
    const provider = chosenProvider();
    if (el.otherGroup) el.otherGroup.hidden = pick !== OTHER;
    if (!provider) {
      if (el.models) el.models.textContent = "";
      if (el.keyLink) el.keyLink.hidden = true;
      return;
    }

    const optional = keyOptional(provider);
    if (el.key) {
      el.key.value = keys[provider.id] || "";
      el.key.placeholder = optional
        ? "Not needed for a local server"
        : `Paste your ${provider.name} key`;
    }

    const page = KEY_PAGES[provider.id] || provider.docs || "";
    if (el.keyLink) {
      el.keyLink.hidden = !page || optional;
      el.keyLink.href = page || "#";
    }

    const reader = catalogService.getModel(
      provider,
      pickDefaultModel(provider, "extraction"),
    );
    const solver = catalogService.getModel(
      provider,
      pickDefaultModel(provider, "solving"),
    );
    if (el.models) {
      const names =
        reader && solver && reader.id !== solver.id
          ? `Reads with ${reader.name}, solves with ${solver.name}.`
          : `Uses ${(solver || reader)?.name || "the first listed model"}.`;
      const blind =
        solver && !solver.vision
          ? " It can't see images, so questions with figures will be marked for you to check."
          : "";
      el.models.textContent = `${names}${blind} Change models in Settings.`;
    }
  }

  /**
   * Render the quick-pick provider cards and the full provider list.
   */
  function renderProviders() {
    const container = el.providers;
    if (!container) return;
    container.textContent = "";

    const usable = usableProviders();
    const featured = FEATURED.map((entry) => ({
      ...entry,
      provider: usable.find((provider) => provider.id === entry.id),
    })).filter((entry) => entry.provider);

    const options = [
      ...featured.map((entry) => ({
        id: entry.provider.id,
        name: entry.provider.name,
        hint: entry.hint,
      })),
      { id: OTHER, name: "Other", hint: `${usable.length} on models.dev` },
    ];

    for (const option of options) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "provider-pick";
      card.setAttribute("role", "radio");
      card.dataset.pick = option.id;
      card.setAttribute("aria-checked", String(option.id === pick));
      card.tabIndex = option.id === pick ? 0 : -1;

      const name = document.createElement("span");
      name.className = "provider-pick-name";
      name.textContent = option.name;
      const hint = document.createElement("span");
      hint.className = "provider-pick-hint";
      hint.textContent = option.hint;
      if (keys[option.id]) {
        const saved = document.createElement("span");
        saved.className = "provider-pick-saved";
        saved.textContent = "Key saved";
        hint.append(" · ", saved);
      }
      card.append(name, hint);
      container.appendChild(card);
    }

    if (el.otherSelect) {
      el.otherSelect.textContent = "";
      for (const provider of usable) {
        const option = document.createElement("option");
        option.value = provider.id;
        option.textContent = keys[provider.id]
          ? `${provider.name} (key saved)`
          : provider.name;
        el.otherSelect.appendChild(option);
      }
    }
  }

  /**
   * Choose a provider card.
   * @param {string} id
   * @param {boolean} [focus=false]
   */
  function selectPick(id, focus = false) {
    pick = id;
    el.providers?.querySelectorAll(".provider-pick").forEach((card) => {
      const active = card.dataset.pick === id;
      card.setAttribute("aria-checked", String(active));
      card.tabIndex = active ? 0 : -1;
      if (active && focus) card.focus();
    });
    setStatus("");
    renderProviderDetails();
  }

  /**
   * Load the catalog and saved keys for the provider step.
   * @param {boolean} [force=false]
   * @returns {Promise<boolean>}
   */
  async function loadCatalog(force = false) {
    try {
      [keys, catalog] = await Promise.all([
        storage.getProviderKeys(),
        catalogService.getCatalog({ force }),
      ]);
    } catch (error) {
      log(`Onboarding catalog failed: ${error.message}`);
      catalog = null;
      if (el.providers) {
        el.providers.innerHTML =
          '<p class="provider-picks-loading">Could not load providers.</p>';
      }
      setStatus(
        "Couldn't reach models.dev. Check your connection, then try again.",
        "error",
      );
      return false;
    }

    renderProviders();
    if (!pick) {
      // Start from a provider that already has a key, else Gemini.
      const saved = usableProviders().find((provider) => keys[provider.id]);
      const google = usableProviders().find(
        (provider) => provider.id === "google",
      );
      const featured = FEATURED.some((entry) => entry.id === saved?.id);
      pick = saved && !featured ? OTHER : saved?.id || google?.id || OTHER;
      if (pick === OTHER && saved && el.otherSelect) {
        el.otherSelect.value = saved.id;
      }
    }
    selectPick(pick);
    return true;
  }

  /**
   * Save the chosen provider, key and default models.
   * @returns {Promise<boolean>}
   */
  async function saveProvider() {
    const provider = chosenProvider();
    if (!provider) {
      setStatus("Pick a provider.", "error");
      return false;
    }
    const key = (el.key?.value || "").trim();
    if (!key && !keyOptional(provider)) {
      setStatus(`Paste a ${provider.name} API key to continue.`, "error");
      el.key?.focus();
      return false;
    }

    const prefs = await storage.getModelPreferences();
    await Promise.all([
      key ? storage.saveApiKey(provider.id, key) : Promise.resolve(),
      storage.saveModelPreferences({
        ...prefs,
        extractionProvider: provider.id,
        extractionModel: pickDefaultModel(provider, "extraction"),
        solvingProvider: provider.id,
        solvingModel: pickDefaultModel(provider, "solving"),
      }),
    ]);
    keys = { ...keys, [provider.id]: key };
    if (el.readyLede) {
      el.readyLede.textContent = `${provider.name} is connected. Here's how a run goes.`;
    }
    log(`Onboarding saved provider ${provider.id}`);
    return true;
  }

  /**
   * Move to a step and update the footer.
   * @param {number} next
   */
  function goTo(next) {
    step = Math.max(0, Math.min(STEP_COUNT - 1, next));
    el.root?.querySelectorAll(".onboarding-step").forEach((section) => {
      section.hidden = Number(section.dataset.step) !== step;
    });
    el.root?.querySelectorAll("[data-dot]").forEach((dot) => {
      const index = Number(dot.dataset.dot);
      dot.dataset.state =
        index < step ? "done" : index === step ? "active" : "todo";
    });
    if (el.stepLabel) {
      el.stepLabel.textContent = `Step ${step + 1} of ${STEP_COUNT}`;
    }
    if (el.back) el.back.hidden = step === 0;
    if (el.skip) el.skip.hidden = step === STEP_COUNT - 1;
    if (el.next) {
      el.next.textContent = ["Get started", "Continue", "Start solving"][step];
    }
    setStatus("");
    el.root?.querySelector(".modal-body")?.scrollTo({ top: 0 });
    el.root
      ?.querySelector(`.onboarding-step[data-step="${step}"] .onboarding-title`)
      ?.focus({ preventScroll: true });
  }

  /**
   * Close the sheet and remember that setup is done.
   * @param {boolean} finished - true when the user went through every step
   */
  async function close(finished) {
    await storage.setOnboardingComplete(true);
    let autoSubmit = null;
    if (finished) {
      autoSubmit = Boolean(el.autoSubmit?.checked);
      await storage.saveAutoSubmit(autoSubmit);
    }
    el.root?.classList.add("opacity-0");
    setTimeout(() => el.root?.classList.add("hidden"), 200);
    onFinish?.({ finished, autoSubmit });
  }

  /**
   * Handle the primary button for the current step.
   */
  async function handleNext() {
    if (saving) return;
    saving = true;
    if (el.next) el.next.disabled = true;
    try {
      if (step === 0) {
        goTo(1);
        if (!catalog) {
          setStatus("Loading providers from models.dev…");
          if (await catalogLoad) setStatus("");
        }
      } else if (step === 1) {
        if (!catalog) {
          setStatus("Loading providers from models.dev…");
          catalogLoad = loadCatalog(true);
          if (await catalogLoad) setStatus("");
        } else if (await saveProvider()) {
          goTo(2);
        }
      } else {
        await close(true);
      }
    } catch (error) {
      setStatus(`Couldn't save: ${error.message}`, "error");
    } finally {
      saving = false;
      if (el.next) el.next.disabled = false;
    }
  }

  return {
    /**
     * Open the setup sheet at the first step.
     */
    async show() {
      if (!el.root) return;
      const savedAutoSubmit = await storage.getAutoSubmit();
      if (el.autoSubmit) el.autoSubmit.checked = savedAutoSubmit === true;
      el.root.classList.remove("hidden");
      void el.root.offsetWidth;
      el.root.classList.remove("opacity-0");
      goTo(0);
      // Start loading now so the provider step is ready when it is reached.
      catalogLoad = loadCatalog().then((ok) => {
        if (ok && step === 0) setStatus("");
        return ok;
      });
    },

    /**
     * Show the setup sheet on first run. People who already saved a key
     * before onboarding existed skip it.
     * @returns {Promise<boolean>} true if the sheet was shown
     */
    async maybeShow() {
      if (await storage.getOnboardingComplete()) return false;
      const saved = await storage.getProviderKeys();
      if (Object.values(saved).some(Boolean)) {
        await storage.setOnboardingComplete(true);
        return false;
      }
      await this.show();
      return true;
    },

    /**
     * Wire up buttons and keyboard handling.
     */
    initEventListeners() {
      el.next?.addEventListener("click", handleNext);
      el.back?.addEventListener("click", () => goTo(step - 1));
      el.skip?.addEventListener("click", () => close(false));
      el.otherSelect?.addEventListener("change", () => {
        setStatus("");
        renderProviderDetails();
      });
      el.key?.addEventListener("keydown", (event) => {
        if (event.key === "Enter") handleNext();
      });

      el.providers?.addEventListener("click", (event) => {
        const card = event.target.closest(".provider-pick");
        if (!card) return;
        selectPick(card.dataset.pick);
        if (card.dataset.pick === OTHER) el.otherSelect?.focus();
        else el.key?.focus();
      });
      el.providers?.addEventListener("keydown", (event) => {
        const cards = [...el.providers.querySelectorAll(".provider-pick")];
        const index = cards.findIndex((card) => card.dataset.pick === pick);
        const moves = {
          ArrowDown: 1,
          ArrowRight: 1,
          ArrowUp: -1,
          ArrowLeft: -1,
        };
        if (!(event.key in moves) || index < 0) return;
        event.preventDefault();
        const next =
          cards[(index + moves[event.key] + cards.length) % cards.length];
        selectPick(next.dataset.pick, true);
      });
    },
  };
}

export default createOnboardingController;
