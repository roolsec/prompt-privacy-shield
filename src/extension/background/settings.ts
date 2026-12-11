import {
  MAX_CUSTOM_TERMS,
  MAX_CUSTOM_TERM_LENGTH,
  TOKEN_ID_DEFAULT_LEN,
  normalizeTokenLength,
  type CustomTermEntry,
  type PrivacyCategory,
} from "../../core/index.js";
import { DEFAULT_LOCALE, isSupportedLocale } from "../../i18n/resolve.js";
import {
  CATEGORY_SET,
  isPlainRecord,
  type ContentConfig,
  type ExtensionSettings,
  type ScopeMode,
  type SendActionMode,
  type ThemeMode,
  type VaultStorageMode,
} from "./protocol.js";

export { SETTINGS_STORAGE_KEY } from "./protocol.js";

const SEND_ACTION_MODES: ReadonlySet<string> = new Set([
  "block",
  "confirm",
  "auto",
  "allow",
]);
const SCOPE_MODES: ReadonlySet<string> = new Set(["dialog", "site", "global"]);
const VAULT_STORAGE_MODES: ReadonlySet<string> = new Set(["session", "local"]);
const THEME_MODES: ReadonlySet<string> = new Set(["auto", "light", "dark"]);

const MAX_PAUSE_SECONDS = 3600;
const MAX_DISABLED_ORIGINS = 500;

export const DEFAULT_EXTENSION_SETTINGS: ExtensionSettings = Object.freeze({
  enabled: true,
  sendAction: "auto",
  scopeMode: "dialog",
  vaultStorageMode: "local",
  directDomUnmask: true,
  unmaskInSandboxes: false,
  pauseSeconds: 60,
  theme: "auto",
  locale: DEFAULT_LOCALE,
  tokenLength: TOKEN_ID_DEFAULT_LEN,
  ignoreLocalhostIps: true,
  disabledCategories: Object.freeze([]) as never[],
  customTerms: Object.freeze([]) as never[],
  excludedValues: Object.freeze([]) as never[],
  disabledOrigins: Object.freeze([]) as never[],
});

export function cloneDefaultSettings(
  locale: ExtensionSettings["locale"] = DEFAULT_EXTENSION_SETTINGS.locale
): ExtensionSettings {
  return {
    ...DEFAULT_EXTENSION_SETTINGS,
    locale,
    disabledCategories: [],
    customTerms: [],
    excludedValues: [],
    disabledOrigins: [],
  };
}
function normalizeBoundedStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];

  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (trimmed.length === 0 || trimmed.length > MAX_CUSTOM_TERM_LENGTH) continue;
    if (seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= MAX_CUSTOM_TERMS) break;
  }

  return out;
}

function normalizeCustomTerms(raw: unknown): CustomTermEntry[] {
  if (!Array.isArray(raw)) return [];
  const deduped = new Map<string, CustomTermEntry>();

  for (const item of raw) {
    if (!isPlainRecord(item)) continue;
    if (typeof item["term"] !== "string") continue;
    const trimmed = item["term"].trim();
    if (trimmed.length === 0 || trimmed.length > MAX_CUSTOM_TERM_LENGTH) continue;
    if (typeof item["category"] !== "string" || !CATEGORY_SET.has(item["category"])) {
      continue;
    }
    const category = item["category"] as PrivacyCategory;
    const key = trimmed.toLowerCase();
    if (!deduped.has(key) && deduped.size >= MAX_CUSTOM_TERMS) break;
    deduped.set(key, { term: trimmed, category });
  }

  return Array.from(deduped.values());
}

function normalizeDisabledCategories(raw: unknown): PrivacyCategory[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<PrivacyCategory>();
  for (const item of raw) {
    if (typeof item === "string" && CATEGORY_SET.has(item)) {
      seen.add(item as PrivacyCategory);
    }
  }
  return Array.from(seen);
}

function normalizePauseSeconds(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return DEFAULT_EXTENSION_SETTINGS.pauseSeconds;
  }
  const intVal = Math.floor(raw);
  return Math.max(0, Math.min(MAX_PAUSE_SECONDS, intVal));
}

