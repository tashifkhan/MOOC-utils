/**
 * @fileoverview Markup-independent DOM helpers for the content script.
 *
 * Nothing here depends on NPTEL class names. Controls are found by what they
 * are (native inputs and ARIA roles), tagged with stable `data-as-ref`
 * attributes, and grouped into question blocks by structure. The model sees
 * those refs, and the applicator resolves them back to live elements.
 */

export const REF_ATTR = "data-as-ref";
export const QUESTION_ATTR = "data-as-q";

const CHOICE_ROLES = [
  "radio",
  "checkbox",
  "option",
  "menuitemradio",
  "menuitemcheckbox",
  "switch",
];
const TEXT_INPUT_TYPES = [
  "text",
  "number",
  "email",
  "search",
  "tel",
  "url",
  "",
];
const SKIP_INPUT_TYPES = [
  "hidden",
  "submit",
  "button",
  "reset",
  "image",
  "file",
];

const CONTROL_SELECTOR = [
  "input",
  "textarea",
  "select",
  "button",
  "[contenteditable='']",
  "[contenteditable='true']",
  ...CHOICE_ROLES.map((role) => `[role='${role}']`),
  "[role='button']",
  "[role='textbox']",
  "[role='combobox']",
  "[onclick]",
].join(",");

/**
 * Collapse whitespace and lowercase text for comparisons.
 * @param {string} text
 * @returns {string}
 */
