/**
 * @fileoverview Applies answers to the page and reports what actually stuck.
 *
 * Each target is resolved through a chain that survives markup changes:
 * `data-as-ref` → id → name/value → visible option text inside the matching
 * question block. Every change is verified by reading the control back.
 */

import {
  QUESTION_ATTR,
  clickTarget,
  controlKind,
  findAnswerControls,
  findByRef,
  findControls,
  humanClick,
  isChecked,
  isVisible,
  labelText,
  normalizeText,
  setNativeChecked,
  setNativeValue,
  tagQuestionBlocks,
  textSimilarity,
  waitFor,
} from "./dom.js";
import { findSubmitButton } from "./extractor.js";

const MATCH_THRESHOLD = 0.6;
const CONFIRM_TEXT = /^(yes|ok|okay|submit|confirm|continue|proceed)\b/i;
const NEGATIVE_TEXT = /cancel|no\b|back|close|review/i;

/**
 * Turn whatever an id resolves to into the control itself.
 * @param {Element|null} el
 * @returns {Element|null}
 */
function toControl(el) {
  if (!el) return null;
  if (controlKind(el) && controlKind(el) !== "button") return el;
  if (el.tagName === "LABEL") {
    return el.control || el.querySelector("input,textarea,select") || null;
  }
  const inner = findAnswerControls(el);
  return inner.length === 1 ? inner[0] : null;
}

/**
 * Look an id up by ref, DOM id, then name/value, inside a scope first.
 * @param {string} id
 * @param {ParentNode} scope
 * @returns {Element|null}
 */
function resolveById(id, scope) {
  if (!id) return null;
  const value = String(id);
  const byRef = toControl(findByRef(value));
  if (byRef) return byRef;
  const byId = toControl(document.getElementById(value));
  if (byId) return byId;
  const escaped = CSS.escape(value);
  for (const root of [scope, document]) {
    if (!root) continue;
    const byValue = toControl(
      root.querySelector(`input[value="${escaped}"]`) ||
        root.querySelector(`[data-value="${escaped}"]`),
    );
    if (byValue) return byValue;
    // A name is shared by every option in a group, so only text fields match.
    const byName = toControl(root.querySelector(`[name="${escaped}"]`));
    if (byName && ["text", "select"].includes(controlKind(byName)))
      return byName;
  }
  return null;
}

/**
 * Best control in a scope whose label matches the text.
 * @param {string} text
 * @param {Element[]} candidates
 * @returns {Element|null}
 */
function resolveByText(text, candidates) {
  if (!text) return null;
  let best = null;
  let bestScore = 0;
  for (const el of candidates) {
    const score = textSimilarity(labelText(el), text);
    if (score > bestScore) {
      best = el;
      bestScore = score;
    }
  }
  return bestScore >= MATCH_THRESHOLD ? best : null;
}

/**
 * Text that introduces a block: its own text plus a preceding sibling, for
 * layouts where the question sits next to its options instead of around them.
 * @param {Element} block
 * @returns {string}
 */
function blockContext(block) {
  const prev = block.previousElementSibling;
  return `${prev && !prev.hasAttribute(QUESTION_ATTR) ? prev.textContent : ""} ${block.textContent}`;
}

/**
 * Create applicator service
 * @param {Object} deps - Dependencies
 * @param {Object} [deps.logger] - Optional logger instance
 * @returns {Object} Applicator with applyAnswers and submitAssignment methods
 */
