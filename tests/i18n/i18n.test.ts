import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PRIVACY_CATEGORIES } from "../../src/core/index.js";
import {
  DEFAULT_LOCALE,
  LOCALE_MAP,
  LOCALE_OPTIONS,
  SUPPORTED_LOCALES,
  getCategoryLabel,
  getMessages,
  isSupportedLocale,
  resolveLocale,
} from "../../src/i18n/index.js";

function collectLeafStrings(obj: unknown, prefix = ""): Array<[string, string]> {
  const result: Array<[string, string]> = [];
  if (typeof obj === "string") {
    result.push([prefix, obj]);
    return result;
  }
  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i += 1) {
      result.push(...collectLeafStrings(obj[i], `${prefix}[${i}]`));
    }
    return result;
  }
  if (typeof obj === "object" && obj !== null) {
    for (const [key, val] of Object.entries(obj)) {
      const next = prefix ? `${prefix}.${key}` : key;
      result.push(...collectLeafStrings(val, next));
    }
  }
  return result;
}

describe("i18n localization catalog and helpers", () => {
  it("provides complete extension-only translations across all 12 locales and 16 categories", () => {
    assert.equal(SUPPORTED_LOCALES.length, 12);
    assert.equal(LOCALE_OPTIONS.length, 12);

    const forbiddenLegacyRe = /\b(?:userscript|tampermonkey|violentmonkey|greasemonkey)\b/i;

    for (const locale of SUPPORTED_LOCALES) {
      const messages = LOCALE_MAP[locale];
      assert.ok(messages, `Missing locale messages for ${locale}`);

      if (locale !== "en") {
        assert.equal(
          messages.languageLabel.includes(" / "),
          true,
          `Expected bilingual languageLabel for ${locale}, got "${messages.languageLabel}"`
        );
      }

      assert.ok(messages.sendButtonKeywords.length > 0, `${locale} sendButtonKeywords empty`);
      assert.ok(messages.editSubmitKeywords.length > 0, `${locale} editSubmitKeywords empty`);

      for (const category of PRIVACY_CATEGORIES) {
        const label = messages.categories[category];
        assert.equal(typeof label, "string");
        assert.ok(label.trim().length > 0, `${locale}.categories.${category} is empty`);
      }

      assert.equal(messages.categories.IPV4, "IPv4");
      assert.equal(messages.categories.IPV6, "IPv6");
      assert.equal(messages.categories.MAC, "MAC");

      for (const [path, value] of collectLeafStrings(messages)) {
        assert.ok(value.trim().length > 0, `${locale}.${path} must not be empty`);
        assert.equal(
          /[{}]/.test(value),
          false,
          `${locale}.${path} must not contain placeholder braces: ${value}`
        );
        assert.equal(
          forbiddenLegacyRe.test(value),
          false,
          `${locale}.${path} contains non-extension wording: ${value}`
        );
      }
    }
  });

  it("resolves exact codes, BCP-47 tags, and safe defaults", () => {
    assert.equal(isSupportedLocale("ru"), true);
    assert.equal(isSupportedLocale("toString"), false);
    assert.equal(resolveLocale(undefined), DEFAULT_LOCALE);
    assert.equal(resolveLocale("ru-RU"), "ru");
    assert.equal(resolveLocale("zh-Hans-CN"), "zh");
    assert.equal(resolveLocale("pt_BR"), "pt");
    assert.equal(resolveLocale(["xx-YY", "uk-UA"]), "uk");
    assert.equal(resolveLocale(["en-US", "ru-RU"]), "en");
    assert.equal(resolveLocale(["en_GB", "de-DE"]), "en");
    assert.equal(resolveLocale(["sv-SE", "ru-RU"]), "ru");
    assert.equal(resolveLocale(["sv-SE", "fi-FI"]), "en");
    assert.equal(resolveLocale("unknown-XX"), DEFAULT_LOCALE);
    assert.equal(getMessages("de-AT").languageLabel, LOCALE_MAP.de.languageLabel);
  });

  it("protects getCategoryLabel from prototype property lookup", () => {
    assert.equal(getCategoryLabel("en", "WALLET"), "Crypto wallet");
    assert.equal(getCategoryLabel("en", "toString"), undefined);
    assert.equal(getCategoryLabel("en", "constructor"), undefined);
  });
});
