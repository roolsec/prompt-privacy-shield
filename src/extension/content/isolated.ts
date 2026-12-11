import {
  detectPrivacyMatches,
  findMaskTokenSpans,
  replaceExactValue,
  summarizeCategories,
  unmaskText,
  type DetectionCandidate,
  type PrivacyCategory,
} from "../../core/index.js";
import { getCategoryLabel, getMessages, resolveLocale } from "../../i18n/index.js";
import {
  SETTINGS_STORAGE_KEY,
  type ContentConfig,
  type RedactTextResponse,
  type UnmaskTextResponse,
  type UnmaskTokensResponse,
} from "../background/protocol.js";
import { VAULT_STORAGE_KEY } from "../background/vault.js";
import {
  AI_INSTRUCTION_TEXT,
  copyToClipboard,
  sendRuntimeMessage,
} from "../ui/shared-ui.js";
import {
  findEditorForButton,
  findSendButtonForEditor,
  findVisibleEditor,
  isSendButtonClick,
  programmaticSendEditors,
  readEditorText,
  resolveClickedButton,
  resolveEditableRootFromEvent,
  triggerSend,
  type SendKeyModifiers,
  writeEditorText,
} from "./isolated/editors.js";
import {
  FloatingBar,
  type MaskedChipItem,
  type UnmaskedChipItem,
} from "./isolated/floating-bar.js";

const GUARD_INSTALLED_KEY = Symbol.for("pps.isolatedInstalled");
const HIGHLIGHT_STYLE_ID = "pps-highlight-style";

interface HighlightRegistryLike {
  set(name: string, highlight: unknown): void;
  delete(name: string): void;
}

interface EditorSelectionState {
  editor: HTMLElement;
  text: string;
  start: number;
  end: number;
}

let config: ContentConfig | null = null;
let configLoadPromise: Promise<void> | null = null;
let floatingBar: FloatingBar | null = null;
let pauseEndsAt = 0;
let pauseTickTimer: number | null = null;
let scanTimer: number | null = null;
let postSendRouteTimers: number[] = [];
let currentSelection: EditorSelectionState | null = null;
let pinnedSelection: EditorSelectionState | null = null;
let pinnedSelectionCategory: PrivacyCategory | null = null;
let chatRevealOverride: boolean | null = null;
let lastFocusedEditor: HTMLElement | null = null;
const revealedChatNodes = new Map<Text, string>();
let checkedChatNodes = new WeakMap<Text, string>();
const knownVaultTokens = new Map<string, string>();
const checkedVaultTokens = new Set<string>();
const missingChatTokens = new Set<string>();
const sessionSkippedValues = new Set<string>();
const activeSends = new WeakSet<HTMLElement>();
let lastHref =
  typeof window !== "undefined" ? (window.location.href.split("#")[0] ?? "") : "";

function verifyTokensInVault(candidateTokens: readonly string[]): void {
  if (isOpaqueOriginFrame() && (!config?.directDomUnmask || !config?.unmaskInSandboxes)) {
    return;
  }
  const unchecked = candidateTokens.filter((t) => !checkedVaultTokens.has(t));
  if (unchecked.length === 0) return;
  for (const t of unchecked) checkedVaultTokens.add(t);
  void sendRuntimeMessage<UnmaskTokensResponse>({
    type: "CONTENT_UNMASK_TOKENS",
    tokens: unchecked,
    pageUrl: window.location.href,
  })
    .then((res) => {
      let changed = false;
      for (const tok of unchecked) {
        if (Object.hasOwn(res.values, tok) && typeof res.values[tok] === "string") {
          const orig = res.values[tok];
          if (knownVaultTokens.get(tok) !== orig) {
            knownVaultTokens.set(tok, orig);
            changed = true;
          }
        }
      }
      if (changed) renderHud();
    })
    .catch(() => {
      for (const t of unchecked) checkedVaultTokens.delete(t);
    });
}

function formatChipPreview(rawValue: string, category: PrivacyCategory): string {
  const clean = rawValue.replace(/\s+/g, " ").trim();
  if (!clean) return "••••";
  if (category === "PASS") return "••••••";
  if (category === "PRIVKEY") return "PEM ••••";
  if (category === "KEY" || category === "CARD") {
    return clean.length <= 8 ? "••••••" : `${clean.slice(0, 4)}…${clean.slice(-3)}`;
  }
  return clean.length > 20 ? `${clean.slice(0, 19)}…` : clean;
}

function isOpaqueOriginFrame(): boolean {
  return typeof window !== "undefined" && window.origin === "null";
}

function isChatShowingOriginals(): boolean {
  if (!config || !config.enabled) return false;
  if (isOpaqueOriginFrame() && (!config.directDomUnmask || !config.unmaskInSandboxes)) {
    return false;
  }
  if (chatRevealOverride !== null) return chatRevealOverride;
  return config.directDomUnmask;
}

function isShieldActive(): boolean {
  if (!config || !config.enabled) return false;
  return !(pauseEndsAt > 0 && Date.now() < pauseEndsAt);
}

function getPauseRemainingSec(): number {
  if (pauseEndsAt <= 0) return 0;
  const rem = Math.ceil((pauseEndsAt - Date.now()) / 1000);
  if (rem <= 0) {
    pauseEndsAt = 0;
    return 0;
  }
  return rem;
}

function formatCategorySummary(summary: Record<string, number | undefined>): string {
  const locale = config?.locale ?? "en";
  const parts: string[] = [];
  for (const [cat, count] of Object.entries(summary)) {
    if (typeof count === "number" && count > 0) {
      const label = getCategoryLabel(locale, cat) ?? cat;
      parts.push(`${label} (${count})`);
    }
  }
  return parts.join(" · ");
}

