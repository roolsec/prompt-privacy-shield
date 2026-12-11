import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { execAt } from "../../src/core/regex-utils.js";
import {
  TOKEN_ALPHABET,
  TOKEN_ID_DEFAULT_LEN,
  TOKEN_ID_MAX_LEN,
  TOKEN_ID_MIN_LEN,
  applyRedaction,
  countTokens,
  createMaskToken,
  detectPrivacyMatches,
  generateTokenId,
  isMaskToken,
  lookupTokenEntry,
  normalizeTokenLength,
  parseMaskToken,
  redactText,
  replaceExactValue,
  resolveTokenOriginal,
  summarizeCategories,
  unmaskText,
  type MaskEntry,
} from "../../src/core/index.js";

describe("core token generation, lookup, redaction, and unmasking", () => {
  it("generates RFC 4648 Base32 tokens across the 6..20 length range with default 12", () => {
    assert.equal(TOKEN_ID_MIN_LEN, 6);
    assert.equal(TOKEN_ID_DEFAULT_LEN, 12);
    assert.equal(TOKEN_ID_MAX_LEN, 20);
    assert.equal(TOKEN_ALPHABET, "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567");

    assert.equal(normalizeTokenLength(undefined), TOKEN_ID_DEFAULT_LEN);
    assert.equal(normalizeTokenLength(null), TOKEN_ID_DEFAULT_LEN);
    assert.equal(normalizeTokenLength("12"), TOKEN_ID_DEFAULT_LEN);
    assert.equal(normalizeTokenLength(Number.NaN), TOKEN_ID_DEFAULT_LEN);
    assert.equal(normalizeTokenLength(Number.POSITIVE_INFINITY), TOKEN_ID_DEFAULT_LEN);
    assert.equal(normalizeTokenLength(1), TOKEN_ID_MIN_LEN);
    assert.equal(normalizeTokenLength(5), TOKEN_ID_MIN_LEN);
    assert.equal(normalizeTokenLength(6.9), 6);
    assert.equal(normalizeTokenLength(12), 12);
    assert.equal(normalizeTokenLength(20), 20);
    assert.equal(normalizeTokenLength(50), TOKEN_ID_MAX_LEN);

    const seen = new Set<string>();
    for (let i = 0; i < 200; i += 1) {
      const id = generateTokenId();
      assert.equal(id.length, TOKEN_ID_DEFAULT_LEN);
      assert.match(id, /^[A-Z2-7]{12}$/);
      assert.equal(seen.has(id), false);
      seen.add(id);

      const full = createMaskToken("KEY");
      assert.equal(isMaskToken(full), true);
      const parsed = parseMaskToken(full);
      assert.ok(parsed);
      assert.equal(parsed.category, "KEY");
      assert.equal(parsed.id.length, TOKEN_ID_DEFAULT_LEN);
    }

    assert.match(createMaskToken("KEY", undefined, 6), /^MASK-KEY-[A-Z2-7]{6}$/);
    assert.match(createMaskToken("DOMAIN", undefined, 20), /^MASK-DOMAIN-[A-Z2-7]{20}$/);
    assert.match(createMaskToken("KEY", undefined, 2), /^MASK-KEY-[A-Z2-7]{6}$/);
    assert.match(createMaskToken("KEY", undefined, 50), /^MASK-KEY-[A-Z2-7]{20}$/);
  });

  it("validates and parses Base32 tokens of length 6..20 while rejecting malformed forms", () => {
    assert.equal(isMaskToken("MASK-KEY-ABCDEF"), true);
    const parsed6 = parseMaskToken("MASK-KEY-ABCDEF");
    assert.ok(parsed6);
    assert.equal(parsed6.id.length, 6);

    assert.equal(isMaskToken("MASK-KEY-ABCDEF234567"), true);
    assert.equal(isMaskToken("MASK-DOMAIN-ABCDEFGHIJKLMNOPQRST"), true);

    assert.equal(isMaskToken("MASK-KEY-ABCDE"), false);
    assert.equal(isMaskToken("MASK-KEY-ABCDEFGHIJKLMNOPQRSTU"), false);
    assert.equal(isMaskToken("MASK-KEY-ABC0189DEF"), false);
    assert.equal(isMaskToken("MASK-01"), false);
    assert.equal(parseMaskToken("MASK-KEY-ABCDE"), null);
    assert.equal(isMaskToken("MASK-UNKNOWN-ABCDEF234567"), false);
  });

  it("prevents Object.prototype pollution during token resolution and summary", () => {
    const plainRecord: Record<string, MaskEntry> = {
      "MASK-KEY-ABCDEF234567": {
        token: "MASK-KEY-ABCDEF234567",
        original: "secret-val",
        category: "KEY",
      },
    };

    assert.equal(resolveTokenOriginal(plainRecord, "toString"), undefined);
    assert.equal(resolveTokenOriginal(plainRecord, "constructor"), undefined);
    assert.equal(resolveTokenOriginal(plainRecord, "__proto__"), undefined);
    assert.equal(lookupTokenEntry(plainRecord, "valueOf"), undefined);
    assert.equal(resolveTokenOriginal(plainRecord, "MASK-KEY-ABCDEF234567"), "secret-val");

    const mapSource = new Map<string, string>([
      ["MASK-PASS-HIJKLM234567", "pass-val"],
    ]);
    const restored = unmaskText(
      "Key: MASK-KEY-ABCDEF234567, Missing: MASK-EMAIL-ZZZZZZ234567",
      plainRecord
    );
    assert.equal(restored, "Key: secret-val, Missing: MASK-EMAIL-ZZZZZZ234567");
    assert.equal(unmaskText("Pass: MASK-PASS-HIJKLM234567", mapSource), "Pass: pass-val");

    const summary = summarizeCategories([plainRecord["MASK-KEY-ABCDEF234567"]!]);
    assert.equal(Object.getPrototypeOf(summary), null);
    assert.equal(summary.KEY, 1);
  });

  it("reuses tokens for identical values and handles Unicode boundaries in replaceExactValue", () => {
    const prompt = "User Claire Bernard logged in. Next, Claire Bernard updated alice@example.com.";
    const result = redactText(prompt);

    assert.equal(result.matches.length, 3);
    assert.equal(result.entries.length, 2);

    const nameTokens = result.entries.filter((e) => e.category === "NAME");
    assert.equal(nameTokens.length, 1);

    const lookup = new Map(result.entries.map((e) => [e.token, e]));
    assert.equal(unmaskText(result.maskedText, lookup), prompt);

    const cyrillic = "Користувач Іван та рядок Іванова не збігаються: Іван отримав листа.";
    const replaced = replaceExactValue(cyrillic, "Іван", "MASK-NAME-ABCDEF234567");
    assert.equal(
      replaced,
      "Користувач MASK-NAME-ABCDEF234567 та рядок Іванова не збігаються: MASK-NAME-ABCDEF234567 отримав листа."
    );

    assert.equal(
      replaceExactValue("a-foo and a-foobar and -foo", "-foo", "X"),
      "aX and a-foobar and X"
    );
    assert.equal(
      replaceExactValue("foo!bar and barfoo! and foo!", "foo!", "X"),
      "Xbar and barfoo! and X"
    );
  });

  it("resets lastIndex to 0 in execAt after matching on a sticky /uy regex", () => {
    const sticky = /[a-z]+/uy;
    const match = execAt(sticky, "123abc456", 3);
    assert.equal(match?.[0], "abc");
    assert.equal(sticky.lastIndex, 0);

    const miss = execAt(sticky, "123abc456", 0);
    assert.equal(miss, null);
    assert.equal(sticky.lastIndex, 0);
  });

  it("preserves special regex replacement characters like $& and $1 during unmask/replace", () => {
    const original = "Secret=$1&$'test99";
    const matches = detectPrivacyMatches(`password=${original}`);
    assert.equal(matches.length, 1);
    const { maskedText, entries } = applyRedaction(`password=${original}`, matches);
    assert.equal(unmaskText(maskedText, new Map(entries.map((e) => [e.token, e]))), `password=${original}`);
  });

  it("counts valid MASK-* tokens while ignoring malformed or underscore-containing forms", () => {
    assert.equal(countTokens("no tokens here"), 0);
    assert.equal(
      countTokens(
        "valid MASK-EMAIL-ABCDEF234567 and MASK-KEY-ABCDEF234567, invalid MASK_EMAIL_ABCDEF234567 and MASK-EMAIL-123"
      ),
      2
    );
  });
});
