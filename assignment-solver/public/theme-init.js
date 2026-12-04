(function () {
  var DEFAULT_THEME = { skin: "studio", color: "teal", mode: "system" };
  var STORAGE_KEY = "assignment-solver-theme";
  var theme = DEFAULT_THEME;
  try {
    var stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (stored && typeof stored === "object") {
      theme = {
        skin: stored.skin || DEFAULT_THEME.skin,
        color: stored.color || DEFAULT_THEME.color,
        mode: stored.mode || DEFAULT_THEME.mode,
      };
    }
  } catch (error) {
    theme = DEFAULT_THEME;
  }

  var root = document.documentElement;
  root.dataset.skin = theme.skin;
  root.dataset.color = theme.color;

  if (theme.mode === "light" || theme.mode === "dark") {
    root.dataset.theme = theme.mode;
    root.style.colorScheme = theme.mode;
  } else {
    delete root.dataset.theme;
    root.style.colorScheme = "light dark";
  }
})();