function ensureHighlightStyles(): void {
  if (document.getElementById(HIGHLIGHT_STYLE_ID)) return;
  const parent = document.head ?? document.documentElement;
  if (!parent) return;
  const style = document.createElement("style");
  style.id = HIGHLIGHT_STYLE_ID;
  style.textContent = [
    "::highlight(pps-input-sensitive) { background-color: rgba(220, 38, 38, 0.16); text-decoration: underline wavy rgba(220, 38, 38, 0.9); }",
    "::highlight(pps-input-masked) { background-color: rgba(37, 99, 235, 0.18); text-decoration: underline solid rgba(37, 99, 235, 0.85); }",
  ].join("\n");
  parent.append(style);
}

function getHighlightApi(): {
  highlights: HighlightRegistryLike;
  HighlightCtor: new (...ranges: Range[]) => unknown;
} | null {
  const g = globalThis as unknown as {
    Highlight?: new (...ranges: Range[]) => unknown;
    CSS?: { highlights?: HighlightRegistryLike };
  };
  if (!g.CSS?.highlights || typeof g.Highlight !== "function") return null;
  return { highlights: g.CSS.highlights, HighlightCtor: g.Highlight };
}

function updateEditorHighlights(
  editor: HTMLElement | null,
  matches: readonly DetectionCandidate[],
  maskedSpans: ReadonlyArray<{ start: number; end: number }>,
  draft?: string
): void {
  const api = getHighlightApi();
  if (!api) return;
  api.highlights.delete("pps-input-sensitive");
  api.highlights.delete("pps-input-masked");
  if (!editor || editor instanceof HTMLTextAreaElement || editor instanceof HTMLInputElement) {
    return;
  }
  if (matches.length === 0 && maskedSpans.length === 0) return;

  ensureHighlightStyles();
  const rendered = draft ?? readEditorText(editor);
  const textNodes: Array<{ node: Text; start: number; end: number; nodeOffset: number }> = [];
  const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
  let draftPos = 0;
  let current = walker.nextNode();
  while (current) {
    if (current instanceof Text) {
      const data = current.data;
      if (data.length > 0) {
        const idx = rendered.indexOf(data, draftPos);
        if (idx >= 0) {
          textNodes.push({
            node: current,
            start: idx,
            end: idx + data.length,
            nodeOffset: 0,
          });
          draftPos = idx + data.length;
        } else {
          const trimmed = data.trim();
          if (trimmed.length > 0) {
            const trimmedIdx = rendered.indexOf(trimmed, draftPos);
            if (trimmedIdx >= 0) {
              textNodes.push({
                node: current,
                start: trimmedIdx,
                end: trimmedIdx + trimmed.length,
                nodeOffset: data.indexOf(trimmed),
              });
              draftPos = trimmedIdx + trimmed.length;
            }
          }
        }
      }
    }
    current = walker.nextNode();
  }

  const buildRanges = (spans: ReadonlyArray<{ start: number; end: number }>): Range[] => {
    const out: Range[] = [];
    for (const span of spans) {
      if (out.length >= 120) break;
      const startEntry = textNodes.find((n) => n.end > span.start && n.start <= span.start);
      const endEntry = textNodes.find((n) => n.end >= span.end && n.start < span.end);
      if (!startEntry || !endEntry) continue;
      try {
        const range = document.createRange();
        range.setStart(
          startEntry.node,
          startEntry.nodeOffset + Math.max(0, span.start - startEntry.start)
        );
        range.setEnd(
          endEntry.node,
          endEntry.nodeOffset + Math.max(0, span.end - endEntry.start)
        );
        out.push(range);
      } catch {
        // Ignore stale DOM range offsets during rapid typing.
      }
    }
    return out;
  };

  try {
    const sensRanges = buildRanges(matches);
    if (sensRanges.length > 0) {
      api.highlights.set("pps-input-sensitive", new api.HighlightCtor(...sensRanges));
    }
    const maskRanges = buildRanges(maskedSpans);
    if (maskRanges.length > 0) {
      api.highlights.set("pps-input-masked", new api.HighlightCtor(...maskRanges));
    }
  } catch {
    // Ignore unsupported range states.
  }
}

function getDomPrefixTextLength(root: HTMLElement, container: Node, offset: number): number {
  let total = 0;
  const targetChild =
    container instanceof Text ? null : (container.childNodes[offset] ?? null);
  const trackContainerEnd = !(container instanceof Text) && targetChild === null && container !== root;
  let seenContainer = false;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let cur = walker.nextNode();
  while (cur) {
    if (cur === container) {
      return total + Math.min(offset, (cur as Text).data.length);
    }
    if (targetChild && (cur === targetChild || targetChild.contains(cur))) {
      return total;
    }
    if (trackContainerEnd) {
      if (container.contains(cur)) {
        seenContainer = true;
      } else if (seenContainer) {
        return total;
      }
    }
    total += (cur as Text).data.length;
    cur = walker.nextNode();
  }
  return total;
}

function readEditorSelection(editor: HTMLElement | null): EditorSelectionState | null {
  if (!editor) return null;
  if (editor instanceof HTMLTextAreaElement || editor instanceof HTMLInputElement) {
    const start = editor.selectionStart ?? 0;
    const end = editor.selectionEnd ?? 0;
    if (end <= start) return null;
    const text = editor.value.slice(start, end);
    return text.trim().length >= 2 ? { editor, text, start, end } : null;
  }

  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
  const range = sel.getRangeAt(0);
  if (!editor.contains(range.commonAncestorContainer)) return null;
  const text = sel.toString();
  if (text.trim().length < 2) return null;
  const full = readEditorText(editor);
  const prefixLen = getDomPrefixTextLength(editor, range.startContainer, range.startOffset);
  let idx = -1;
  if (full.slice(prefixLen, prefixLen + text.length) === text) {
    idx = prefixLen;
  } else {
    idx = full.indexOf(text, prefixLen);
    if (idx < 0) idx = full.indexOf(text);
  }
  if (idx < 0) return null;
  return { editor, text, start: idx, end: idx + text.length };
}

