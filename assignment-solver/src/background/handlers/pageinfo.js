/**
 * @fileoverview Page info handler for assignment detection
 */

import { MESSAGE_TYPES } from "../../core/messages.js";

/**
 * Create page info handler
 * @param {Object} deps - Dependencies
 * @param {Object} deps.tabs - Tabs adapter
 * @param {Object} deps.scripting - Scripting adapter
 * @param {Function} [deps.logger] - Optional logger
 * @returns {Function} Handler function
 */
export function createPageInfoHandler({ tabs, scripting, logger = null }) {
  const log = logger?.log || (() => {});

  return async function handlePageInfo(message, sender, sendResponse) {
    try {
      log("Getting page info for assignment detection");

      // Use provided tabId or fall back to active tab
      let activeTab;

      if (message.tabId) {
        log(`Using provided tab ID: ${message.tabId}`);
        activeTab = await tabs.get(message.tabId);
      } else {
        const activeTabs = await tabs.query({
          active: true,
          currentWindow: true,
        });
        if (!activeTabs?.length) {
          sendResponse({ isAssignment: false, error: "No active tab" });
          return;
        }
        activeTab = activeTabs[0];
      }

      if (!activeTab) {
        sendResponse({ isAssignment: false, error: "Tab not found" });
        return;
      }

      const tabId = activeTab.id;

      // Check if we're on an NPTEL assignment page
      const url = activeTab.url || "";
      // Course hosts only. Whether the page is an assignment is decided by
      // the content script from the controls on the page, not the URL.
      let host = "";
      try {
        host = new URL(url).hostname;
      } catch {
        host = "";
      }
      const isCourseHost =
        /(^|\.)(nptel\.ac\.in|swayam\.gov\.in|swayam2\.ac\.in)$/.test(host);

      if (!isCourseHost) {
        sendResponse({ isAssignment: false });
        return;
      }

      // Try to ping content script
      let hasContentScript = false;
      try {
        await tabs.sendMessage(tabId, { type: MESSAGE_TYPES.PING });
        hasContentScript = true;
      } catch {
        log("Content script not loaded, injecting...");
      }

      // Inject content script if needed
      if (!hasContentScript) {
        try {
          await scripting.executeScript({
            target: { tabId },
            files: ["content.js"],
          });
          // Longer delay for Firefox to ensure script is fully initialized
          await new Promise((resolve) => setTimeout(resolve, 300));
          // Verify content script is responding
          try {
            await tabs.sendMessage(tabId, { type: MESSAGE_TYPES.PING });
            log("Content script verified after injection");
          } catch (verifyError) {
            log(`Content script verification failed: ${verifyError.message}`);
            // Try one more time with longer delay
            await new Promise((r) => setTimeout(r, 200));
          }
        } catch (injectError) {
          log(`Failed to inject content script: ${injectError.message}`);
        }
      }

      // Get page info from content script
      const pageData = await tabs.sendMessage(tabId, {
        type: MESSAGE_TYPES.GET_PAGE_INFO,
      });

      sendResponse({
        isAssignment: Boolean(pageData?.isAssignment),
        title: pageData?.title || activeTab.title || "Assignment",
        questionCount: pageData?.questionCount || 0,
        url: url,
      });
    } catch (error) {
      log(`Page info error: ${error.message}`);
      sendResponse({ isAssignment: false, error: error.message });
    }
  };
}
