/**
 * @fileoverview Content script entry point for NPTEL Assignment Solver
 * Handles message passing between background script and page DOM
 * Uses webextension-polyfill for cross-browser compatibility
 */

import { browser } from "../platform/browser.js";
import { createLogger } from "./logger.js";
import { createExtractor } from "./extractor.js";
import { createApplicator } from "./applicator.js";

const logger = createLogger("Content");

// executeScript can run this bundle again on a page that already has it.
// A second listener would apply every answer twice and untick checkboxes.
if (globalThis.__assignmentSolverContentLoaded) {
  logger.log("Content script already present, skipping re-init");
} else {
  globalThis.__assignmentSolverContentLoaded = true;
  init();
}

function init() {
  logger.log("Content script loaded on:", window.location.href);

  // Initialize services with injected logger
  const extractor = createExtractor({ logger });
  const applicator = createApplicator({ logger });

  // Set up message listener
  browser.runtime.onMessage.addListener((message, sender) => {
    logger.log(`Received message: ${message.type}`);

    // Return a promise for async responses
    return new Promise(async (resolve) => {
      try {
        switch (message.type) {
          case "PING":
            // Health check - respond to confirm script is loaded
            resolve({ pong: true });
            break;

          case "GET_PAGE_HTML":
            const pageData = extractor.extractPageHTML();
            resolve(pageData);
            break;

          case "GET_PAGE_INFO":
            // Quick page info for assignment detection
            const info = extractor.getPageInfo();
            resolve(info);
            break;

          case "SCROLL_INFO":
            // Get page dimensions for screenshot capture
            resolve({
              scrollHeight: document.documentElement.scrollHeight,
              clientHeight: window.innerHeight,
              scrollWidth: document.documentElement.scrollWidth,
              clientWidth: window.innerWidth,
              currentScrollY: window.scrollY,
              devicePixelRatio: window.devicePixelRatio || 1,
            });
            break;

          case "SCROLL_TO":
            // Scroll to position for screenshot capture
            window.scrollTo(0, message.y);
            // Wait for scroll to complete
            setTimeout(() => {
              resolve({
                scrolledTo: window.scrollY,
                success: true,
              });
            }, 100);
            break;

          case "APPLY_ANSWERS": {
            const report = await applicator.applyAnswers(message.answers);
            resolve({ success: report.every((r) => r.ok), report });
            break;
          }

          case "SUBMIT_ASSIGNMENT": {
            const result = await applicator.submitAssignment(
              message.submitButtonId,
              message.confirmButtonIds,
            );
            resolve({ success: result.submitted, ...result });
            break;
          }

          case "AI_DEBUG":
            console.log(`[AI][${message.stage || "unknown"}]`, message.payload);
            resolve({ ok: true });
            break;

          default:
            resolve({ error: "Unknown message type: " + message.type });
        }
      } catch (error) {
        logger.error(`Error: ${error.message}`);
        resolve({ error: error.message });
      }
    });
  });

  logger.log("Content script initialized");
}