function resolveSelectionActionValue(sel: EditorSelectionState): string {
  const selTrimmed = sel.text.trim();
  if (!selTrimmed) return "";
  if (knownVaultTokens.has(selTrimmed)) return selTrimmed;
  const full = readEditorText(sel.editor);
  const rawMatches =
    config && isShieldActive() && full.trim().length > 0 ? detectDraftMatches(full, false) : [];
  const matchedItem = rawMatches.find(
    (m) =>
      (sel.start >= m.start && sel.end <= m.end) ||
      m.value.trim().toLowerCase() === selTrimmed.toLowerCase()
  );
  return (matchedItem ? matchedItem.value : sel.text).trim();
}

function detectDraftMatches(
  text: string,
  includeSessionSkips = false
): DetectionCandidate[] {
  if (!config) return [];
  const excludedValues =
    includeSessionSkips && sessionSkippedValues.size > 0
      ? [...config.excludedValues, ...sessionSkippedValues]
      : config.excludedValues;
  return detectPrivacyMatches(text, {
    ignoreLocalhostIps: config.ignoreLocalhostIps,
    disabledCategories: config.disabledCategories,
    customTerms: config.customTerms,
    excludedValues,
  });
}

function renderHud(): void {
  if (!config) return;
  if (!config.enabled) {
    pauseEndsAt = 0;
    stopPauseCountdown();
    pinnedSelection = null;
    pinnedSelectionCategory = null;
    currentSelection = null;
    updateEditorHighlights(null, [], []);
    document.getElementById(HIGHLIGHT_STYLE_ID)?.remove();
    floatingBar?.destroy();
    floatingBar = null;
    return;
  }
  const bar = ensureFloatingBar();
  const msg = getMessages(config.locale);
  const editor = getTargetEditor();
  const active = isShieldActive();
  const draft = editor ? readEditorText(editor) : "";

  let matches: DetectionCandidate[] = [];
  let rawMatches: DetectionCandidate[] = [];
  if (active && draft.trim().length > 0) {
    try {
      matches = detectDraftMatches(draft, true);
      rawMatches =
        sessionSkippedValues.size > 0 ? detectDraftMatches(draft, false) : matches;
    } catch {
      matches = [];
      rawMatches = [];
    }
  }

  const allTokenSpans = draft ? findMaskTokenSpans(draft) : [];
  if (allTokenSpans.length > 0) {
    verifyTokensInVault(allTokenSpans.map((s) => s.token));
  }
  const maskedSpans = allTokenSpans.filter((s) => knownVaultTokens.has(s.token));
  updateEditorHighlights(editor, matches, maskedSpans, draft);

  const uniqueChips: UnmaskedChipItem[] = [];
  const seenVals = new Set<string>();
  for (const m of matches) {
    const key = m.value.trim().toLowerCase();
    if (!key || seenVals.has(key)) continue;
    seenVals.add(key);
    uniqueChips.push({
      value: m.value,
      category: m.category,
      preview: formatChipPreview(m.value, m.category),
    });
    if (uniqueChips.length >= 200) break;
  }

  const uniqueMaskedChips: MaskedChipItem[] = [];
  const seenTokens = new Set<string>();
  for (const span of maskedSpans) {
    if (!seenTokens.has(span.token)) {
      seenTokens.add(span.token);
      const orig = knownVaultTokens.get(span.token);
      const preview = orig
        ? formatChipPreview(orig, span.category)
        : `${getCategoryLabel(config.locale, span.category) ?? span.category} · ${span.id.slice(-4)}`;
      uniqueMaskedChips.push({
        token: span.token,
        category: span.category,
        preview,
      });
    }
  }

  const liveSelection = readEditorSelection(editor);
  if (liveSelection) {
    currentSelection = liveSelection;
    pinnedSelection = null;
  } else {
    let caretSelection: EditorSelectionState | null = null;
    if (
      editor &&
      (editor instanceof HTMLTextAreaElement || editor instanceof HTMLInputElement)
    ) {
      const pos = editor.selectionStart ?? -1;
      if (pos >= 0 && pos === (editor.selectionEnd ?? -1)) {
        const hitToken = maskedSpans.find((s) => pos >= s.start && pos <= s.end);
        if (hitToken) {
          caretSelection = {
            editor,
            text: hitToken.token,
            start: hitToken.start,
            end: hitToken.end,
          };
        } else {
          const hitMatch = rawMatches.find((m) => pos >= m.start && pos <= m.end);
          if (hitMatch) {
            caretSelection = {
              editor,
              text: hitMatch.value,
              start: hitMatch.start,
              end: hitMatch.end,
            };
          }
        }
      }
    }

    if (caretSelection) {
      currentSelection = caretSelection;
      pinnedSelection = null;
    } else if (
      pinnedSelection &&
      editor === pinnedSelection.editor &&
      draft.slice(pinnedSelection.start, pinnedSelection.end) === pinnedSelection.text
    ) {
      currentSelection = pinnedSelection;
    } else {
      currentSelection = null;
      pinnedSelection = null;
    }
  }

  const selectionPreview = currentSelection
    ? currentSelection.text.length > 26
      ? `${currentSelection.text.slice(0, 25)}…`
      : currentSelection.text
    : null;
  const selTrimmed = currentSelection?.text.trim() ?? "";
  let selectionKind: "masked" | "sensitive" | "skipped" | "plain" | null = null;
  let selectionValue: string | null = null;
  let selectionCategory: PrivacyCategory | null = null;

  if (currentSelection) {
    if (selTrimmed && knownVaultTokens.has(selTrimmed)) {
      selectionKind = "masked";
      selectionValue = selTrimmed;
    } else {
      const selStart = currentSelection.start;
      const selEnd = currentSelection.end;
      const matchedItem = rawMatches.find(
        (m) =>
          (selStart >= m.start && selEnd <= m.end) ||
          m.value.trim().toLowerCase() === selTrimmed.toLowerCase()
      );
      if (matchedItem) {
        selectionValue = matchedItem.value;
        selectionCategory = matchedItem.category;
        selectionKind = sessionSkippedValues.has(matchedItem.value.trim())
          ? "skipped"
          : "sensitive";
      } else if (pinnedSelection && pinnedSelectionCategory) {
        selectionValue = currentSelection.text;
        selectionCategory = pinnedSelectionCategory;
        selectionKind = sessionSkippedValues.has(selTrimmed) ? "skipped" : "sensitive";
      } else {
        selectionKind = "plain";
        selectionValue = currentSelection.text;
      }
    }
  }

  bar.render({
    hasEditor: editor !== null,
    active,
    enabled: config.enabled,
    sendAction: config.sendAction,
    scopeMode: config.scopeMode,
    theme: config.theme,
    locale: config.locale,
    pauseSeconds: config.pauseSeconds,
    pauseRemainingSec: getPauseRemainingSec(),
    vaultCount: config.vaultCount ?? 0,
    unmaskedCount: matches.length,
    maskedCount: maskedSpans.length,
    unmaskedChips: uniqueChips,
    maskedChips: uniqueMaskedChips,
    selectionPreview,
    selectionKind,
    selectionValue,
    selectionCategory,
    chatShowingOriginals: isChatShowingOriginals(),
    customTerms: config.customTerms,
    excludedValues: config.excludedValues,
    messages: msg,
  });
}

