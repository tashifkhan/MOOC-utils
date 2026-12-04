/**
 * @fileoverview Page snapshot for the model.
 *
 * The extractor does not rely on NPTEL class names. It finds the answer
 * controls on the page, tags every control with a `data-as-ref`, groups them
 * into `data-as-q` question blocks, and sends a cleaned copy of the smallest
 * container that holds them. Known NPTEL containers are only a preference.
 */

import {
  QUESTION_ATTR,
  REF_ATTR,
  assignmentContainer,
  clickTarget,
  controlKind,
  ensureRef,
  findAnswerControls,
  findControls,
  isVisible,
  labelText,
  normalizeText,
  tagQuestionBlocks,
} from "./dom.js";

const KNOWN_CONTAINERS = [
  ".assessment-contents",
  ".qt-assessment",
  ".gcb-assessment-contents",
  "#assessment-main",
  'form[action*="answer"]',
  ".gcb-lesson-content",
  "#gcb-main-content",
  ".gcb-article",
];

const KNOWN_QUESTION_SELECTORS = [
  ".qt-mc-question",
  ".gcb-assessment-item",
  ".assessment-question",
];

const DROP_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "SVG",
  "LINK",
  "META",
  "IFRAME",
  "CANVAS",
  "VIDEO",
  "AUDIO",
  "TEMPLATE",
  "OBJECT",
  "EMBED",
]);

const KEEP_ATTRS = new Set([
  REF_ATTR,
  QUESTION_ATTR,
  "id",
  "name",
  "type",
  "value",
  "for",
  "role",
  "aria-label",
  "aria-checked",
  "checked",
  "placeholder",
  "alt",
  "title",
  "src",
  "colspan",
  "rowspan",
]);

const SUBMIT_TEXT = /\bsubmit\b|\bfinish\b|\bturn in\b/i;

/**
 * Find the page's submit control without relying on fixed IDs.
 * @returns {Element|null}
 */
export function findSubmitButton() {
  const known =
    document.querySelector("#submitbutton") ||
    document.querySelector("input[type=submit]") ||
    document.querySelector("button[type=submit]");
  const buttons = findControls().filter((el) => controlKind(el) === "button");
  const scored = buttons
    .map((el) => {
      const text = labelText(el) || el.value || "";
      let score = 0;
      if (SUBMIT_TEXT.test(text)) score += 3;
      if (/save/i.test(text) && !/submit/i.test(text)) score -= 1;
      if (/cancel|reset|clear|back/i.test(text)) score -= 4;
      if (el === known) score += 2;
      if (isVisible(el)) score += 1;
      return { el, score };
    })
    .filter((entry) => entry.score >= 3)
    .sort((a, b) => b.score - a.score);
  return scored[0]?.el || known || null;
}

/**
 * Copy a subtree with only the structure and attributes the model needs.
 * @param {Element} root
 * @returns {string}
 */
function cleanSnapshot(root) {
  const clone = root.cloneNode(true);
  // Live state (checked, typed values) lives in properties, not attributes.
  const live = root.querySelectorAll("input, textarea");
  const copies = clone.querySelectorAll("input, textarea");
  live.forEach((el, i) => {
    const copy = copies[i];
    if (!copy) return;
    if (el.type === "radio" || el.type === "checkbox") {
      if (el.checked) copy.setAttribute("checked", "");
      else copy.removeAttribute("checked");
    } else if (el.value) {
      copy.setAttribute("value", el.value);
    }
  });
  const walker = document.createTreeWalker(
    clone,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_COMMENT,
  );
  const remove = [];
  let node = walker.currentNode;
  while (node) {
    if (
      node.nodeType === Node.COMMENT_NODE ||
      DROP_TAGS.has(node.nodeName.toUpperCase())
    ) {
      remove.push(node);
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      for (const attr of [...node.attributes]) {
        if (!KEEP_ATTRS.has(attr.name)) {
          node.removeAttribute(attr.name);
        } else if (attr.name === "src" && attr.value.startsWith("data:")) {
          node.setAttribute("src", "inline-image");
        }
      }
    }
    node = walker.nextNode();
  }
  for (const dead of remove) dead.remove();
  return clone.outerHTML.replace(/\s{2,}/g, " ").replace(/>\s+</g, "><");
}

/**
 * Create extractor service
 * @param {Object} deps - Dependencies
 * @param {Object} [deps.logger] - Optional logger instance
 * @returns {Object} Extractor with extractPageHTML, extractImages and getPageInfo
 */