export function createApplicator({ logger = null } = {}) {
  const log = logger?.log || (() => {});

  /**
   * Find the question block for an answer.
   * @param {Object} answer
   * @returns {Element|null}
   */
  function resolveBlock(answer) {
    const id = answer.question_id ? String(answer.question_id) : "";
    if (id) {
      const tagged = document.querySelector(
        `[${QUESTION_ATTR}="${CSS.escape(id)}"]`,
      );
      if (tagged) return tagged;
      const byId = document.getElementById(id);
      if (byId && findAnswerControls(byId).length) return byId;
    }
    const blocks = tagQuestionBlocks(findAnswerControls()).map((b) => b.block);
    if (!answer.question || !blocks.length) return null;
    let best = null;
    let bestScore = 0;
    for (const block of blocks) {
      const context = normalizeText(blockContext(block));
      const question = normalizeText(answer.question);
      const score = context.includes(question.slice(0, 80))
        ? 1
        : textSimilarity(context, question);
      if (score > bestScore) {
        best = block;
        bestScore = score;
      }
    }
    return bestScore >= 0.35 ? best : null;
  }

  /**
   * Set a choice control to the wanted state and confirm it stuck.
   * @param {Element} control
   * @param {boolean} wanted
   * @returns {Promise<boolean>}
   */
  async function setChoice(control, wanted) {
    if (isChecked(control) === wanted) return true;
    humanClick(clickTarget(control));
    if (await waitFor(() => isChecked(control) === wanted, 400)) return true;
    if (control.tagName === "INPUT") {
      setNativeChecked(control, wanted);
      return isChecked(control) === wanted;
    }
    const nested = control.querySelector(
      "input[type=radio],input[type=checkbox]",
    );
    if (nested) {
      setNativeChecked(nested, wanted);
      return isChecked(control) === wanted;
    }
    return false;
  }

  /**
   * Type a value into a text-like control and confirm it stuck.
   * @param {Element} control
   * @param {string} text
   * @returns {Promise<boolean>}
   */
  async function setText(control, text) {
    const value = String(text ?? "");
    control.scrollIntoView?.({ block: "center" });
    control.focus?.();
    if (control.tagName === "SELECT") {
      const option =
        [...control.options].find((o) => o.value === value) ||
        [...control.options].find(
          (o) => textSimilarity(o.textContent, value) >= MATCH_THRESHOLD,
        );
      if (!option) return false;
      setNativeValue(control, option.value);
    } else if (control.isContentEditable) {
      control.textContent = value;
    } else {
      setNativeValue(control, value);
    }
    control.dispatchEvent(new Event("input", { bubbles: true }));
    control.dispatchEvent(new Event("change", { bubbles: true }));
    control.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true }));
    control.blur?.();
    const now = control.isContentEditable ? control.textContent : control.value;
    return control.tagName === "SELECT"
      ? true
      : normalizeText(now) === normalizeText(value);
  }

  /**
   * Option ids and texts the model selected.
   * @param {Object} answer
   * @returns {Array<{id: string, text: string}>}
   */
  function selectedOptions(answer) {
    const ids =
      answer.answer_option_ids ??
      (Array.isArray(answer.answer_option_id)
        ? answer.answer_option_id
        : answer.answer_option_id
          ? [answer.answer_option_id]
          : []);
    const choices = answer.choices || [];
    const picked = ids.map((id) => ({
      id: String(id),
      text: choices.find((c) => String(c.option_id) === String(id))?.text || "",
    }));
    // A model that answered with text only still gets matched by text.
    if (!picked.length && answer.answer_text) {
      for (const part of String(answer.answer_text).split(/\s*[,;]\s*/)) {
        if (part) picked.push({ id: "", text: part });
      }
    }
    return picked;
  }

  /**
   * Apply one choice question.
   * @param {Object} answer
   * @param {boolean} multi
   * @returns {Promise<Object>}
   */
  async function applyChoice(answer, multi) {
    const block = resolveBlock(answer);
    const kind = multi ? "checkbox" : "radio";
    const scoped = findAnswerControls(block || document).filter(
      (el) =>
        controlKind(el) === kind || (!multi && controlKind(el) === "checkbox"),
    );
    const picked = selectedOptions(answer);
    if (!picked.length)
      return { ok: false, detail: "no option selected by the model" };

    const targets = [];
    const missing = [];
    for (const option of picked) {
      const byId = resolveById(option.id, block);
      const control =
        (byId && (!block || block.contains(byId) || !scoped.length)
          ? byId
          : null) ||
        resolveByText(option.text, scoped) ||
        byId;
      if (control) targets.push(control);
      else missing.push(option.text || option.id);
    }

    let ok = targets.length > 0;
    for (const control of multi ? targets : targets.slice(0, 1)) {
      ok = (await setChoice(control, true)) && ok;
    }
    if (multi && block) {
      for (const other of scoped) {
        if (!targets.includes(other) && isChecked(other)) {
          await setChoice(other, false);
        }
      }
    }
    return {
      ok: ok && missing.length === 0,
      detail: missing.length
        ? `could not find option: ${missing.join(", ")}`
        : "",
    };
  }

  /**
   * Apply one fill-in question.
   * @param {Object} answer
   * @returns {Promise<Object>}
   */
  async function applyFill(answer) {
    const text = answer.answer_text;
    if (text === undefined || text === null || text === "") {
      return { ok: false, detail: "no answer text" };
    }
    const block = resolveBlock(answer);
    const ids = [
      ...(answer.inputs || []).map((input) => input.input_id),
      ...(answer.answer_option_ids || []),
      ...(answer.answer_option_id ? [].concat(answer.answer_option_id) : []),
    ];
    let control = null;
    for (const id of ids) {
      const hit = resolveById(id, block);
      if (hit && ["text", "select"].includes(controlKind(hit))) {
        control = hit;
        break;
      }
    }
    if (!control && block) {
      const fields = findAnswerControls(block).filter((el) =>
        ["text", "select"].includes(controlKind(el)),
      );
      control =
        fields.find((el) => !el.value && isVisible(el)) || fields[0] || null;
    }
    if (!control) return { ok: false, detail: "could not find the input" };
    const ok = await setText(control, text);
    return { ok, detail: ok ? "" : "the page rejected the value" };
  }

  return {
    /**
     * Apply answers and report per question.
     * @param {Array<Object>} answers
     * @returns {Promise<Array<{question_id: string, ok: boolean, detail: string}>>}
     */
    async applyAnswers(answers) {
      if (!Array.isArray(answers)) return [];
      const report = [];
      for (const answer of answers) {
        let result;
        try {
          if (answer.question_type === "multi_choice")
            result = await applyChoice(answer, true);
          else if (answer.question_type === "fill_blank")
            result = await applyFill(answer);
          else result = await applyChoice(answer, false);
        } catch (err) {
          result = { ok: false, detail: err.message };
        }
        log(
          `Q ${answer.question_id}: ${result.ok ? "filled" : `failed, ${result.detail}`}`,
        );
        report.push({ question_id: answer.question_id, ...result });
      }
      return report;
    },

    /**
     * Click submit, then any confirmation the page raises.
     * @param {string} submitButtonId - Ref or id of the submit control
     * @param {Object} [confirmButtonIds] - Known confirmation button ids
     * @returns {Promise<{submitted: boolean, confirmed: boolean, detail: string}>}
     */
    async submitAssignment(submitButtonId, confirmButtonIds = {}) {
      const button =
        findByRef(submitButtonId) ||
        (submitButtonId && document.getElementById(submitButtonId)) ||
        findSubmitButton();

      const visibleBefore = new Set(findControls().filter(isVisible));

      if (button) {
        humanClick(button);
      } else {
        const form = findAnswerControls()[0]?.closest("form");
        if (!form)
          return {
            submitted: false,
            confirmed: false,
            detail: "no submit button found",
          };
        form.requestSubmit ? form.requestSubmit() : form.submit();
      }

      const knownIds = [
        confirmButtonIds.not_all_attempt_submit,
        confirmButtonIds.no_attempt_ok,
        "assessment-not-all-attempt-submit",
        "assessment-no-attempt-ok",
      ].filter(Boolean);

      const confirm = await waitFor(() => {
        for (const id of knownIds) {
          const el = document.getElementById(id) || findByRef(id);
          if (el && isVisible(el)) return el;
        }
        return findControls().find((el) => {
          if (el === button || visibleBefore.has(el) || !isVisible(el))
            return false;
          if (controlKind(el) !== "button") return false;
          const text = (labelText(el) || el.value || "").trim();
          return CONFIRM_TEXT.test(text) && !NEGATIVE_TEXT.test(text);
        });
      }, 2500);

      if (confirm) {
        humanClick(confirm);
        log("Confirmation clicked");
      }
      return { submitted: true, confirmed: Boolean(confirm), detail: "" };
    },
  };
}

export default createApplicator;