function restoreRevealedChatNodes(): void {
  for (const [node, originalMaskedText] of revealedChatNodes.entries()) {
    if (node.isConnected) {
      node.data = originalMaskedText;
    }
  }
  revealedChatNodes.clear();
  checkedChatNodes = new WeakMap<Text, string>();
}

async function processChatMessages(): Promise<void> {
  if (configLoadPromise) {
    await configLoadPromise;
  }
  const show = isChatShowingOriginals();

  if (!show) {
    restoreRevealedChatNodes();
    return;
  }

  if (
    !config ||
    !config.enabled ||
    !config.directDomUnmask ||
    (isOpaqueOriginFrame() && !config.unmaskInSandboxes) ||
    !document.body
  ) {
    return;
  }
  for (const node of revealedChatNodes.keys()) {
    if (!node.isConnected) {
      revealedChatNodes.delete(node);
    }
  }
  const host = floatingBar?.host;
  const candidates: Array<{ node: Text; text: string }> = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let cur = walker.nextNode();
  while (cur) {
    if (
      cur instanceof Text &&
      !revealedChatNodes.has(cur) &&
      checkedChatNodes.get(cur) !== cur.data
    ) {
      const parent = cur.parentElement;
      if (
        parent &&
        !parent.isContentEditable &&
        (!host || (!host.contains(parent) && parent !== host)) &&
        !parent.closest(
          'script, style, noscript, textarea, input, [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"], [role="textbox"]'
        ) &&
        cur.data.includes("MASK-") &&
        findMaskTokenSpans(cur.data).length > 0
      ) {
        candidates.push({ node: cur, text: cur.data });
        if (candidates.length >= 200) break;
      }
    }
    cur = walker.nextNode();
  }

  if (candidates.length === 0) return;

  const uniqueTokens = new Set<string>();
  for (const item of candidates) {
    for (const span of findMaskTokenSpans(item.text)) {
      uniqueTokens.add(span.token);
    }
  }
  if (uniqueTokens.size === 0) return;

  try {
    const tokenMap = new Map<string, string>();
    const tokensToFetch: string[] = [];
    for (const tok of uniqueTokens) {
      const cached = knownVaultTokens.get(tok);
      if (cached && cached !== tok) {
        tokenMap.set(tok, cached);
      } else if (!missingChatTokens.has(tok)) {
        tokensToFetch.push(tok);
      }
    }

    if (tokensToFetch.length > 0) {
      const res = await sendRuntimeMessage<UnmaskTokensResponse>({
        type: "CONTENT_UNMASK_TOKENS",
        tokens: tokensToFetch,
        pageUrl: window.location.href,
      });
      for (const tok of tokensToFetch) {
        if (Object.hasOwn(res.values, tok)) {
          const val = res.values[tok];
          if (val && val !== tok) {
            tokenMap.set(tok, val);
            knownVaultTokens.set(tok, val);
            continue;
          }
        }
        missingChatTokens.add(tok);
      }
    }
    for (const item of candidates) {
      if (!item.node.isConnected) continue;
      const currentText = item.node.data;
      const next = tokenMap.size > 0 ? unmaskText(currentText, tokenMap) : currentText;
      if (next !== currentText) {
        revealedChatNodes.set(item.node, currentText);
        checkedChatNodes.delete(item.node);
        item.node.data = next;
      } else {
        checkedChatNodes.set(item.node, currentText);
      }
    }
  } catch {
    // Ignore transient background errors during chat reveal.
  }
}

function getTargetEditor(): HTMLElement | null {
  return findVisibleEditor(floatingBar?.host, lastFocusedEditor);
}

function clearPostSendRouteChecks(): void {
  for (const id of postSendRouteTimers) {
    window.clearTimeout(id);
  }
  postSendRouteTimers = [];
}

function schedulePostSendRouteChecks(): void {
  clearPostSendRouteChecks();
  for (const delay of [300, 1000, 2500, 5000]) {
    const id = window.setTimeout(() => {
      if (syncSpaRouteChange()) {
        clearPostSendRouteChecks();
      }
    }, delay);
    postSendRouteTimers.push(id);
  }
}

function syncSpaRouteChange(): boolean {
  const currentHref = window.location.href.split("#")[0] ?? "";
  if (currentHref === lastHref) return false;
  lastHref = currentHref;
  clearPostSendRouteChecks();
  sessionSkippedValues.clear();
  chatRevealOverride = null;
  lastFocusedEditor = null;
  restoreRevealedChatNodes();
  void refreshConfig(true);
  return true;
}

