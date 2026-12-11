export const EDITOR_CANDIDATE_SELECTOR =
  'textarea:not([disabled]):not([readonly]), [contenteditable="true"], [contenteditable=""], [role="textbox"]';

const BUTTON_CANDIDATE_SELECTOR = 'button, input[type="submit"], [role="button"]';

const NON_SEND_CORE_PATTERN =
  "stop|cancel|abort|attach|upload|download|export|share|mic|microphone|voice|audio|record|menu|more|options|settings|model|copy|delete|remove|regenerate|retry|search|web|reason|think|canvas|clear|close|back";

const NON_SEND_CORE_TOKEN_RE = new RegExp(`\\b(?:${NON_SEND_CORE_PATTERN})\\b`, "i");

const NON_SEND_TOKEN_RE = new RegExp(
  `\\b(?:${NON_SEND_CORE_PATTERN}|save|edit)\\b`,
  "i"
);

const SEND_TECH_TOKEN_RE =
  /(?<![a-z])(?:send|submit|send-button|submit-button|send-message|composer-submit|run-button)(?![a-z])/i;

const SEND_ICON_NAME_RE =
  /^(?:send|arrow_upward|arrow_forward|north|east|publish)$/i;

const IGNORED_TEXTAREA_NAMES = new Set([
  "g-recaptcha-response",
  "h-captcha-response",
  "cf-turnstile-response",
]);

const EDITABLE_INPUT_TYPES = new Set(["text", "search", "url", "email", "tel", ""]);

export const programmaticSendEditors = new WeakSet<HTMLElement>();

function isElementVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  const style = window.getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden") return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function isHiddenByAncestor(el: HTMLElement): boolean {
  return el.closest('[aria-hidden="true"]') !== null;
}

function isInsideOwnHost(node: Node, ownHost?: Element | null): boolean {
  if (!ownHost) return false;
  const root = node.getRootNode();
  return root instanceof ShadowRoot && root.host === ownHost;
}

function isSimpleEditableElement(el: HTMLElement): boolean {
  if (el instanceof HTMLTextAreaElement) {
    return !el.disabled && !el.readOnly && !IGNORED_TEXTAREA_NAMES.has(el.name);
  }
  if (el instanceof HTMLInputElement) {
    return (
      !el.disabled &&
      !el.readOnly &&
      EDITABLE_INPUT_TYPES.has(el.type.toLowerCase())
    );
  }
  const ce = el.getAttribute("contenteditable");
  if (ce === "true" || ce === "" || el.isContentEditable) {
    return el.getAttribute("aria-disabled") !== "true";
  }
  return (
    el.getAttribute("role") === "textbox" &&
    el.getAttribute("aria-disabled") !== "true"
  );
}

export function resolveEditableRoot(
  node: Node | null,
  ownHost?: Element | null
): HTMLElement | null {
  if (!node || isInsideOwnHost(node, ownHost)) return null;
  let el: HTMLElement | null =
    node instanceof HTMLElement ? node : node.parentElement;
  if (!el) return null;

  if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
    return isSimpleEditableElement(el) && !isHiddenByAncestor(el) ? el : null;
  }

  let matched: HTMLElement | null = null;
  let cur: HTMLElement | null = el;
  while (cur) {
    if (isInsideOwnHost(cur, ownHost)) return null;
    if (isSimpleEditableElement(cur)) {
      matched = cur;
    } else if (matched) {
      break;
    }
    cur = cur.parentElement;
  }

  if (!matched || isHiddenByAncestor(matched)) return null;
  return matched;
}

export function resolveEditableRootFromEvent(
  ev: Event,
  ownHost?: Element | null
): HTMLElement | null {
  if (typeof ev.composedPath === "function") {
    for (const target of ev.composedPath()) {
      if (target instanceof Node) {
        const resolved = resolveEditableRoot(target, ownHost);
        if (resolved) return resolved;
      }
    }
  }
  if (ev.target instanceof Node) {
    const resolved = resolveEditableRoot(ev.target, ownHost);
    if (resolved) return resolved;
  }
  return resolveEditableRoot(document.activeElement, ownHost);
}

