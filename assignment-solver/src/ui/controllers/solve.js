/**
 * @fileoverview Solve controller for the main assignment solving flow
 */

import { MESSAGE_TYPES, sendMessageWithRetry } from "../../core/messages.js";
import { isLocalEndpoint } from "../../services/ai/endpoints.js";
import { escapeHtml } from "../utils.js";

/**
 * Create solve controller
 * @param {Object} deps - Dependencies
 * @param {Object} deps.elements - DOM elements
 * @param {Object} deps.state - State manager
 * @param {Object} deps.storage - Storage service
 * @param {Object} deps.ai - Generic AI provider service
 * @param {Object} deps.runtime - Runtime adapter
 * @param {Object} deps.progress - Progress controller
 * @param {Object} deps.settings - Settings controller
 * @param {Function} [deps.logger] - Optional logger
 * @returns {Object} Solve controller
 */
export function createSolveController({
  elements,
  state,
  storage,
  ai,
  runtime,
  progress,
  settings,
  logger = null,
}) {
  const log = logger?.log || (() => {});

  return {
    /**
     * Initialize event listeners
     */
    initEventListeners() {
      elements.solveBtn?.addEventListener("click", () => this.handleSolve());
    },

    /**
     * Main solve function
     */
    async handleSolve() {
      if (state.getIsProcessing()) return;

      const prefs = await storage.getModelPreferences();
      const extractionConfig = await this.resolveStageConfig(
        prefs,
        "extraction",
      );
      const solvingConfig = await this.resolveStageConfig(prefs, "solving");
      const configError = extractionConfig.error || solvingConfig.error;

      if (configError) {
        progress.setStatus(configError, "error");
        settings.show({
          focusProvider:
            extractionConfig.providerId || solvingConfig.providerId || null,
        });
        return;
      }

      state.setIsProcessing(true);
      elements.solveBtn.disabled = true;
      progress.showProgress();
      progress.resetSteps();
      let currentStep = "extract";

      try {
        // Step 1: Extract HTML and capture screenshots
        progress.setStep("extract", "active");
        elements.progressTitle.textContent = "Extracting page content...";
        progress.setStatus("Extracting page...", "loading");

        const pageData = await this.extractPageHTML();
        if (!pageData?.html) {
          throw new Error(
            "Could not extract page. Are you on an NPTEL assignment page?",
          );
        }

        // Pin the target tab so all subsequent messages go to the correct tab
        // even if the user switches to a different tab
        const targetTabId = pageData.tabId;
        log(`Pinned target tab ID: ${targetTabId}`);

        // Screenshots only help models that can read images.
        const [extractionModel, solvingModel] = await Promise.all([
          ai.getModelInfo(
            extractionConfig.providerId,
            extractionConfig.modelId,
          ),
          ai.getModelInfo(solvingConfig.providerId, solvingConfig.modelId),
        ]);
        const anyVision =
          extractionModel?.vision !== false || solvingModel?.vision !== false;

        let screenshots = [];
        if (!anyVision) {
          log("Both models are text only, skipping screenshots");
        } else {
          try {
            elements.progressTitle.textContent =
              "Capturing page screenshots...";
            progress.setStatus("Taking screenshots...", "loading");
            const screenshotResult = await this.captureFullPageScreenshots(
              targetTabId,
              pageData.windowId,
            );
            screenshots = screenshotResult?.screenshots || [];
            log(`Captured ${screenshots.length} screenshots`);
          } catch (ssError) {
            log(`Screenshot capture failed: ${ssError.message}`);
            // Continue without screenshots
          }
        }

        // Step 2a: Extract questions (Gemini)
        const imageCount = pageData.images?.length || 0;
        const screenshotCount = screenshots.length;

        // Log for debugging
        log(
          `Extracted ${imageCount} images from page, captured ${screenshotCount} screenshots`,
        );

        // Show status with counts (even if 0, so user knows what's happening)
        const statusMsg =
          imageCount > 0 || screenshotCount > 0
            ? `Extracting questions (${imageCount} images, ${screenshotCount} screenshots)...`
            : "Extracting questions (no images found)...";

        progress.setStatus(statusMsg, "loading");
        elements.progressTitle.textContent = `Extracting questions (${extractionConfig.providerName} / ${extractionConfig.modelId})...`;
        progress.setIndeterminate();

        const extraction = await this.extractWithRecursiveSplit(
          extractionConfig,
          pageData,
          screenshots,
        );

        if (!extraction?.questions?.length) {
          throw new Error(
            "No questions found on this page. Scroll through the assignment so it fully loads, then try again.",
          );
        }

        progress.markStepDone("extract");
        try {
          await sendMessageWithRetry(
            runtime,
            {
              type: MESSAGE_TYPES.AI_DEBUG,
              tabId: targetTabId,
              stage: "extract",
              payload: extraction,
            },
            { maxRetries: 2, baseDelay: 100, logger: log },
          );
        } catch (debugError) {
          log(`AI debug log failed: ${debugError.message}`);
        }

        // Step 2b: Solve questions
        currentStep = "answer";
        progress.setStep("answer", "active");
        elements.progressTitle.textContent = `Solving questions (${solvingConfig.providerName} / ${solvingConfig.modelId})...`;

        const solveStatusMsg =
          imageCount > 0 || screenshotCount > 0
            ? `AI solving (${imageCount} imgs, ${screenshotCount} screens)...`
            : "Solving questions...";
        progress.setStatus(solveStatusMsg, "loading");

        const solvedExtraction = await this.solveWithRecursiveSplit(
          solvingConfig,
          extraction,
          pageData.images || [],
          screenshots,
        );
        try {
          await sendMessageWithRetry(
            runtime,
            {
              type: MESSAGE_TYPES.AI_DEBUG,
              tabId: targetTabId,
              stage: "solve",
              payload: solvedExtraction,
            },
            { maxRetries: 2, baseDelay: 100, logger: log },
          );
        } catch (debugError) {
          log(`AI debug log failed: ${debugError.message}`);
        }

        solvedExtraction.questions = this.mergeSolvedQuestions(
          extraction.questions,
          solvedExtraction.questions || [],
        );
        const blindCount = this.flagHiddenFigures(
          solvedExtraction.questions,
          solvedExtraction.meta,
          pageData.images || [],
        );

        // Merge page info and solved answers
        solvedExtraction.submit_button_id =
          solvedExtraction.submit_button_id ||
          extraction.submit_button_id ||
          pageData.submitButtonId;
        solvedExtraction.confirm_submit_button_ids =
          solvedExtraction.confirm_submit_button_ids ||
          extraction.confirm_submit_button_ids ||
          pageData.confirmButtonIds;

        state.setExtraction(solvedExtraction);

        const questionCount = solvedExtraction.questions?.length || 0;

        // Restore progress bar state
        progress.resetProgress(questionCount);
        progress.setProgress(0, questionCount);
        progress.markStepDone("answer");

        // Step 3: Fill answers on page
        currentStep = "fill";
        progress.setStep("fill", "active");
        elements.progressTitle.textContent = "Filling answers...";
        progress.setStatus("Filling answers...", "loading");

        const fillReport = await this.fillAllAnswers(
          solvedExtraction.questions,
          targetTabId,
        );
        const unfilled = fillReport.filter((r) => !r.ok);
        progress.markStepDone("fill");

        // Step 4: Submit (if enabled)
        const autoSubmit = elements.autoSubmitCheckbox?.checked;
        if (autoSubmit && unfilled.length) {
          progress.setStatus(
            `Filled ${fillReport.length - unfilled.length} of ${fillReport.length}. Auto-submit skipped, answer the marked questions by hand.`,
            "error",
          );
        } else if (autoSubmit && blindCount) {
          progress.setStatus(
            `Answers filled. Auto-submit skipped, ${solvingConfig.modelId} can't read images and ${blindCount === 1 ? "1 question has a figure" : `${blindCount} questions have figures`}. Check them, then submit.`,
            "error",
          );
        } else if (autoSubmit) {
          currentStep = "submit";
          progress.setStep("submit", "active");
          elements.progressTitle.textContent = "Submitting...";
          progress.setStatus("Submitting...", "loading");

          await this.submitAssignment(
            solvedExtraction.submit_button_id,
            targetTabId,
          );
          progress.markStepDone("submit");
          progress.setStatus("Assignment submitted!");
        } else if (unfilled.length) {
          progress.setStatus(
            `Filled ${fillReport.length - unfilled.length} of ${fillReport.length}. Answer the marked questions by hand.`,
            "error",
          );
        } else if (blindCount) {
          progress.setStatus(
            `Answers filled. ${blindCount === 1 ? "1 question has a figure" : `${blindCount} questions have figures`} the model couldn't see. Check the ones marked Low.`,
          );
        } else {
          progress.setStatus("Answers filled. Review and submit manually");
        }

        // Show results
        this.showResults(solvedExtraction.questions, fillReport);
      } catch (error) {
        log(`Solve failed: ${error.message}`);
        progress.setStatus(`Error: ${error.message}`, "error");
        progress.setStep(currentStep, "error");

        // Relay error to page console for debugging
        try {
          await sendMessageWithRetry(
            runtime,
            {
              type: MESSAGE_TYPES.AI_DEBUG,
              tabId: targetTabId,
              stage: "error",
              payload: { error: error.message, stack: error.stack },
            },
            { maxRetries: 1, baseDelay: 100, logger: log },
          );
        } catch (_) {
          // ignore relay failure
        }
      } finally {
        state.setIsProcessing(false);
        elements.solveBtn.disabled = false;
      }
    },

    /**
     * Resolve the provider, model, key, and endpoint for a stage.
     * @private
     * @param {Object} prefs - Model preferences
     * @param {"extraction"|"solving"} stage
     * @returns {Promise<Object>} Stage config or {error, providerId}
     */
    async resolveStageConfig(prefs, stage) {
      const providerId =
        stage === "extraction"
          ? prefs.extractionProvider
          : prefs.solvingProvider;
      const modelId =
        stage === "extraction" ? prefs.extractionModel : prefs.solvingModel;
      const reasoningLevel =
        stage === "extraction"
          ? prefs.extractionReasoningLevel
          : prefs.solvingReasoningLevel;

      if (!providerId || !modelId) {
        return {
          error: "Choose a provider and model in Settings first",
          providerId: providerId || null,
        };
      }

      const provider = await ai.getProvider(providerId);
      if (!provider) {
        return {
          error: "The saved provider is no longer in the models.dev catalog",
          providerId: null,
        };
      }

      const model = await ai.getModel(providerId, modelId);
      if (!model) {
        return {
          error: `The saved model for ${provider.name} is no longer in the catalog`,
          providerId,
        };
      }

      const apiKey = await storage.getApiKey(providerId);
      const endpoint =
        (await storage.getProviderEndpoint(providerId)) ||
        provider.endpoint ||
        "";

      if (!endpoint) {
        return {
          error: `Add a completion endpoint for ${provider.name} in Settings`,
          providerId,
        };
      }

      if (!apiKey && !isLocalEndpoint(endpoint)) {
        return {
          error: `Add an API key for ${provider.name} in Settings`,
          providerId,
        };
      }

      return {
        providerId,
        modelId,
        apiKey,
        endpoint,
        providerName: provider.name,
        reasoningLevel: reasoningLevel || "high",
      };
    },

    /**
     * Extract questions with recursive splitting on max token errors.
     * Splits until extraction succeeds, then merges results.
     * @private
     * @param {Object} config - Resolved stage config
     * @param {Object} pageData - Page data with html, url, title, images
     * @param {Array} screenshots
     * @returns {Promise<Object>} Merged extraction result
     */
    async extractWithRecursiveSplit(config, pageData, screenshots) {
      const MAX_DEPTH = 6;
      const pageInfo = { url: pageData.url, title: pageData.title };
      const images = pageData.images || [];

      const questionElements = this.findQuestionElements(pageData.html);
      log(`Found ${questionElements.length} question elements in HTML`);

      const attemptExtract = async (htmlChunk, depth) => {
        try {
          progress.setStatus("Extracting questions...", "loading");
          const result = await ai.extract({
            providerId: config.providerId,
            modelId: config.modelId,
            apiKey: config.apiKey,
            endpoint: config.endpoint,
            htmlContent: htmlChunk,
            pageInfo,
            images,
            screenshots,
            reasoningLevel: config.reasoningLevel,
          });
          log(
            `Extraction succeeded: ${result.questions?.length || 0} questions`,
          );
          return result;
        } catch (error) {
          if (!this.isMaxTokenError(error)) {
            throw error;
          }

          if (depth >= MAX_DEPTH) {
            throw new Error(
              "Extraction exceeded the split limit for the output size",
            );
          }

          log(`Extraction hit MAX_TOKENS, splitting (depth ${depth + 1})...`);
          progress.setStatus(
            "Output limit hit, splitting extraction...",
            "loading",
          );

          const chunks = this.splitHtmlForRetry(htmlChunk);
          if (!chunks || chunks.length < 2) {
            throw new Error(
              "Output limit hit during extraction but the page cannot be split further",
            );
          }

          const partResults = [];
          for (let i = 0; i < chunks.length; i++) {
            progress.setStatus(
              `Extracting split part ${i + 1}/${chunks.length}...`,
              "loading",
            );
            const partResult = await attemptExtract(chunks[i], depth + 1);
            partResults.push(partResult);
          }

          const merged = this.mergeExtractions(partResults);
          log(
            `Split extraction merged: ${merged.questions?.length || 0} total questions`,
          );
          return merged;
        }
      };

      return attemptExtract(pageData.html, 0);
    },

    /**
     * Find question elements in HTML for splitting
     * @private
     * @param {string} html - Full page HTML
     * @returns {Array<string>} Array of question element outerHTML strings
     */
    findQuestionElements(html) {
      const parser = new DOMParser();
      const doc = parser.parseFromString(html, "text/html");

      const selectors = [
        "[data-as-q]",
        ".qt-mc-question",
        ".gcb-assessment-item",
        ".assessment-question",
        '[class*="question"]',
      ];

      let questionElements = [];
      for (const selector of selectors) {
        // Drop matches nested inside another match so nothing is sent twice.
        const found = Array.from(doc.querySelectorAll(selector)).filter(
          (el) => !el.parentElement?.closest(selector),
        );
        if (found.length > questionElements.length) {
          questionElements = found;
        }
      }

      return questionElements.map((el) => el.outerHTML);
    },

    /**
     * Identify if an error indicates a MAX_TOKENS response
     * @private
     * @param {Error} error
     * @returns {boolean}
     */
    isMaxTokenError(error) {
      return /MAX_TOKENS/i.test(error?.message || "");
    },

    /**
     * Split HTML for retries: prefer question elements, fallback to length split
     * @private
     * @param {string} html
     * @returns {Array<string>}
     */
    splitHtmlForRetry(html) {
      const elements = this.findQuestionElements(html);
      if (elements.length >= 2) {
        return this.splitIntoChunks(elements, 2);
      }
      return this.splitHtmlByLength(html, 2);
    },

    /**
     * Split question HTML strings into N roughly equal chunks
     * @private
     * @param {Array<string>} questionHtmls - Array of question outerHTML strings
     * @param {number} numChunks - Number of chunks to create
     * @returns {Array<string>} Array of wrapped HTML chunks
     */
    splitIntoChunks(questionHtmls, numChunks) {
      const chunkSize = Math.ceil(questionHtmls.length / numChunks);
      const chunks = [];

      for (let i = 0; i < questionHtmls.length; i += chunkSize) {
        const slice = questionHtmls.slice(i, i + chunkSize);
        chunks.push(`<div class="assignment-chunk">${slice.join("\n")}</div>`);
      }

      return chunks;
    },

    /**
     * Split raw HTML into N chunks by length
     * @private
     * @param {string} html
     * @param {number} numChunks
     * @returns {Array<string>}
     */
    splitHtmlByLength(html, numChunks) {
      const chunkSize = Math.ceil(html.length / numChunks);
      const chunks = [];

      let start = 0;
      while (start < html.length) {
        let end = Math.min(start + chunkSize, html.length);
        // Cut between tags so no element is split in half.
        const boundary = html.indexOf("><", end);
        if (end < html.length && boundary !== -1) end = boundary + 1;
        chunks.push(
          `<div class="assignment-chunk">${html.slice(start, end)}</div>`,
        );
        start = end;
      }

      return chunks;
    },

    /**
     * Split questions into two chunks for solve retries
     * @private
     * @param {Array} questions
     * @returns {Array<Array>}
     */
    splitQuestionsForRetry(questions) {
      if (!questions || questions.length < 2) {
        return [];
      }

      const mid = Math.ceil(questions.length / 2);
      return [questions.slice(0, mid), questions.slice(mid)].filter(
        (chunk) => chunk.length > 0,
      );
    },

    /**
     * Merge multiple extraction results into one
     * @private
     * @param {Array<Object>} results - Array of extraction results
     * @returns {Object} Merged extraction
     */
    mergeExtractions(results) {
      const merged = {
        questions: [],
        submit_button_id: null,
        confirm_submit_button_ids: null,
      };
      const meta = { withheld: 0, fallbacks: [] };
      for (const result of results) {
        meta.withheld = Math.max(meta.withheld, result.meta?.withheld || 0);
        for (const key of result.meta?.fallbacks || []) {
          if (!meta.fallbacks.includes(key)) meta.fallbacks.push(key);
        }
      }
      Object.defineProperty(merged, "meta", {
        value: meta,
        enumerable: false,
        writable: true,
      });

      const seenQuestionIds = new Set();

      for (const result of results) {
        if (result.questions) {
          for (const question of result.questions) {
            const id = question?.question_id;
            if (id && seenQuestionIds.has(id)) {
              continue;
            }
            if (id) {
              seenQuestionIds.add(id);
            }
            merged.questions.push(question);
          }
        }
        if (!merged.submit_button_id && result.submit_button_id) {
          merged.submit_button_id = result.submit_button_id;
        }
        if (
          !merged.confirm_submit_button_ids &&
          result.confirm_submit_button_ids
        ) {
          merged.confirm_submit_button_ids = result.confirm_submit_button_ids;
        }
      }

      return merged;
    },

    /**
     * Solve questions with recursive splitting on max token errors.
     * Splits question sets until solving succeeds, then merges results.
     * @private
     * @param {Object} config - Resolved stage config
     * @param {Object} extraction - Extraction result with questions array
     * @param {Array} images
     * @param {Array} screenshots
     * @returns {Promise<Object>} Merged solve result
     */
    async solveWithRecursiveSplit(config, extraction, images, screenshots) {
      const MAX_DEPTH = 6;

      const attemptSolve = async (chunkExtraction, depth) => {
        try {
          progress.setStatus("Solving questions...", "loading");
          const result = await ai.solve({
            providerId: config.providerId,
            modelId: config.modelId,
            apiKey: config.apiKey,
            endpoint: config.endpoint,
            extractionResult: chunkExtraction,
            images,
            screenshots,
            reasoningLevel: config.reasoningLevel,
          });
          log(`Solve succeeded: ${result.questions?.length || 0} questions`);
          return result;
        } catch (error) {
          if (!this.isMaxTokenError(error)) {
            throw error;
          }

          if (depth >= MAX_DEPTH) {
            throw new Error(
              "Solving exceeded the split limit for the output size",
            );
          }

          const questions = chunkExtraction.questions || [];
          const questionChunks = this.splitQuestionsForRetry(questions);
          if (!questionChunks || questionChunks.length < 2) {
            throw new Error(
              "Output limit hit during solving but the questions cannot be split further",
            );
          }

          log(`Solve hit MAX_TOKENS, splitting (depth ${depth + 1})...`);
          progress.setStatus(
            "Output limit hit, splitting solving...",
            "loading",
          );

          const partResults = [];
          for (let i = 0; i < questionChunks.length; i++) {
            const partExtraction = {
              ...chunkExtraction,
              questions: questionChunks[i],
            };
            progress.setStatus(
              `Solving split part ${i + 1}/${questionChunks.length}...`,
              "loading",
            );
            const partResult = await attemptSolve(partExtraction, depth + 1);
            partResults.push(partResult);
          }

          const merged = this.mergeExtractions(partResults);
          log(
            `Split solve merged: ${merged.questions?.length || 0} total questions`,
          );
          return merged;
        }
      };

      return attemptSolve(extraction, 0);
    },

    /**
     * Split HTML into two parts based on question blocks
     * @deprecated Use extractWithRecursiveSplit instead
     * @private
     * @param {string} html - Full page HTML
     * @returns {{parts: Array<string>, questionCount: number}}
     */
    splitHtmlByQuestions(html) {
      const elements = this.findQuestionElements(html);

      if (elements.length < 2) {
        return { parts: [], questionCount: elements.length };
      }

      const chunks = this.splitIntoChunks(elements, 2);
      return { parts: chunks, questionCount: elements.length };
    },

    /**
     * Extract page HTML via content script
     * @private
     * @returns {Promise<PageData>}
     */
    async extractPageHTML() {
      log("Requesting page extraction...");
      const response = await sendMessageWithRetry(
        runtime,
        { type: MESSAGE_TYPES.EXTRACT_HTML },
        { maxRetries: 3, baseDelay: 200, logger: log },
      );

      if (response?.error) {
        throw new Error(response.error);
      }

      log(`HTML extracted, length: ${response?.html?.length}`);
      return response;
    },

    /**
     * Capture full-page screenshots
     * @private
     * @param {number} tabId - Tab ID
     * @param {number} windowId - Window ID
     * @returns {Promise<{screenshots: Array<Screenshot>}>}
     */
    async captureFullPageScreenshots(tabId, windowId) {
      log(`Requesting full-page screenshots for tab: ${tabId}`);
      const response = await sendMessageWithRetry(
        runtime,
        {
          type: MESSAGE_TYPES.CAPTURE_FULL_PAGE,
          tabId: tabId,
          windowId: windowId,
        },
        { maxRetries: 3, baseDelay: 200, logger: log },
      );

      if (response?.error) {
        throw new Error(response.error);
      }

      log(`Captured ${response?.screenshots?.length} screenshots`);
      return response;
    },

    /**
     * Fill all answers on the page
     * @private
     * @param {Array<ExtractedQuestion>} questions - Questions to fill
     * @param {number} [tabId] - Target tab ID
     */
    async fillAllAnswers(questions, tabId) {
      const report = [];
      for (let i = 0; i < questions.length; i++) {
        const q = questions[i];
        const answer = {
          question_id: q.question_id,
          question_type: q.question_type,
          question: q.question,
          choices: q.choices || [],
          inputs: q.inputs || [],
          answer_option_ids: q.answer?.answer_option_ids || [],
          answer_text: q.answer?.answer_text ?? "",
        };
        let entry = { question_id: q.question_id, ok: false, detail: "" };
        try {
          const response = await sendMessageWithRetry(
            runtime,
            { type: MESSAGE_TYPES.APPLY_ANSWERS, tabId, answers: [answer] },
            { maxRetries: 2, baseDelay: 100, logger: log },
          );
          entry = response?.report?.[0] || {
            ...entry,
            detail: response?.error || "no response from the page",
          };
        } catch (error) {
          entry.detail = error.message;
        }
        report.push(entry);
        progress.setProgress(i + 1, questions.length);
        await new Promise((r) => setTimeout(r, 100));
      }
      return report;
    },

    /**
     * Put solved answers back on the extracted questions. The extraction is
     * the source of truth for IDs, text and options; the solve step may
     * reorder, rename or drop them.
     * @private
     * @param {Array} extracted
     * @param {Array} solved
     * @returns {Array}
     */
    mergeSolvedQuestions(extracted, solved) {
      const byId = new Map(solved.map((q) => [String(q.question_id), q]));
      return extracted.map((question, index) => {
        const match =
          byId.get(String(question.question_id)) ||
          solved.find(
            (q) =>
              q.question &&
              question.question &&
              q.question.trim().slice(0, 60) ===
                question.question.trim().slice(0, 60),
          ) ||
          solved[index];
        const answer = match?.answer || {
          answer_option_ids: [],
          answer_text: "",
          confidence: "low",
          reasoning: "The model returned no answer for this question.",
        };
        // Map option ids the solver rewrote back to extracted ids by text.
        const choices = [...(question.choices || [])];
        const validIds = new Set(choices.map((c) => String(c.option_id)));
        const ids = (answer.answer_option_ids || []).map((id) => {
          if (validIds.has(String(id))) return String(id);
          const solvedText = match?.choices?.find(
            (c) => String(c.option_id) === String(id),
          )?.text;
          const byText = choices.find(
            (c) => solvedText && c.text.trim() === solvedText.trim(),
          );
          if (byText) return String(byText.option_id);
          // Unknown id: keep the solver's text so the page can match it.
          if (solvedText) {
            choices.push({ option_id: String(id), text: solvedText });
          }
          return String(id);
        });
        return {
          ...question,
          choices,
          answer: { ...answer, answer_option_ids: ids },
        };
      });
    },

    /**
     * Submit assignment
     * @private
     * @param {string} submitButtonId - ID of submit button
     * @param {number} [tabId] - Target tab ID
     */
    async submitAssignment(submitButtonId, tabId) {
      log("Requesting assignment submission...");
      const response = await sendMessageWithRetry(
        runtime,
        {
          type: MESSAGE_TYPES.SUBMIT_ASSIGNMENT,
          tabId: tabId,
          submitButtonId: submitButtonId,
          confirmButtonIds:
            state.getExtraction?.()?.confirm_submit_button_ids || {},
        },
        { maxRetries: 3, baseDelay: 200, logger: log },
      );

      if (response?.error) {
        throw new Error(response.error);
      }
      if (response && response.submitted === false) {
        throw new Error(
          `Answers are filled but submit failed: ${response.detail}. Submit on the page.`,
        );
      }
    },

    /**
     * Mark questions whose figure the solving model never saw.
     * @private
     * @param {Array<Object>} questions - Merged questions with answers
     * @param {Object} [meta] - Request notes from the solve call
     * @param {Array<Object>} images - Page images keyed by question block
     * @returns {number} How many questions were marked
     */
    flagHiddenFigures(questions, meta, images) {
      if (!meta?.withheld) return 0;
      const withFigure = new Set(images.map((image) => String(image.id)));
      const mentionsFigure =
        /\b(figure|fig\.|diagram|graph|image|picture|plot|chart|circuit|shown (below|above)|given (below|above))\b/i;
      let count = 0;
      for (const q of questions) {
        const hasFigure =
          withFigure.has(String(q.question_id)) ||
          mentionsFigure.test(q.question || "");
        if (!hasFigure) continue;
        q.answer = { ...q.answer, confidence: "low", figure_hidden: true };
        count += 1;
      }
      return count;
    },

    /**
     * Show results
     * @private
     * @param {Array<ExtractedQuestion>} questions - Questions with answers
     */
    showResults(questions, fillReport = []) {
      const failures = new Map(
        fillReport
          .filter((r) => !r.ok)
          .map((r) => [String(r.question_id), r.detail]),
      );
      log("Showing results...");

      progress.hideProgress();

      if (elements.resultsSection) {
        elements.resultsSection.classList.remove("hidden");
        elements.resultsSection.classList.add("flex");
      }

      if (elements.resultsCount) {
        elements.resultsCount.textContent = `${questions.length} question${
          questions.length === 1 ? "" : "s"
        }`;
      }

      /**
       * @param {string} type
       * @returns {string}
       */
      const formatType = (type) => {
        if (type === "single_choice") return "Single choice";
        if (type === "multi_choice") return "Multi select";
        if (type === "fill_blank") return "Fill in blank";
        return "Question";
      };

      const confidenceLabels = {
        high: "High",
        medium: "Medium",
        low: "Low",
      };

      let html = "";
      questions.forEach((q, i) => {
        const confidence = q.answer.confidence || "medium";
        const confidenceLabel = confidenceLabels[confidence] || "Medium";
        const questionText = q.question || "";
        const choices = q.choices || [];
        const answerOptionIds = q.answer.answer_option_ids || [];
        const reasoning = q.answer.reasoning || "";
        const qType = q.question_type || "single_choice";
        const isChoiceType =
          qType === "single_choice" || qType === "multi_choice";

        let choicesHtml = "";
        if (isChoiceType && choices.length > 0) {
          const rows = choices
            .map((choice, ci) => {
              const marker =
                ci < 26 ? String.fromCharCode(65 + ci) : String(ci + 1);
              const isCorrect = answerOptionIds.includes(choice.option_id);
              return `<div class="result-choice${isCorrect ? " result-choice--correct" : ""}">
                <span class="result-choice-letter">${marker}</span>
                <span class="result-choice-text">${escapeHtml(choice.text)}</span>
                ${
                  isCorrect
                    ? '<span class="result-choice-check"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><polyline points="20 6 9 17 4 12"></polyline></svg></span>'
                    : ""
                }
              </div>`;
            })
            .join("");
          choicesHtml = `<div class="result-choices">${rows}</div>`;
        }

        let fillHtml = "";
        if (!isChoiceType || choices.length === 0) {
          fillHtml = `<div class="result-fill-answer">
            <span class="result-fill-label">Answer</span>
            <span class="result-fill-text">${escapeHtml(q.answer.answer_text)}</span>
          </div>`;
        }

        let analysisHtml = "";
        if (reasoning) {
          analysisHtml = `<div class="result-analysis">
            <div class="result-analysis-header">
              <span class="result-analysis-icon">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon></svg>
              </span>
              <span class="result-analysis-title">Why this answer</span>
            </div>
            <p class="result-analysis-body">${escapeHtml(reasoning)}</p>
          </div>`;
        }

        const failure = failures.get(String(q.question_id));
        const failureHtml =
          failure !== undefined
            ? `<p class="result-unfilled">Not filled on the page${failure ? `: ${escapeHtml(failure)}` : ""}. Select it by hand.</p>`
            : "";

        const figureHtml = q.answer.figure_hidden
          ? '<p class="result-figure-note">Has a figure this model can\'t see. The answer is a guess from the text.</p>'
          : "";

        html += `<article class="result-item${failure !== undefined ? " result-item--unfilled" : ""}">
          <header class="result-meta">
            <span class="result-meta-num">Q${i + 1}</span>
            <span class="result-meta-type">${formatType(qType)}</span>
            <span class="result-conf result-conf--${confidence}" title="${confidenceLabel} confidence">${confidenceLabel}</span>
          </header>
          <h4 class="result-question">${escapeHtml(questionText)}</h4>
          ${failureHtml}
          ${figureHtml}
          ${choicesHtml}
          ${fillHtml}
          ${analysisHtml}
        </article>`;
      });

      if (elements.resultsList) {
        elements.resultsList.innerHTML = html;
      }
    },
  };
}