function scheduleHudRefresh(delayMs = 120): void {
  if (!config?.enabled) {
    if (scanTimer !== null) {
      window.clearTimeout(scanTimer);
      scanTimer = null;
    }
    return;
  }
  if (syncSpaRouteChange()) return;
  if (scanTimer !== null) {
    window.clearTimeout(scanTimer);
  }
  scanTimer = window.setTimeout(() => {
    scanTimer = null;
    renderHud();
    void processChatMessages();
  }, delayMs);
}

async function refreshConfig(clearVaultTokenCache = true): Promise<void> {
  let run: Promise<void>;
  const execute = async (): Promise<void> => {
    try {
      if (clearVaultTokenCache) {
        knownVaultTokens.clear();
        checkedVaultTokens.clear();
        missingChatTokens.clear();
        checkedChatNodes = new WeakMap<Text, string>();
      }
      config = await sendRuntimeMessage<ContentConfig>({
        type: "GET_CONTENT_CONFIG",
        pageUrl: window.location.href,
      });
      renderHud();
      void processChatMessages();
    } catch {
      // Ignore transient service worker wake-up errors.
    } finally {
      if (configLoadPromise === run) {
        configLoadPromise = null;
      }
    }
  };
  run = execute();
  configLoadPromise = run;
  return run;
}

function ensureConfigLoaded(): Promise<void> {
  if (config !== null) return Promise.resolve();
  return configLoadPromise ?? refreshConfig();
}

function stopPauseCountdown(): void {
  if (pauseTickTimer !== null) {
    window.clearInterval(pauseTickTimer);
    pauseTickTimer = null;
  }
}

function startPauseCountdown(): void {
  stopPauseCountdown();
  pauseTickTimer = window.setInterval(() => {
    const rem = getPauseRemainingSec();
    if (rem <= 0) {
      stopPauseCountdown();
    }
    renderHud();
  }, 1000);
}

async function toggleShieldPause(): Promise<void> {
  if (!config) return;
  if (pauseEndsAt > 0 && Date.now() < pauseEndsAt) {
    pauseEndsAt = 0;
    stopPauseCountdown();
    renderHud();
    return;
  }

  if (config.enabled && config.pauseSeconds > 0) {
    pauseEndsAt = Date.now() + config.pauseSeconds * 1000;
    startPauseCountdown();
    renderHud();
    return;
  }

  config = await sendRuntimeMessage<ContentConfig>({
    type: "CONTENT_SET_ENABLED",
    enabled: !config.enabled,
  });
  renderHud();
}

async function maskEditorDraft(editor: HTMLElement): Promise<RedactTextResponse | null> {
  const text = readEditorText(editor);
  if (!text.trim()) {
    floatingBar?.showNotice(getMessages(config?.locale).notices.inputEmpty);
    return null;
  }

  const res = await sendRuntimeMessage<RedactTextResponse>({
    type: "REDACT_TEXT",
    text,
    pageUrl: window.location.href,
    ...(sessionSkippedValues.size > 0
      ? { skipValues: Array.from(sessionSkippedValues) }
      : {}),
  });

  const msg = getMessages(config?.locale);
  if (res.matchCount === 0) {
    floatingBar?.showNotice(msg.notices.noSensitiveData);
    return res;
  }

  writeEditorText(editor, res.maskedText);
  for (const span of findMaskTokenSpans(res.maskedText)) {
    if (!knownVaultTokens.has(span.token)) {
      knownVaultTokens.set(span.token, "");
    }
  }
  await refreshConfig(false);
  const summaryText = formatCategorySummary(res.summary);
  floatingBar?.showNotice(
    `${msg.notices.maskedBatch} (${res.matchCount}): ${summaryText || String(res.matchCount)}`,
    "ok"
  );
  return res;
}

async function maskSelection(category: PrivacyCategory, addToDictionary = false): Promise<void> {
  const sel = currentSelection;
  if (!sel) return;
  if (addToDictionary && sel.text.trim().length < 2) {
    floatingBar?.showNotice(getMessages(config?.locale).notices.termMinLength, "warn");
    return;
  }
  sessionSkippedValues.delete(sel.text.trim());
  const res = await sendRuntimeMessage<RedactTextResponse>({
    type: "REDACT_SELECTION",
    text: sel.text,
    category,
    addToDictionary,
    pageUrl: window.location.href,
  });

  knownVaultTokens.set(res.maskedText, sel.text);
  checkedVaultTokens.add(res.maskedText);
  const full = readEditorText(sel.editor);
  const nextText = `${full.slice(0, sel.start)}${res.maskedText}${full.slice(sel.end)}`;
  writeEditorText(sel.editor, nextText);
  const newEnd = sel.start + res.maskedText.length;
  if (sel.editor instanceof HTMLTextAreaElement || sel.editor instanceof HTMLInputElement) {
    try {
      sel.editor.setSelectionRange(newEnd, newEnd);
    } catch {
      // Ignore if input loses focus.
    }
  }
  pinnedSelection = {
    editor: sel.editor,
    text: res.maskedText,
    start: sel.start,
    end: newEnd,
  };
  pinnedSelectionCategory = category;
  currentSelection = pinnedSelection;
  await refreshConfig(false);
  renderHud();
  const msg = getMessages(config?.locale);
  floatingBar?.showNotice(
    `${addToDictionary ? msg.notices.hiddenAsAddedToDict : msg.notices.hiddenAs}: ${res.maskedText}`,
    "ok"
  );
}

async function unmaskEditorDraft(editor: HTMLElement): Promise<void> {
  const msg = getMessages(config?.locale);
  const text = readEditorText(editor);
  if (!text.trim()) {
    floatingBar?.showNotice(msg.notices.inputEmpty);
    return;
  }

  const res = await sendRuntimeMessage<UnmaskTextResponse>({
    type: "CONTENT_UNMASK_TEXT",
    text,
    pageUrl: window.location.href,
  });
  if (res.unmaskedText === text) {
    return;
  }
  writeEditorText(editor, res.unmaskedText);
  renderHud();
  const restoredCount = Math.max(
    1,
    findMaskTokenSpans(text).length - findMaskTokenSpans(res.unmaskedText).length
  );
  floatingBar?.showNotice(`${msg.notices.restoredCount}: ${restoredCount}`, "ok");
}

