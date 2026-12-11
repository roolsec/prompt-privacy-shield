import {
  PRIVACY_CATEGORIES,
  type CategorySummary,
  type CustomTermEntry,
  type MaskEntry,
  type PrivacyCategory,
} from "../../core/index.js";
import type { LocaleCode } from "../../i18n/types.js";

export const SETTINGS_STORAGE_KEY = "pps_settings_v1";

export const CATEGORY_SET: ReadonlySet<string> = new Set(PRIVACY_CATEGORIES);

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export type SendActionMode = "block" | "confirm" | "auto" | "allow";
export type ScopeMode = "dialog" | "site" | "global";
export type VaultStorageMode = "session" | "local";
export type ThemeMode = "auto" | "light" | "dark";

export interface ExtensionSettings {
  enabled: boolean;
  sendAction: SendActionMode;
  scopeMode: ScopeMode;
  vaultStorageMode: VaultStorageMode;
  directDomUnmask: boolean;
  unmaskInSandboxes: boolean;
  pauseSeconds: number;
  theme: ThemeMode;
  locale: LocaleCode;
  tokenLength: number;
  ignoreLocalhostIps: boolean;
  disabledCategories: PrivacyCategory[];
  customTerms: CustomTermEntry[];
  excludedValues: string[];
  disabledOrigins: string[];
}

export interface ContentConfig {
  enabled: boolean;
  sendAction: SendActionMode;
  scopeMode: ScopeMode;
  directDomUnmask: boolean;
  unmaskInSandboxes: boolean;
  pauseSeconds: number;
  theme: ThemeMode;
  locale: LocaleCode;
  ignoreLocalhostIps: boolean;
  disabledCategories: PrivacyCategory[];
  customTerms: CustomTermEntry[];
  excludedValues: string[];
  vaultCount?: number;
}

export interface VaultRecord extends MaskEntry {
  createdAt: number;
}

export interface VaultScopeSummary {
  scopeKey: string;
  entryCount: number;
  updatedAt: number;
}

export interface VaultStorageStats {
  scopeCount: number;
  entryCount: number;
  usedBytes: number;
  quotaBytes: number;
}

export interface RedactTextResponse {
  maskedText: string;
  scopeKey: string;
  summary: CategorySummary;
  matchCount: number;
  tokenCount: number;
}

export interface UnmaskTextResponse {
  unmaskedText: string;
  scopeKey: string;
}

export interface UnmaskTokensResponse {
  values: Record<string, string>;
  scopeKey: string;
}

export type ExtensionRequest =
  | { type: "GET_CONTENT_CONFIG"; pageUrl?: string }
  | { type: "REDACT_TEXT"; text: string; pageUrl?: string; skipValues?: string[] }
  | {
      type: "REDACT_SELECTION";
      text: string;
      category: PrivacyCategory;
      addToDictionary?: boolean;
      pageUrl?: string;
    }
  | { type: "CONTENT_UNMASK_TEXT"; text: string; pageUrl?: string }
  | { type: "CONTENT_UNMASK_TOKENS"; tokens: string[]; pageUrl?: string }
  | { type: "CONTENT_CANCEL_MASK"; token: string; text: string; pageUrl?: string }
  | { type: "CONTENT_ADD_EXCLUSION"; value: string }
  | { type: "CONTENT_SET_ENABLED"; enabled: boolean }
  | {
      type: "CONTENT_UPDATE_SETTINGS";
      patch: Partial<Pick<ContentConfig, "customTerms" | "excludedValues">>;
    }
  | { type: "SETTINGS_GET" }
  | { type: "SETTINGS_UPDATE"; patch: Partial<ExtensionSettings> }
  | { type: "VAULT_LIST_SCOPES" }
  | { type: "VAULT_GET_STATS" }
  | { type: "VAULT_RESOLVE_SCOPE"; url: string; tabId?: number }
  | { type: "VAULT_GET_SCOPE"; scopeKey: string }
  | { type: "VAULT_UNMASK_TEXT"; scopeKey: string; text: string }
  | { type: "VAULT_DELETE_ENTRY"; scopeKey: string; token: string }
  | { type: "VAULT_CLEAR_SCOPE"; scopeKey: string }
  | { type: "VAULT_CLEAR_ALL" };

export type ExtensionResponse<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: string };
