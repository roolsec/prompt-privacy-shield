import { de } from "./locales/de.js";
import { en } from "./locales/en.js";
import { es } from "./locales/es.js";
import { fr } from "./locales/fr.js";
import { it } from "./locales/it.js";
import { ja } from "./locales/ja.js";
import { ko } from "./locales/ko.js";
import { pl } from "./locales/pl.js";
import { pt } from "./locales/pt.js";
import { ru } from "./locales/ru.js";
import { resolveLocale } from "./resolve.js";
import {
  SUPPORTED_LOCALES,
  type LocaleCode,
  type LocaleMessages,
} from "./types.js";
import { uk } from "./locales/uk.js";
import { zh } from "./locales/zh.js";

export {
  DEFAULT_LOCALE,
  SUPPORTED_LOCALES,
  isSupportedLocale,
  resolveLocale,
  type LocaleCode,
} from "./resolve.js";
export type { LocaleMessages } from "./types.js";

export const LOCALE_MAP: Record<LocaleCode, LocaleMessages> = {
  zh,
  en,
  fr,
  de,
  it,
  ja,
  ko,
  pl,
  pt,
  ru,
  es,
  uk,
};

export const LOCALE_OPTIONS: ReadonlyArray<{ value: LocaleCode; label: string }> =
  SUPPORTED_LOCALES.map((locale) => ({
    value: locale,
    label: LOCALE_MAP[locale].languageLabel,
  }));

export function getMessages(locale?: unknown): LocaleMessages {
  return LOCALE_MAP[resolveLocale(locale)];
}

export function getCategoryLabels(
  locale?: unknown
): LocaleMessages["categories"] {
  return getMessages(locale).categories;
}

export function getCategoryLabel(
  locale: unknown,
  category: string | null | undefined
): string | undefined {
  if (!category) return undefined;
  const labels = getCategoryLabels(locale);
  if (Object.hasOwn(labels, category)) {
    return labels[category as keyof LocaleMessages["categories"]];
  }
  return undefined;
}