function toggleChatRevealFromHud(): void {
  if (isOpaqueOriginFrame() && (!config?.directDomUnmask || !config?.unmaskInSandboxes)) {
    return;
  }
  const next = !isChatShowingOriginals();
  chatRevealOverride = next;
  void processChatMessages().then(() => {
    renderHud();
    const msg = getMessages(config?.locale);
    floatingBar?.showNotice(
      next ? msg.notices.chatSecretsShown : msg.notices.chatSecretsHidden,
      "ok"
    );
  });
}

async function handleGuardedSend(
  editor: HTMLElement,
  sendBtn: HTMLElement | null,
  keyModifiers?: SendKeyModifiers
): Promise<void> {
  if (activeSends.has(editor)) return;
  activeSends.add(editor);
  let deferredUnlock = false;
  try {
    if (!config) {
      await ensureConfigLoaded();
    }
    if (!config) {
      if (typeof chrome !== "undefined" && chrome.runtime?.id) {
        showUnavailableSendNotice();
        return;
      }
      triggerSend(editor, sendBtn, keyModifiers);
      return;
    }
    if (!isShieldActive() || config.sendAction === "allow") {
      triggerSend(editor, sendBtn, keyModifiers);
      return;
    }

    const text = readEditorText(editor);
    if (!text.trim()) {
      triggerSend(editor, sendBtn, keyModifiers);
      return;
    }

    if (config.sendAction === "auto") {
      const res = await maskEditorDraft(editor);
      if (res && res.matchCount > 0) {
        deferredUnlock = true;
        window.setTimeout(() => {
          try {
            triggerSend(editor, sendBtn, keyModifiers);
            schedulePostSendRouteChecks();
          } finally {
            activeSends.delete(editor);
          }
        }, 30);
      } else {
        triggerSend(editor, sendBtn, keyModifiers);
        schedulePostSendRouteChecks();
      }
      return;
    }

    const msg = getMessages(config.locale);
    const matches = detectDraftMatches(text, true);
    if (matches.length === 0) {
      triggerSend(editor, sendBtn, keyModifiers);
      return;
    }

    const summary = formatCategorySummary(summarizeCategories(matches));
    if (config.sendAction === "block") {
      floatingBar?.showNotice(
        `${msg.notices.sendBlocked}: ${summary}`,
        "warn",
        4500
      );
      return;
    }

    if (window.confirm(`Prompt Privacy Shield\n\n${msg.confirm.sendUnmasked}\n(${summary})`)) {
      triggerSend(editor, sendBtn, keyModifiers);
    } else {
      floatingBar?.showNotice(msg.notices.sendCancelled, "warn");
    }
  } catch (err) {
    showActionError(err);
  } finally {
    if (!deferredUnlock) {
      activeSends.delete(editor);
    }
  }
}

function blockEvent(ev: Event): void {
  ev.preventDefault();
  ev.stopPropagation();
  if (typeof ev.stopImmediatePropagation === "function") {
    ev.stopImmediatePropagation();
  }
}

function showUnavailableSendNotice(): void {
  const fallbackLocale = resolveLocale(
    typeof navigator !== "undefined" ? navigator.language : undefined
  );
  const bar = ensureFloatingBar();
  bar.showNotice(
    "Privacy shield could not reach the extension background. Please retry or reload the page.",
    "warn",
    5000
  );
  bar.render({
    hasEditor: true,
    active: false,
    enabled: true,
    sendAction: "block",
    scopeMode: "dialog",
    theme: "auto",
    locale: fallbackLocale,
    pauseSeconds: 300,
    pauseRemainingSec: 0,
    vaultCount: 0,
    unmaskedCount: 0,
    maskedCount: 0,
    unmaskedChips: [],
    maskedChips: [],
    selectionPreview: null,
    selectionKind: null,
    selectionValue: null,
    selectionCategory: null,
    chatShowingOriginals: false,
    customTerms: [],
    excludedValues: [],
    messages: getMessages(fallbackLocale),
  });
}

function showActionError(err: unknown): void {
  const notices = getMessages(config?.locale).notices;
  const rawMsg = err instanceof Error ? err.message : "";
  const detail = /quota/i.test(rawMsg)
    ? notices.storageWriteFailed
    : rawMsg || notices.sendCancelled;
  floatingBar?.showNotice(detail, "warn", 4500);
}

function runAsyncAction(task: Promise<unknown>): void {
  void task.catch(showActionError);
}