function collectEditableRoots(
  root: ParentNode,
  ownHost: Element | null | undefined,
  out: HTMLElement[]
): void {
  const candidates = root.querySelectorAll(EDITOR_CANDIDATE_SELECTOR);
  for (const cand of candidates) {
    const resolved = resolveEditableRoot(cand, ownHost);
    if (resolved && isElementVisible(resolved) && !out.includes(resolved)) {
      out.push(resolved);
    }
  }
  if (out.length > 0) return;

  const allEls = root.querySelectorAll("*");
  for (const el of allEls) {
    if (el === ownHost) continue;
    if (el.shadowRoot) {
      collectEditableRoots(el.shadowRoot, ownHost, out);
    }
  }
}

export function findVisibleEditor(
  ownHost?: Element | null,
  preferredEditor?: HTMLElement | null
): HTMLElement | null {
  const active = resolveEditableRoot(document.activeElement, ownHost);
  if (active && isElementVisible(active)) {
    return active;
  }

  if (
    preferredEditor &&
    preferredEditor.isConnected &&
    isElementVisible(preferredEditor) &&
    resolveEditableRoot(preferredEditor, ownHost) === preferredEditor
  ) {
    return preferredEditor;
  }

  const found: HTMLElement[] = [];
  collectEditableRoots(document, ownHost, found);
  return found.length > 0 ? (found[found.length - 1] ?? null) : null;
}

export function readEditorText(el: HTMLElement): string {
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
    return el.value;
  }
  const text = el.innerText ?? el.textContent ?? "";
  return text === "\n" ? "" : text;
}

export function writeEditorText(el: HTMLElement, nextText: string): void {
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
    const proto = Object.getPrototypeOf(el) as object;
    const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
    if (descriptor?.set) {
      descriptor.set.call(el, nextText);
    } else {
      el.value = nextText;
    }
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return;
  }

  el.focus();
  const selection = window.getSelection();
  if (selection) {
    const range = document.createRange();
    range.selectNodeContents(el);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  let inserted = false;
  try {
    inserted = document.execCommand("insertText", false, nextText);
  } catch {
    inserted = false;
  }

  if (!inserted || readEditorText(el).trim() !== nextText.trim()) {
    el.textContent = nextText;
    el.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        inputType: "insertText",
        data: nextText,
      })
    );
  }
}

function getParentAcrossShadow(node: Element): Element | null {
  if (node.parentElement) return node.parentElement;
  const root = node.getRootNode();
  return root instanceof ShadowRoot ? root.host : null;
}

function isUsableSendButton(btn: HTMLElement, ownHost?: Element | null): boolean {
  if (!btn.isConnected || isInsideOwnHost(btn, ownHost)) return false;
  if (
    (btn instanceof HTMLButtonElement || btn instanceof HTMLInputElement) &&
    btn.disabled
  ) {
    return false;
  }
  if (btn.getAttribute("aria-disabled") === "true") return false;
  if (!isElementVisible(btn)) return false;

  const parent = btn.parentElement;
  if (
    parent &&
    parent.getAttribute("aria-disabled") === "true" &&
    parent.querySelectorAll(BUTTON_CANDIDATE_SELECTOR).length === 1
  ) {
    return false;
  }
  return true;
}

function splitCamelTokens(raw: string): string {
  return raw.replace(/([a-z])([A-Z])/g, "$1 $2");
}

function hasNonSendSignal(btn: HTMLElement, allowEditTokens = false): boolean {
  if (btn instanceof HTMLButtonElement && btn.type === "reset") return true;
  if (btn instanceof HTMLInputElement && btn.type === "reset") return true;
  if (
    btn.hasAttribute("aria-haspopup") ||
    btn.hasAttribute("aria-expanded") ||
    btn.hasAttribute("aria-pressed") ||
    btn.hasAttribute("aria-checked")
  ) {
    return true;
  }
  if (btn.querySelector('input[type="file"]') !== null) return true;

  const tokenRe = allowEditTokens ? NON_SEND_CORE_TOKEN_RE : NON_SEND_TOKEN_RE;
  for (const attr of [
    "aria-label",
    "title",
    "data-tooltip",
    "data-testid",
    "id",
    "name",
  ]) {
    const val = btn.getAttribute(attr);
    if (val && tokenRe.test(splitCamelTokens(val))) {
      return true;
    }
  }

  const text = (btn.textContent ?? "").trim();
  if (text.length > 0 && text.length <= 24 && tokenRe.test(text)) {
    return true;
  }
  return false;
}