function normalizeDisabledOrigins(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    try {
      const parsed = new URL(item.trim());
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") continue;
      const origin = parsed.origin.toLowerCase();
      if (seen.has(origin)) continue;
      seen.add(origin);
      out.push(origin);
      if (out.length >= MAX_DISABLED_ORIGINS) break;
    } catch {
      // Ignore invalid origin entries.
    }
  }
  return out;
}

export function normalizeSettings(raw: unknown): ExtensionSettings {
  if (!isPlainRecord(raw)) {
    return cloneDefaultSettings();
  }

  const sendAction =
    typeof raw["sendAction"] === "string" && SEND_ACTION_MODES.has(raw["sendAction"])
      ? (raw["sendAction"] as SendActionMode)
      : DEFAULT_EXTENSION_SETTINGS.sendAction;

  const scopeMode =
    typeof raw["scopeMode"] === "string" && SCOPE_MODES.has(raw["scopeMode"])
      ? (raw["scopeMode"] as ScopeMode)
      : DEFAULT_EXTENSION_SETTINGS.scopeMode;

  const vaultStorageMode =
    typeof raw["vaultStorageMode"] === "string" &&
    VAULT_STORAGE_MODES.has(raw["vaultStorageMode"])
      ? (raw["vaultStorageMode"] as VaultStorageMode)
      : DEFAULT_EXTENSION_SETTINGS.vaultStorageMode;

  const theme =
    typeof raw["theme"] === "string" && THEME_MODES.has(raw["theme"])
      ? (raw["theme"] as ThemeMode)
      : DEFAULT_EXTENSION_SETTINGS.theme;

  const locale =
    typeof raw["locale"] === "string" && isSupportedLocale(raw["locale"])
      ? raw["locale"]
      : DEFAULT_EXTENSION_SETTINGS.locale;

  return {
    enabled:
      typeof raw["enabled"] === "boolean"
        ? raw["enabled"]
        : DEFAULT_EXTENSION_SETTINGS.enabled,
    sendAction,
    scopeMode,
    vaultStorageMode,
    directDomUnmask:
      typeof raw["directDomUnmask"] === "boolean"
        ? raw["directDomUnmask"]
        : DEFAULT_EXTENSION_SETTINGS.directDomUnmask,
    unmaskInSandboxes:
      typeof raw["unmaskInSandboxes"] === "boolean"
        ? raw["unmaskInSandboxes"]
        : DEFAULT_EXTENSION_SETTINGS.unmaskInSandboxes,
    pauseSeconds: normalizePauseSeconds(raw["pauseSeconds"]),
    theme,
    locale,
    tokenLength: normalizeTokenLength(raw["tokenLength"]),
    ignoreLocalhostIps:
      typeof raw["ignoreLocalhostIps"] === "boolean"
        ? raw["ignoreLocalhostIps"]
        : DEFAULT_EXTENSION_SETTINGS.ignoreLocalhostIps,
    disabledCategories: normalizeDisabledCategories(raw["disabledCategories"]),
    customTerms: normalizeCustomTerms(raw["customTerms"]),
    excludedValues: normalizeBoundedStringList(raw["excludedValues"]),
    disabledOrigins: normalizeDisabledOrigins(raw["disabledOrigins"]),
  };
}

export function toContentConfig(settings: ExtensionSettings): ContentConfig {
  return {
    enabled: settings.enabled,
    sendAction: settings.sendAction,
    scopeMode: settings.scopeMode,
    directDomUnmask: settings.directDomUnmask,
    unmaskInSandboxes: settings.unmaskInSandboxes,
    pauseSeconds: settings.pauseSeconds,
    theme: settings.theme,
    locale: settings.locale,
    ignoreLocalhostIps: settings.ignoreLocalhostIps,
    disabledCategories: [...settings.disabledCategories],
    customTerms: settings.customTerms.map((item) => ({ ...item })),
    excludedValues: [...settings.excludedValues],
  };
}