function ensureFloatingBar(): FloatingBar {
  if (floatingBar) return floatingBar;
  floatingBar = new FloatingBar({
    onMaskDraft: () => {
      const editor = getTargetEditor();
      if (!editor) {
        floatingBar?.showNotice(getMessages(config?.locale).notices.noActiveInput, "warn");
        return;
      }
      runAsyncAction(maskEditorDraft(editor));
    },
    onMaskAndSend: () => {
      const editor = getTargetEditor();
      if (!editor) return;
      const msg = getMessages(config?.locale);
      const sendBtn = findSendButtonForEditor(
        editor,
        msg.sendButtonKeywords,
        msg.editSubmitKeywords,
        floatingBar?.host
      );
      runAsyncAction(
        maskEditorDraft(editor).then((res) => {
          if (res) {
            window.setTimeout(() => triggerSend(editor, sendBtn), 30);
          }
        })
      );
    },
    onSendUnmasked: () => {
      const editor = getTargetEditor();
      if (!editor) return;
      const msg = getMessages(config?.locale);
      const sendBtn = findSendButtonForEditor(
        editor,
        msg.sendButtonKeywords,
        msg.editSubmitKeywords,
        floatingBar?.host
      );
      triggerSend(editor, sendBtn);
    },
    onUnmaskDraft: () => {
      const editor = getTargetEditor();
      if (editor) runAsyncAction(unmaskEditorDraft(editor));
    },
    onUnmaskSingleToken: (token: string) => {
      const editor = getTargetEditor();
      if (!editor) return;
      runAsyncAction(
        sendRuntimeMessage<UnmaskTextResponse>({
          type: "CONTENT_UNMASK_TEXT",
          text: token,
          pageUrl: window.location.href,
        }).then((res) => {
          if (res.unmaskedText && res.unmaskedText !== token) {
            const full = readEditorText(editor);
            const fromSelectionBar = currentSelection?.text === token;
            const hitStart = fromSelectionBar && currentSelection ? currentSelection.start : -1;
            const next = replaceExactValue(full, token, res.unmaskedText);
            if (next !== full) {
              writeEditorText(editor, next);
              if (fromSelectionBar && hitStart >= 0) {
                const newEnd = hitStart + res.unmaskedText.length;
                if (editor instanceof HTMLTextAreaElement || editor instanceof HTMLInputElement) {
                  try {
                    editor.setSelectionRange(newEnd, newEnd);
                  } catch {
                    // Ignore.
                  }
                }
                pinnedSelection = {
                  editor,
                  text: res.unmaskedText,
                  start: hitStart,
                  end: newEnd,
                };
                pinnedSelectionCategory = pinnedSelectionCategory ?? "OTHER";
                currentSelection = pinnedSelection;
              }
              renderHud();
              floatingBar?.showNotice(
                `${getMessages(config?.locale).notices.restoredToken}: ${token}`,
                "ok"
              );
            }
          }
        })
      );
    },
    onCancelMaskedToken: (token: string) => {
      const editor = getTargetEditor();
      if (!editor) return;
      const full = readEditorText(editor);
      runAsyncAction(
        sendRuntimeMessage<{ unmaskedText: string; excludedValue: string }>({
          type: "CONTENT_CANCEL_MASK",
          token,
          text: full,
          pageUrl: window.location.href,
        }).then(async (res) => {
          if (res.unmaskedText !== full) {
            writeEditorText(editor, res.unmaskedText);
          }
          await refreshConfig();
          if (res.excludedValue) {
            floatingBar?.showNotice(
              `${getMessages(config?.locale).notices.cancelledAndAddedToExclusions}: ${res.excludedValue}`,
              "ok"
            );
          }
        })
      );
    },
    onToggleChatReveal: toggleChatRevealFromHud,
    onUpdateSettings: (patch: Partial<ContentConfig>) => {
      runAsyncAction(
        sendRuntimeMessage<ContentConfig>({ type: "CONTENT_UPDATE_SETTINGS", patch }).then(
          (updated) => {
            config = updated;
            renderHud();
            void processChatMessages();
          }
        )
      );
    },
    onCopyAiInstruction: () => {
      void copyToClipboard(AI_INSTRUCTION_TEXT).then((ok) => {
        const msg = getMessages(config?.locale);
        floatingBar?.showNotice(
          ok ? msg.notices.instructionCopied : msg.notices.copyFailed,
          ok ? "ok" : "warn"
        );
      });
    },
    onIgnoreValue: (value: string) => {
      runAsyncAction(
        sendRuntimeMessage<ContentConfig>({ type: "CONTENT_ADD_EXCLUSION", value }).then(
          async () => {
            await refreshConfig();
            const msg = getMessages(config?.locale);
            floatingBar?.showNotice(
              `${msg.notices.excludedFromMasking}: ${value}`,
              "ok"
            );
          }
        )
      );
    },
    onMaskSingleValue: (value: string, category: PrivacyCategory) => {
      const editor = getTargetEditor();
      if (!editor) return;
      sessionSkippedValues.delete(value.trim());
      runAsyncAction(
        sendRuntimeMessage<RedactTextResponse>({
          type: "REDACT_SELECTION",
          text: value,
          category,
          addToDictionary: false,
          pageUrl: window.location.href,
        }).then(async (res) => {
          knownVaultTokens.set(res.maskedText, value);
          checkedVaultTokens.add(res.maskedText);
          const full = readEditorText(editor);
          const next = replaceExactValue(full, value, res.maskedText);
          if (next !== full) {
            writeEditorText(editor, next);
          }
          await refreshConfig(false);
          renderHud();
          floatingBar?.showNotice(
            `${getMessages(config?.locale).notices.hiddenAs}: ${res.maskedText}`,
            "ok"
          );
        })
      );
    },
    onMaskSelection: (category) => {
      runAsyncAction(maskSelection(category));
    },
    onAddSelectionToDict: (category) => {
      runAsyncAction(maskSelection(category, true));
    },
    onToggleSkipOnce: (skip: boolean) => {
      const sel = currentSelection;
      if (!sel) return;
      const val = resolveSelectionActionValue(sel);
      if (!val) return;
      if (skip) {
        sessionSkippedValues.add(val);
      } else {
        sessionSkippedValues.delete(val);
      }
      pinnedSelection = sel;
      pinnedSelectionCategory = pinnedSelectionCategory ?? "OTHER";
      renderHud();
    },
    onIgnoreSelection: () => {
      const sel = currentSelection;
      if (!sel) return;
      const value = resolveSelectionActionValue(sel);
      if (!value) return;
      runAsyncAction(
        sendRuntimeMessage<ContentConfig>({ type: "CONTENT_ADD_EXCLUSION", value }).then(
          async () => {
            currentSelection = null;
            await refreshConfig();
            const msg = getMessages(config?.locale);
            floatingBar?.showNotice(
              `${msg.notices.excludedFromMasking}: ${value}`,
              "ok"
            );
          }
        )
      );
    },
    onDismissSelection: () => {
      pinnedSelection = null;
      pinnedSelectionCategory = null;
      currentSelection = null;
    },
    onTogglePause: () => {
      runAsyncAction(toggleShieldPause());
    },
  });
  return floatingBar;
}