export function normalizeText(text) {
  return String(text ?? "")
    .replace(/\s+/g, " ")
    .replace(/[​ ]/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Text similarity between 0 and 1, tolerant of punctuation and option
 * prefixes like "a)" or "1.".
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function textSimilarity(a, b) {
  const clean = (value) =>
    normalizeText(value)
      .replace(/^\(?[a-z0-9]{1,2}[).:\]]\s+/, "")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
  const x = clean(a);
  const y = clean(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.includes(y) || y.includes(x)) {
    return (
      (Math.min(x.length, y.length) / Math.max(x.length, y.length)) * 0.9 + 0.05
    );
  }
  const xs = new Set(x.split(" "));
  const ys = new Set(y.split(" "));
  let shared = 0;
  for (const word of xs) if (ys.has(word)) shared++;
  return ((2 * shared) / (xs.size + ys.size)) * 0.8;
}

/**
 * @param {Element} el
 * @returns {boolean}
 */
export function isVisible(el) {
  if (!el || !el.isConnected) return false;
  const style = getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden") return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 || rect.height > 0;
}

/**
 * Classify a control element.
 * @param {Element} el
 * @returns {"radio"|"checkbox"|"text"|"select"|"button"|null}
 */
export function controlKind(el) {
  const tag = el.tagName;
  if (tag === "INPUT") {
    const type = (el.getAttribute("type") || "").toLowerCase();
    if (type === "radio") return "radio";
    if (type === "checkbox") return "checkbox";
    if (type === "submit" || type === "button" || type === "image")
      return "button";
    if (SKIP_INPUT_TYPES.includes(type)) return null;
    if (TEXT_INPUT_TYPES.includes(type) || !type) return "text";
    return "text";
  }
  if (tag === "TEXTAREA") return "text";
  if (tag === "SELECT") return "select";
  if (tag === "BUTTON") return "button";
  const role = (el.getAttribute("role") || "").toLowerCase();
  if (role === "radio" || role === "menuitemradio" || role === "option")
    return "radio";
  if (role === "checkbox" || role === "menuitemcheckbox" || role === "switch")
    return "checkbox";
  if (role === "textbox" || el.isContentEditable) return "text";
  if (role === "combobox") return "select";
  if (role === "button" || el.hasAttribute("onclick")) return "button";
  return null;
}

/**
 * Every control in the document, including open shadow roots.
 * @param {ParentNode} [root=document]
 * @returns {Element[]}
 */
export function findControls(root = document) {
  const found = [];
  const visit = (node) => {
    for (const el of node.querySelectorAll(CONTROL_SELECTOR)) {
      // A role element wrapping a native input is the input's label, not a
      // second control.
      if (
        el.tagName !== "INPUT" &&
        el.querySelector("input[type=radio],input[type=checkbox]") &&
        CHOICE_ROLES.includes(el.getAttribute("role"))
      ) {
        continue;
      }
      if (controlKind(el)) found.push(el);
    }
    for (const host of node.querySelectorAll("*")) {
      if (host.shadowRoot) visit(host.shadowRoot);
    }
  };
  visit(root);
  return found;
}

/**
 * Answerable controls: choices and text fields.
 * @param {ParentNode} [root=document]
 * @returns {Element[]}
 */
export function findAnswerControls(root = document) {
  return findControls(root).filter((el) => {
    const kind = controlKind(el);
    return (
      kind === "radio" ||
      kind === "checkbox" ||
      kind === "text" ||
      kind === "select"
    );
  });
}

let refCounter = 0;

/**
 * Give an element a stable ref, reusing an existing one.
 * @param {Element} el
 * @returns {string}
 */
export function ensureRef(el) {
  let ref = el.getAttribute(REF_ATTR);
  if (!ref) {
    refCounter += 1;
    ref = `r${refCounter}`;
    while (document.querySelector(`[${REF_ATTR}="${ref}"]`)) {
      refCounter += 1;
      ref = `r${refCounter}`;
    }
    el.setAttribute(REF_ATTR, ref);
  }
  return ref;
}

/**
 * Find an element by ref, searching open shadow roots too.
 * @param {string} ref
 * @returns {Element|null}
 */
export function findByRef(ref) {
  if (!ref) return null;
  const selector = `[${REF_ATTR}="${CSS.escape(String(ref))}"]`;
  const direct = document.querySelector(selector);
  if (direct) return direct;
  for (const host of document.querySelectorAll("*")) {
    const hit = host.shadowRoot?.querySelector(selector);
    if (hit) return hit;
  }
  return null;
}

/**
 * Visible label text of a control.
 * @param {Element} el
 * @returns {string}
 */
export function labelText(el) {
  const parts = [];
  const aria = el.getAttribute("aria-label");
  if (aria) parts.push(aria);
  const labelledBy = el.getAttribute("aria-labelledby");
  if (labelledBy) {
    for (const id of labelledBy.split(/\s+/)) {
      const target = document.getElementById(id);
      if (target) parts.push(target.textContent);
    }
  }
  if (el.id) {
    for (const label of document.querySelectorAll(
      `label[for="${CSS.escape(el.id)}"]`,
    )) {
      parts.push(label.textContent);
    }
  }
  const wrapping = el.closest("label");
  if (wrapping) parts.push(wrapping.textContent);
  if (
    el.tagName !== "INPUT" &&
    el.tagName !== "SELECT" &&
    el.tagName !== "TEXTAREA"
  ) {
    parts.push(el.textContent);
  }
  if (!parts.join("").trim()) {
    // Unlabelled input: use the nearest sibling text.
    let sib = el.nextSibling;
    while (sib && !(sib.textContent || "").trim()) sib = sib.nextSibling;
    if (sib) parts.push(sib.textContent);
    if (!parts.join("").trim() && el.parentElement) {
      parts.push(el.parentElement.textContent);
    }
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

/**
 * Group key for a control: radios and checkboxes share a group by name or
 * radiogroup; every text field is its own group.
 * @param {Element} el
 * @returns {string}
 */
function groupKey(el) {
  const kind = controlKind(el);
  if (
    (kind === "radio" || kind === "checkbox") &&
    el.tagName === "INPUT" &&
    el.name
  ) {
    return `name:${el.name}`;
  }
  if (kind === "radio" || kind === "checkbox") {
    const group = el.closest(
      "[role=radiogroup],[role=group],[role=listbox],fieldset",
    );
    if (group) return `group:${ensureRef(group)}`;
    if (el.parentElement)
      return `parent:${ensureRef(el.parentElement.parentElement || el.parentElement)}`;
  }
  return `self:${ensureRef(el)}`;
}

/**
 * Lowest common ancestor of a set of nodes.
 * @param {Element[]} nodes
 * @returns {Element|null}
 */
export function commonAncestor(nodes) {
  if (!nodes.length) return null;
  let ancestor = nodes[0];
  while (ancestor && !nodes.every((node) => ancestor.contains(node))) {
    ancestor = ancestor.parentElement;
  }
  return ancestor;
}

/**
 * Group answer controls into question blocks and tag each block with
 * `data-as-q`. A block is the largest ancestor of a group that holds no
 * controls from any other group.
 * @param {Element[]} controls
 * @returns {Array<{id: string, block: Element, controls: Element[]}>}
 */
export function tagQuestionBlocks(controls) {
  const groups = new Map();
  for (const el of controls) {
    const key = groupKey(el);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(el);
  }

  const result = [];
  let index = 0;
  for (const members of groups.values()) {
    const own = new Set(members);
    const others = controls.filter((el) => !own.has(el));
    let block = commonAncestor(members) || members[0];
    while (block.parentElement && block.parentElement !== document.body) {
      const parent = block.parentElement;
      if (others.some((el) => parent.contains(el))) break;
      block = parent;
    }
    index += 1;
    let id = block.getAttribute(QUESTION_ATTR);
    if (!id) {
      id = `q${index}`;
      block.setAttribute(QUESTION_ATTR, id);
    }
    result.push({ id, block, controls: members });
  }
  return result;
}

/**
 * Smallest element holding every answer control and the submit button.
 * @param {Element[]} controls
 * @returns {Element}
 */
export function assignmentContainer(controls) {
  const ancestor = commonAncestor(controls);
  if (!ancestor) return document.body;
  // Climb until the container carries some heading or prose around the
  // controls, so the question text is included.
  let container = ancestor;
  while (
    container.parentElement &&
    container !== document.body &&
    normalizeText(container.textContent).length < 40
  ) {
    container = container.parentElement;
  }
  return container;
}

/**
 * Whether a choice control is currently selected.
 * @param {Element} el
 * @returns {boolean}
 */
export function isChecked(el) {
  if (el.tagName === "INPUT") return el.checked;
  const aria =
    el.getAttribute("aria-checked") ??
    el.getAttribute("aria-selected") ??
    el.getAttribute("aria-pressed");
  if (aria !== null) return aria === "true";
  const nested = el.querySelector("input[type=radio],input[type=checkbox]");
  return nested ? nested.checked : false;
}

/**
 * Click an element the way a person would, so frameworks see the events.
 * @param {Element} el
 */
export function humanClick(el) {
  el.scrollIntoView?.({ block: "center", inline: "nearest" });
  const opts = { bubbles: true, cancelable: true, view: window };
  el.dispatchEvent(new PointerEvent("pointerdown", opts));
  el.dispatchEvent(new MouseEvent("mousedown", opts));
  el.dispatchEvent(new PointerEvent("pointerup", opts));
  el.dispatchEvent(new MouseEvent("mouseup", opts));
  el.click();
}

/**
 * Set a value through the native setter so React, Vue and Angular bindings
 * observe the change.
 * @param {HTMLInputElement|HTMLTextAreaElement|HTMLSelectElement} el
 * @param {string} value
 */
export function setNativeValue(el, value) {
  const proto = Object.getPrototypeOf(el);
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) setter.call(el, value);
  else el.value = value;
}

/**
 * Set a checkbox or radio state through the native setter and fire events.
 * @param {HTMLInputElement} el
 * @param {boolean} checked
 */
export function setNativeChecked(el, checked) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "checked",
  )?.set;
  if (setter) setter.call(el, checked);
  else el.checked = checked;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

/**
 * Clickable stand-in for a hidden native input: its label or wrapper.
 * @param {Element} el
 * @returns {Element}
 */
export function clickTarget(el) {
  if (el.tagName !== "INPUT" || isVisible(el)) return el;
  if (el.id) {
    const label = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
    if (label && isVisible(label)) return label;
  }
  const wrapping = el.closest("label");
  if (wrapping && isVisible(wrapping)) return wrapping;
  return el.parentElement && isVisible(el.parentElement)
    ? el.parentElement
    : el;
}

/**
 * Wait for a condition, polling every 50ms.
 * @param {() => any} check
 * @param {number} [timeout=1500]
 * @returns {Promise<any>}
 */
export async function waitFor(check, timeout = 1500) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const value = check();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 50));
  }
  return check();
}
