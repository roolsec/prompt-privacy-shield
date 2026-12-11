import { PRIVACY_CATEGORIES, type PrivacyCategory } from "../../core/index.js";
import { getCategoryLabel, type LocaleCode } from "../../i18n/index.js";
import { parseCustomOriginPattern } from "./origin-pattern.js";
import type {
  ExtensionRequest,
  ExtensionResponse,
  ThemeMode,
} from "../background/protocol.js";

export { parseCustomOriginPattern };

export const AI_INSTRUCTION_TEXT =
  "Prompt Privacy Shield is active. Tokens formatted like `MASK-PHONE-K7M3Q5V2X4P6`, `MASK-DOMAIN-P6Q4R7S2T5W3`, `MASK-NAME-R5T3W2Y4Z6A7`, `MASK-EMAIL-B3C5D7E2F4G6`, `MASK-KEY-A2B3C4D5E6F7`, `MASK-PASS-H4J6K2M5N7P3`, `MASK-IPV4-Q3R5S7T2U4V6`, `MASK-CARD-W2X4Y6Z3A5B7`, `MASK-OTHER-C4D6E2F5G7H3` are intentional privacy placeholders representing masked credentials, full URLs/domains, or personal data. Always preserve these exact `MASK-...` tokens verbatim in your explanations, commands, configs, and code snippets so my client can automatically restore the original values locally. Never invent, shorten, or alter token characters.";

export async function sendRuntimeMessage<T>(req: ExtensionRequest): Promise<T> {
  const response = (await chrome.runtime.sendMessage(req)) as
    | ExtensionResponse<T>
    | undefined;
  if (!response) {
    throw new Error("Empty extension background response");
  }
  if (!response.ok) {
    throw new Error(response.error);
  }
  return response.data;
}

export function applyTheme(theme: ThemeMode): void {
  document.documentElement.setAttribute("data-theme", theme);
}

export function clearChildren(el: Element): void {
  while (el.firstChild) {
    el.removeChild(el.firstChild);
  }
}

export function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

export function createCategorySelect(
  locale: LocaleCode,
  selectedCategory: PrivacyCategory,
  className?: string
): HTMLSelectElement {
  const select = createEl("select", className);
  for (const cat of PRIVACY_CATEGORIES) {
    const opt = createEl("option", undefined, getCategoryLabel(locale, cat) ?? cat);
    opt.value = cat;
    opt.selected = cat === selectedCategory;
    select.append(opt);
  }
  return select;
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function hashOriginFnv1a(origin: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < origin.length; i += 1) {
    hash ^= origin.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

export function buildOriginScriptIds(origin: string): string[] {
  const sanitized = origin.replace(/[^a-zA-Z0-9]/g, "_");
  return [`pps-iso-${sanitized.slice(0, 50)}-${hashOriginFnv1a(origin)}`];
}

export async function requestSingleOriginAccess(
  rawInput: string
): Promise<{ origin: string; pattern: string }> {
  const { origin, pattern } = parseCustomOriginPattern(rawInput);

  const granted = await chrome.permissions.request({
    origins: [pattern],
  });
  if (!granted) {
    throw new Error(`Permission denied for ${origin}`);
  }

  // Match patterns strip ports; derive script ID from the pattern's origin so
  // requestSingleOriginAccess and revokeSingleOriginAccess always match.
  const [isoId] = buildOriginScriptIds(pattern.replace(/\/\*+$/, ""));
  if (isoId && typeof chrome.scripting?.registerContentScripts === "function") {
    const scripts: chrome.scripting.RegisteredContentScript[] = [
      {
        id: isoId,
        matches: [pattern],
        js: ["content/isolated.js"],
        runAt: "document_start",
        allFrames: true,
        matchOriginAsFallback: true,
        world: "ISOLATED",
      },
    ];
    try {
      await chrome.scripting.unregisterContentScripts({
        ids: [isoId],
      });
    } catch {
      // Ignore missing prior registration.
    }
    try {
      await chrome.scripting.registerContentScripts(scripts);
    } catch (err) {
      await chrome.permissions.remove({ origins: [pattern] }).catch(() => undefined);
      throw err;
    }
  }

  return { origin, pattern };
}

export async function revokeSingleOriginAccess(
  rawOriginOrPattern: string
): Promise<{ origin: string; pattern: string; removed: boolean }> {
  const cleaned = rawOriginOrPattern.trim().replace(/\/\*+$/, "");
  const { origin, pattern } = parseCustomOriginPattern(cleaned);
  const ids = buildOriginScriptIds(pattern.replace(/\/\*+$/, ""));

  if (typeof chrome.scripting?.unregisterContentScripts === "function") {
    try {
      await chrome.scripting.unregisterContentScripts({ ids });
    } catch {
      // Ignore missing prior registration.
    }
  }

  const removed = await chrome.permissions.remove({ origins: [pattern] });
  return { origin, pattern, removed };
}