function containsKeyword(haystack: string, keywords: readonly string[]): boolean {
  const lower = haystack.toLowerCase();
  for (const kw of keywords) {
    if (kw && lower.includes(kw.toLowerCase())) return true;
  }
  return false;
}

function isExplicitSendButton(
  btn: HTMLElement,
  sendKeywords: readonly string[],
  editKeywords: readonly string[],
  inComposerScope: boolean
): boolean {
  if (btn.getAttribute("type") === "submit") return true;

  for (const attr of [
    "aria-label",
    "title",
    "data-tooltip",
    "mattooltip",
    "data-original-title",
  ]) {
    const val = btn.getAttribute(attr);
    if (
      val &&
      (containsKeyword(val, sendKeywords) ||
        (inComposerScope && containsKeyword(val, editKeywords)))
    ) {
      return true;
    }
  }

  for (const attr of ["data-testid", "id", "name", "class"]) {
    const val = btn.getAttribute(attr);
    if (val && SEND_TECH_TOKEN_RE.test(val)) return true;
  }

  const text = (btn.textContent ?? "").trim();
  if (text.length > 0 && text.length <= 32) {
    const lower = text.toLowerCase();
    if (sendKeywords.some((kw) => kw.toLowerCase() === lower)) return true;
    if (
      inComposerScope &&
      (containsKeyword(text, sendKeywords) ||
        containsKeyword(text, editKeywords) ||
        lower === "run" ||
        lower === "ask")
    ) {
      return true;
    }
  }

  const icon = btn.querySelector("mat-icon, [data-mat-icon-name], [fonticon]");
  if (icon) {
    const iconName =
      icon.getAttribute("data-mat-icon-name") ??
      icon.getAttribute("fonticon") ??
      icon.textContent ??
      "";
    if (SEND_ICON_NAME_RE.test(iconName.trim())) return true;
  }

  return inComposerScope && btn instanceof HTMLButtonElement && btn.closest("form") !== null && btn.type === "submit";
}

function pickRightmostButton(buttons: readonly HTMLElement[]): HTMLElement | null {
  let best: HTMLElement | null = null;
  let bestRight = -Infinity;
  let bestBottom = -Infinity;

  for (const btn of buttons) {
    const rect = btn.getBoundingClientRect();
    if (rect.right > bestRight || (rect.right === bestRight && rect.bottom > bestBottom)) {
      best = btn;
      bestRight = rect.right;
      bestBottom = rect.bottom;
    }
  }
  return best;
}

function collectEditorScopes(
  editor: HTMLElement
): Array<{ root: Element; inComposer: boolean }> {
  const scopes: Array<{ root: Element; inComposer: boolean }> = [];
  const form = editor.closest("form");
  if (form) scopes.push({ root: form, inComposer: true });

  const editorHeight = editor.getBoundingClientRect().height;
  const maxComposerHeight = Math.max(480, editorHeight + 260);
  let cur: Element | null = getParentAcrossShadow(editor);
  for (let depth = 0; cur && depth < 10; depth += 1) {
    const rect = cur.getBoundingClientRect();
    const inComposer = rect.height > 0 && rect.height <= maxComposerHeight;
    if (!scopes.some((s) => s.root === cur)) {
      scopes.push({ root: cur, inComposer });
    }
    cur = getParentAcrossShadow(cur);
  }
  return scopes;
}

export function findSendButtonForEditor(
  editor: HTMLElement,
  sendKeywords: readonly string[],
  editKeywords: readonly string[],
  ownHost?: Element | null
): HTMLElement | null {
  const scopes = collectEditorScopes(editor);

  for (const scope of scopes) {
    const explicit = Array.from(
      scope.root.querySelectorAll<HTMLElement>(BUTTON_CANDIDATE_SELECTOR)
    ).filter(
      (btn) =>
        isUsableSendButton(btn, ownHost) &&
        isExplicitSendButton(btn, sendKeywords, editKeywords, scope.inComposer) &&
        !hasNonSendSignal(btn, true)
    );
    if (explicit.length > 0) {
      return pickRightmostButton(explicit);
    }
  }

  for (const scope of scopes) {
    if (!scope.inComposer) continue;
    const candidates = Array.from(
      scope.root.querySelectorAll<HTMLElement>(BUTTON_CANDIDATE_SELECTOR)
    ).filter((btn) => isUsableSendButton(btn, ownHost) && !hasNonSendSignal(btn));

    if (candidates.length >= 1 && candidates.length <= 16) {
      const iconOnly = candidates.filter(
        (btn) => btn.querySelector("svg, i, mat-icon, [class*='icon' i]") !== null
      );
      if (iconOnly.length > 0) {
        return pickRightmostButton(iconOnly);
      }
    }
  }

  return null;
}