function init(): void {
  if (Reflect.get(window, GUARD_INSTALLED_KEY) === true) return;
  Reflect.set(window, GUARD_INSTALLED_KEY, true);

  // Clean up orphaned floating-bar hosts from a prior extension instance on reload.
  for (const stale of document.querySelectorAll('[data-pps-root="true"]')) {
    stale.remove();
  }

  void refreshConfig();

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === "local" && Object.hasOwn(changes, SETTINGS_STORAGE_KEY)) {
      void refreshConfig();
      return;
    }
    if (
      (areaName === "local" || areaName === "session") &&
      Object.hasOwn(changes, VAULT_STORAGE_KEY)
    ) {
      restoreRevealedChatNodes();
      void refreshConfig(true);
    }
  });

  const isOwnHostEvent = (ev: Event): boolean => {
    const host = floatingBar?.host;
    if (!host) return false;
    if (ev.target === host) return true;
    return typeof ev.composedPath === "function" && ev.composedPath().includes(host);
  };

  document.addEventListener(
    "mousedown",
    (ev: MouseEvent) => {
      if (!config?.enabled || isOwnHostEvent(ev)) return;
      const editor = getTargetEditor();
      const targetNode = ev.target instanceof Node ? ev.target : null;
      if (editor && targetNode && editor.contains(targetNode)) return;
      if (pinnedSelection || currentSelection) {
        pinnedSelection = null;
        pinnedSelectionCategory = null;
        currentSelection = null;
        renderHud();
      }
    },
    true
  );

  for (const evtName of ["input", "focusin", "keyup", "mouseup"] as const) {
    document.addEventListener(
      evtName,
      (ev: Event) => {
        if (!config?.enabled || isOwnHostEvent(ev)) return;
        const focused = resolveEditableRootFromEvent(ev, floatingBar?.host);
        if (focused) {
          lastFocusedEditor = focused;
        }
        scheduleHudRefresh(100);
      },
      true
    );
  }

  document.addEventListener("selectionchange", () => {
    if (!config?.enabled) return;
    if (floatingBar?.host && document.activeElement === floatingBar.host) return;
    scheduleHudRefresh(80);
  });

  window.addEventListener("popstate", () => {
    if (!config?.enabled) return;
    if (!syncSpaRouteChange()) {
      void refreshConfig();
    }
  });

  const observer = new MutationObserver((mutations) => {
    if (!config?.enabled) return;
    const host = floatingBar?.host;
    if (
      host &&
      mutations.every((m) => m.target === host || host.contains(m.target))
    ) {
      return;
    }
    scheduleHudRefresh(250);
  });
  if (document.documentElement) {
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }

  window.addEventListener(
    "keydown",
    (ev: KeyboardEvent) => {
      if (!ev.isTrusted) return;

      if (config?.enabled && ev.altKey && ev.shiftKey && !ev.ctrlKey && !ev.metaKey) {
        if (ev.code === "KeyM") {
          blockEvent(ev);
          const editor = getTargetEditor();
          if (!editor) return;
          const draft = readEditorText(editor);
          let hasUnmasked = false;
          if (config && isShieldActive() && draft.trim().length > 0) {
            try {
              hasUnmasked = detectDraftMatches(draft, false).length > 0;
            } catch {
              hasUnmasked = false;
            }
          }
          if (!hasUnmasked && findMaskTokenSpans(draft).length > 0) {
            runAsyncAction(unmaskEditorDraft(editor));
          } else {
            runAsyncAction(maskEditorDraft(editor));
          }
          return;
        }
        if (ev.code === "KeyU") {
          blockEvent(ev);
          toggleChatRevealFromHud();
          return;
        }
      }

      if (
        ev.key === "Enter" &&
        !ev.shiftKey &&
        !ev.altKey &&
        !ev.isComposing
      ) {
        const editor = resolveEditableRootFromEvent(ev, floatingBar?.host);
        if (!editor || programmaticSendEditors.has(editor)) return;
        if (config && (!isShieldActive() || config.sendAction === "allow")) return;

        const text = readEditorText(editor);
        if (!text.trim()) return;

        blockEvent(ev);
        const msg = getMessages(config?.locale ?? "en");
        const sendBtn = findSendButtonForEditor(
          editor,
          msg.sendButtonKeywords,
          msg.editSubmitKeywords,
          floatingBar?.host
        );
        void handleGuardedSend(editor, sendBtn, {
          ctrlKey: ev.ctrlKey,
          metaKey: ev.metaKey,
        });
      }
    },
    true
  );

  window.addEventListener(
    "click",
    (ev: MouseEvent) => {
      if (!ev.isTrusted || ev.button !== 0) return;
      if (config && (!isShieldActive() || config.sendAction === "allow")) return;

      const sendBtn = resolveClickedButton(ev, floatingBar?.host);
      if (!sendBtn) return;

      const editor = findEditorForButton(sendBtn, floatingBar?.host);
      if (!editor || programmaticSendEditors.has(editor)) return;

      const msg = getMessages(config?.locale ?? "en");
      if (
        !isSendButtonClick(
          sendBtn,
          editor,
          msg.sendButtonKeywords,
          msg.editSubmitKeywords,
          floatingBar?.host
        )
      ) {
        return;
      }

      const text = readEditorText(editor);
      if (!text.trim()) return;

      blockEvent(ev);
      void handleGuardedSend(editor, sendBtn);
    },
    true
  );

  chrome.runtime?.onMessage?.addListener((raw, sender) => {
    if (sender.id && sender.id !== chrome.runtime.id) return;
    if (
      raw &&
      typeof raw === "object" &&
      (raw as { type?: unknown }).type === "CLOSE_HUD_DRAWER"
    ) {
      floatingBar?.closeDrawer();
    }
  });
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  init();
}
