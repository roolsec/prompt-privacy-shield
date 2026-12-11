import {
  DEFAULT_LOCALE,
  SUPPORTED_LOCALES,
  type LocaleCode,
} from "./types.js";

const SUPPORTED_LOCALE_SET: ReadonlySet<string> = new Set(SUPPORTED_LOCALES);

export { DEFAULT_LOCALE, SUPPORTED_LOCALES, type LocaleCode } from "./types.js";

export function isSupportedLocale(value: unknown): value is LocaleCode {
  return typeof value === "string" && SUPPORTED_LOCALE_SET.has(value);
}

function resolveSingleLocale(candidate: unknown): LocaleCode | null {
  if (typeof candidate !== "string") {
    return null;
  }

  const normalized = candidate.trim().toLowerCase().replace(/_/g, "-");
  if (!normalized) return null;

  if (isSupportedLocale(normalized)) {
    return normalized;
  }

  const baseLang = normalized.split("-", 1)[0];
  if (baseLang && isSupportedLocale(baseLang)) {
    return baseLang;
  }

  return null;
}

export function resolveLocale(preferred?: unknown): LocaleCode {
  if (Array.isArray(preferred)) {
    for (const candidate of preferred) {
      const resolved = resolveSingleLocale(candidate);
      if (resolved !== null) {
        return resolved;
      }
    }
    return DEFAULT_LOCALE;
  }

  return resolveSingleLocale(preferred) ?? DEFAULT_LOCALE;
}