function isNodeInsideScope(root: Element, target: Element): boolean {
  if (root.contains(target)) return true;
  let cur: Element | null = target;
  for (let depth = 0; cur && depth < 16; depth += 1) {
    if (cur === root) return true;
    cur = getParentAcrossShadow(cur);
  }
  return false;
}

export function resolveClickedButton(
  ev: Event,
  ownHost?: Element | null
): HTMLElement | null {
  const path =
    typeof ev.composedPath === "function" ? ev.composedPath() : [ev.target];
  for (const node of path) {
    const el =
      node instanceof Element
        ? node
        : node instanceof Text
          ? node.parentElement
          : null;
    if (!el) continue;
    const btn = el.closest<HTMLElement>(BUTTON_CANDIDATE_SELECTOR);
    if (btn && isUsableSendButton(btn, ownHost)) {
      return btn;
    }
  }
  return null;
}

export function findEditorForButton(
  btn: HTMLElement,
  ownHost?: Element | null
): HTMLElement | null {
  const containers: Element[] = [];
  const form = btn.closest("form");
  if (form) containers.push(form);

  let cur: Element | null = getParentAcrossShadow(btn);
  for (let depth = 0; cur && depth < 10; depth += 1) {
    if (!containers.includes(cur)) {
      containers.push(cur);
    }
    cur = getParentAcrossShadow(cur);
  }

  for (const container of containers) {
    const editors: HTMLElement[] = [];
    collectEditableRoots(container, ownHost, editors);
    if (editors.length > 0) {
      const nonEmpty = editors.find((ed) => readEditorText(ed).trim().length > 0);
      return nonEmpty ?? editors[0] ?? null;
    }
  }

  return null;
}

export function isSendButtonClick(
  target: EventTarget | null,
  editor: HTMLElement,
  sendKeywords: readonly string[],
  editKeywords: readonly string[],
  ownHost?: Element | null
): boolean {
  const el =
    target instanceof Element
      ? target
      : target instanceof Text
        ? target.parentElement
        : null;
  if (!el) return false;
  const btn = el.closest<HTMLElement>(BUTTON_CANDIDATE_SELECTOR);
  if (!btn || !isUsableSendButton(btn, ownHost)) {
    return false;
  }

  const scopes = collectEditorScopes(editor);
  const matchedScope = scopes.find((s) => isNodeInsideScope(s.root, btn));
  if (!matchedScope) {
    return false;
  }

  if (
    isExplicitSendButton(btn, sendKeywords, editKeywords, matchedScope.inComposer) &&
    !hasNonSendSignal(btn, true)
  ) {
    return true;
  }

  if (hasNonSendSignal(btn)) {
    return false;
  }

  const resolved = findSendButtonForEditor(editor, sendKeywords, editKeywords, ownHost);
  return resolved === btn;
}

export interface SendKeyModifiers {
  ctrlKey?: boolean;
  metaKey?: boolean;
}

export function triggerSend(
  editor: HTMLElement,
  sendBtn: HTMLElement | null,
  keyModifiers?: SendKeyModifiers
): void {
  programmaticSendEditors.add(editor);
  try {
    if (sendBtn && sendBtn.isConnected) {
      sendBtn.click();
      return;
    }

    editor.focus();
    const enterInit: KeyboardEventInit = {
      key: "Enter",
      code: "Enter",
      keyCode: 13,
      which: 13,
      ctrlKey: Boolean(keyModifiers?.ctrlKey),
      metaKey: Boolean(keyModifiers?.metaKey),
      bubbles: true,
      cancelable: true,
    };
    editor.dispatchEvent(new KeyboardEvent("keydown", enterInit));
    editor.dispatchEvent(new KeyboardEvent("keyup", enterInit));
  } finally {
    window.setTimeout(() => {
      programmaticSendEditors.delete(editor);
    }, 100);
  }
}
