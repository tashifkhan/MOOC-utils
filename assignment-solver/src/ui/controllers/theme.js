/**
 * @fileoverview Theme controller for the taf.sh skins, accent variants and
 * system/light/dark mode. Preferences live in localStorage so the page can
 * apply them before the first paint via theme-init.js.
 */

const STORAGE_KEY = "assignment-solver-theme";

const SKINS = {
  studio: {
    name: "Studio",
    baseColor: "teal",
    colors: ["teal", "amber", "indigo", "rose"],
  },
  classic: {
    name: "Classic",
    baseColor: "orange",
    colors: ["orange", "blue", "violet", "rose"],
  },
  dump: {
    name: "Dump",
    baseColor: "pink",
    colors: ["pink", "blue", "moss", "rust"],
  },
  sleeck: {
    name: "Sleeck",
    baseColor: "purple",
    colors: ["purple", "sand", "fog", "sage"],
  },
  material: {
    name: "Material",
    baseColor: "purple",
    colors: ["purple", "blue", "teal", "green", "amber", "red", "rose"],
  },
};

const COLOR_NAMES = {
  teal: "Teal",
  amber: "Amber",
  indigo: "Indigo",
  rose: "Rose",
  orange: "Orange",
  blue: "Blue",
  violet: "Violet",
  moss: "Moss",
  rust: "Rust",
  pink: "Pink",
  sand: "Sand",
  fog: "Fog",
  sage: "Sage",
  purple: "Purple",
  green: "Green",
  red: "Red",
};

const MODE_NAMES = {
  system: "follows system",
  light: "light",
  dark: "dark",
};

const DEFAULT_THEME = {
  skin: "studio",
  color: "teal",
  mode: "system",
};

/**
 * Read the theme from localStorage, falling back to the taf.sh studio teal.
 * @returns {{skin: string, color: string, mode: string}}
 */
function readTheme() {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (!stored || typeof stored !== "object") return { ...DEFAULT_THEME };
    const skin = SKINS[stored.skin] ? stored.skin : DEFAULT_THEME.skin;
    const colors = SKINS[skin].colors;
    return {
      skin,
      color: colors.includes(stored.color)
        ? stored.color
        : SKINS[skin].baseColor,
      mode: ["system", "light", "dark"].includes(stored.mode)
        ? stored.mode
        : DEFAULT_THEME.mode,
    };
  } catch (_) {
    return { ...DEFAULT_THEME };
  }
}

/**
 * Persist a theme.
 * @param {{skin: string, color: string, mode: string}} theme
 */
function writeTheme(theme) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(theme));
  } catch (_) {
    // Storage can be blocked; the theme still applies for this session.
  }
}

/**
 * Create the theme controller.
 * @param {Object} deps
 * @param {Object} deps.elements - DOM elements
 * @param {Function} [deps.logger] - Optional logger
 * @returns {Object} Theme controller
 */
export function createThemeController({ elements, logger = null }) {
  const log = logger?.log || (() => {});
  let theme = readTheme();

  /**
   * Apply a theme to the document.
   * @param {Object} next
   */
  function apply(next) {
    const root = document.documentElement;
    root.dataset.skin = next.skin;
    root.dataset.color = next.color;

    if (next.mode === "light" || next.mode === "dark") {
      root.dataset.theme = next.mode;
      root.style.colorScheme = next.mode;
    } else {
      delete root.dataset.theme;
      root.style.colorScheme = "light dark";
    }
  }

  /**
   * Populate the skin select.
   */
  function populateSkins() {
    const select = elements.themeSkinSelect;
    if (!select) return;
    select.textContent = "";
    for (const [slug, skin] of Object.entries(SKINS)) {
      const option = document.createElement("option");
      option.value = slug;
      option.textContent = skin.name;
      select.appendChild(option);
    }
    select.value = theme.skin;
  }

  /**
   * Populate the accent select for the current skin.
   */
  function populateColors() {
    const select = elements.themeColorSelect;
    if (!select) return;
    select.textContent = "";
    for (const color of SKINS[theme.skin].colors) {
      const option = document.createElement("option");
      option.value = color;
      option.textContent = COLOR_NAMES[color] || color;
      select.appendChild(option);
    }
    select.value = theme.color;
  }

  /**
   * Update the visible hint and select values.
   */
  function sync() {
    if (elements.themeSkinSelect) {
      elements.themeSkinSelect.value = theme.skin;
    }
    populateColors();
    if (elements.themeModeSelect) {
      elements.themeModeSelect.value = theme.mode;
    }
    if (elements.themeHint) {
      elements.themeHint.textContent = `${SKINS[theme.skin].name} ${(
        COLOR_NAMES[theme.color] || theme.color
      ).toLowerCase()}, ${MODE_NAMES[theme.mode]}`;
    }
  }

  /**
   * Set and persist a partial theme.
   * @param {Object} patch
   */
  function setTheme(patch) {
    const nextSkin = patch.skin || theme.skin;
    const skin = SKINS[nextSkin] ? nextSkin : theme.skin;
    const nextColor = patch.color || theme.color;
    const color = SKINS[skin].colors.includes(nextColor)
      ? nextColor
      : SKINS[skin].baseColor;
    theme = {
      skin,
      color,
      mode: patch.mode || theme.mode,
    };
    apply(theme);
    writeTheme(theme);
    sync();
    log(`Theme: ${theme.skin}/${theme.color}/${theme.mode}`);
  }

  return {
    /**
     * Initialize the controller and event listeners.
     */
    init() {
      theme = readTheme();
      apply(theme);
      populateSkins();
      sync();

      elements.themeSkinSelect?.addEventListener("change", (event) => {
        const skin = event.target.value;
        setTheme({
          skin,
          color: SKINS[skin].baseColor,
        });
      });

      elements.themeColorSelect?.addEventListener("change", (event) => {
        setTheme({ color: event.target.value });
      });

      elements.themeModeSelect?.addEventListener("change", (event) => {
        setTheme({ mode: event.target.value });
      });
    },

    /**
     * Return the active theme.
     * @returns {{skin: string, color: string, mode: string}}
     */
    getTheme() {
      return { ...theme };
    },

    /**
     * Apply a partial theme.
     * @param {Object} patch
     */
    setTheme,
  };
}
