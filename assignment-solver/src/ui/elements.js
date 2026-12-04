/**
 * @fileoverview UI element bindings for the side panel.
 */

/**
 * Get all required DOM elements.
 * @returns {Object} Object containing all DOM element references
 */
export function getElements() {
  return {
    statusBar: document.getElementById("statusBar"),
    statusText: document
      .getElementById("statusBar")
      ?.querySelector(".status-text"),
    solveBtn: document.getElementById("solveBtn"),
    autoSubmitCheckbox: document.getElementById("autoSubmitCheckbox"),
    progressSection: document.getElementById("progressSection"),
    progressTitle: document.getElementById("progressTitle"),
    progressCount: document.getElementById("progressCount"),
    progressFill: document.getElementById("progressFill"),
    progressSteps: document.getElementById("progressSteps"),
    resultsSection: document.getElementById("resultsSection"),
    resultsCount: document.getElementById("resultsCount"),
    resultsList: document.getElementById("resultsList"),
    emptyState: document.getElementById("emptyState"),
    // Assignment detection elements
    assignmentInfo: document.getElementById("assignmentInfo"),
    assignmentTitle: document.getElementById("assignmentTitle"),
    questionCount: document.getElementById("questionCount"),
    // Settings elements
    settingsBtn: document.getElementById("settingsBtn"),
    settingsModal: document.getElementById("settingsModal"),
    closeSettingsBtn: document.getElementById("closeSettingsBtn"),
    settingsStatus: document.getElementById("settingsStatus"),
    // Provider access
    apiKeyProviderSelect: document.getElementById("apiKeyProviderSelect"),
    apiKeyInput: document.getElementById("apiKeyInput"),
    apiKeyHint: document.getElementById("apiKeyHint"),
    endpointInput: document.getElementById("endpointInput"),
    endpointHint: document.getElementById("endpointHint"),
    providerStatusBadge: document.getElementById("providerStatusBadge"),
    // Extraction
    extractionProviderSelect: document.getElementById(
      "extractionProviderSelect",
    ),
    extractionModelSelect: document.getElementById("extractionModelSelect"),
    extractionReasoningSelect: document.getElementById(
      "extractionReasoningSelect",
    ),
    extractionReasoningLabel: document.getElementById(
      "extractionReasoningLabel",
    ),
    extractionModelMeta: document.getElementById("extractionModelMeta"),
    // Solving
    solvingProviderSelect: document.getElementById("solvingProviderSelect"),
    solvingModelSelect: document.getElementById("solvingModelSelect"),
    solvingReasoningSelect: document.getElementById("solvingReasoningSelect"),
    solvingReasoningLabel: document.getElementById("solvingReasoningLabel"),
    solvingModelMeta: document.getElementById("solvingModelMeta"),
    // Catalog
    catalogSummaryTitle: document.getElementById("catalogSummaryTitle"),
    catalogSummaryMeta: document.getElementById("catalogSummaryMeta"),
    refreshCatalogBtn: document.getElementById("refreshCatalogBtn"),
    catalogProviderList: document.getElementById("catalogProviderList"),
    catalogProviderCount: document.getElementById("catalogProviderCount"),
    catalogModelCount: document.getElementById("catalogModelCount"),
    catalogKeyCount: document.getElementById("catalogKeyCount"),
    catalogStatus: document.getElementById("catalogStatus"),
    // Appearance
    themeSkinSelect: document.getElementById("themeSkinSelect"),
    themeColorSelect: document.getElementById("themeColorSelect"),
    themeModeSelect: document.getElementById("themeModeSelect"),
    themeHint: document.getElementById("themeHint"),
    // Misc
    saveSettingsBtn: document.getElementById("saveSettingsBtn"),
    loadingOverlay: document.getElementById("loadingOverlay"),
    loadingText: document.getElementById("loadingText"),
  };
}