export function createExtractor({ logger = null } = {}) {
  const log = logger?.log || (() => {});
  const warn = logger?.warn || (() => {});

  /**
   * Tag controls and blocks, then pick the container.
   * @returns {{container: Element, blocks: Array, controls: Element[], submit: Element|null}}
   */
  function scan() {
    const controls = findAnswerControls();
    for (const el of findControls()) ensureRef(el);
    const blocks = tagQuestionBlocks(controls);
    const submit = findSubmitButton();
    if (submit) ensureRef(submit);

    let container = null;
    for (const selector of KNOWN_CONTAINERS) {
      const candidate = document.querySelector(selector);
      if (candidate && controls.every((el) => candidate.contains(el))) {
        container = candidate;
        log(`Using known container: ${selector}`);
        break;
      }
    }
    if (!container && controls.length) {
      container = assignmentContainer(controls);
      log(`Using structural container: <${container.tagName.toLowerCase()}>`);
    }
    if (!container) {
      container =
        document.querySelector("main") ||
        document.querySelector("[role=main]") ||
        document.body;
      log("No controls found, using main content");
    }
    return { container, blocks, controls, submit };
  }

  return {
    /**
     * Extract a cleaned, ref-tagged snapshot of the assignment.
     * @returns {Object} Page data including HTML, images, URL and submit ref
     */
    extractPageHTML() {
      log("Extracting page HTML...");
      const { container, blocks, submit } = scan();

      let html = cleanSnapshot(container);
      if (submit && !container.contains(submit)) {
        html += `\n<!-- Submit control outside the container -->\n${cleanSnapshot(submit)}`;
      }
      log(`Snapshot: ${html.length} chars, ${blocks.length} question blocks`);

      const images = this.extractImages(container);
      const submitButtonId = submit ? submit.getAttribute(REF_ATTR) : "";

      return {
        html,
        images,
        url: window.location.href,
        title: document.title,
        submitButtonId,
        confirmButtonIds: {
          not_all_attempt_submit: "assessment-not-all-attempt-submit",
          not_all_attempt_cancel: "assessment-not-all-attempt-cancel",
          no_attempt_ok: "assessment-no-attempt-ok",
        },
        questionBlockCount: blocks.length,
      };
    },

    /**
     * Extract images and convert to base64
     * @param {HTMLElement} container - Container element to search for images
     * @returns {Array<Object>} Array of extracted image objects
     */
    extractImages(container) {
      const images = [];
      const imgElements = container.querySelectorAll("img");

      log(`Found ${imgElements.length} images`);

      for (const img of imgElements) {
        try {
          if (img.naturalWidth < 50 || img.naturalHeight < 50) continue;
          if (!img.complete || img.naturalWidth === 0) continue;

          let base64Data = null;
          let mimeType = "image/png";

          if (img.src.startsWith("data:")) {
            const match = img.src.match(/^data:([^;]+);base64,(.+)$/);
            if (match) {
              mimeType = match[1];
              base64Data = match[2];
            }
          } else {
            try {
              const canvas = document.createElement("canvas");
              canvas.width = img.naturalWidth;
              canvas.height = img.naturalHeight;
              canvas.getContext("2d").drawImage(img, 0, 0);
              const match = canvas
                .toDataURL("image/png")
                .match(/^data:([^;]+);base64,(.+)$/);
              if (match) {
                mimeType = match[1];
                base64Data = match[2];
              }
            } catch (canvasError) {
              log(`Cannot convert image (CORS): ${img.src}`);
              continue;
            }
          }

          if (base64Data) {
            const block = img.closest(`[${QUESTION_ATTR}]`);
            const questionId =
              block?.getAttribute(QUESTION_ATTR) ||
              img.id ||
              `img-${images.length}`;

            images.push({
              id: questionId,
              mimeType,
              base64: base64Data,
              alt: img.alt || "",
              width: img.naturalWidth,
              height: img.naturalHeight,
            });
          }
        } catch (error) {
          warn(`Error extracting image: ${error}`);
        }
      }

      return images;
    },

    /**
     * Quick page info for assignment detection.
     * @returns {Object} Page info with title, question count and assignment flag
     */
    getPageInfo() {
      let questionCount = 0;
      for (const selector of KNOWN_QUESTION_SELECTORS) {
        questionCount = Math.max(
          questionCount,
          document.querySelectorAll(selector).length,
        );
      }
      if (questionCount === 0) {
        const controls = findAnswerControls().filter((el) =>
          isVisible(clickTarget(el)),
        );
        if (controls.length) questionCount = tagQuestionBlocks(controls).length;
      }

      let title = document.title;
      for (const selector of [
        ".assessment-title",
        ".gcb-assessment-title",
        "h1.assessment-heading",
        ".unit-title",
        "h1",
        "h2",
      ]) {
        const text = document.querySelector(selector)?.textContent?.trim();
        if (text) {
          title = text;
          break;
        }
      }

      const url = window.location.href;
      const isAssignment =
        questionCount > 0 ||
        /assess|assign|quiz|exam|test/i.test(url) ||
        /assignment|quiz|assessment/i.test(normalizeText(title));

      return {
        title: title.replace(/\s+/g, " "),
        questionCount,
        isAssignment,
        url,
      };
    },
  };
}

export default createExtractor;
