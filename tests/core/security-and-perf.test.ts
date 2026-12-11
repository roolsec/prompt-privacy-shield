import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_MAX_INPUT_LENGTH,
  MAX_CUSTOM_TERMS,
  MAX_CUSTOM_TERM_LENGTH,
  type DetectionCandidate,
  detectPrivacyMatches,
  redactText,
  resolveOverlaps,
} from "../../src/core/index.js";

describe("core security invariants and adversarial performance bounds", () => {
  it("fails closed with RangeError when input exceeds DoS bounds", () => {
    assert.throws(
      () => detectPrivacyMatches("a".repeat(1001), { maxInputLength: 1000 }),
      RangeError
    );
    assert.throws(
      () => detectPrivacyMatches("a".repeat(DEFAULT_MAX_INPUT_LENGTH + 1)),
      RangeError
    );
    assert.throws(
      () =>
        detectPrivacyMatches("hello", {
          customTerms: new Array(MAX_CUSTOM_TERMS + 1).fill({
            term: "term",
            category: "OTHER",
          }),
        }),
      RangeError
    );
    assert.throws(
      () =>
        detectPrivacyMatches("hello", {
          customTerms: [
            { term: "x".repeat(MAX_CUSTOM_TERM_LENGTH + 1), category: "OTHER" },
          ],
        }),
      RangeError
    );
    assert.throws(
      () => detectPrivacyMatches("hello", { maxInputLength: 0 }),
      RangeError
    );
    assert.throws(
      () => detectPrivacyMatches("hello", { maxInputLength: Number.NaN }),
      RangeError
    );
    assert.throws(
      () => detectPrivacyMatches(123 as unknown as string),
      TypeError
    );
  });

  it("handles unclosed PEM blocks and long adversarial repetition in linear time (< 50 ms)", () => {
    redactText(
      "Warmup Claire Bernard claire@example.com +1-555-234-5678 sk-proj-TestSyntheticKey000000000001 10.0.0.1 742 Evergreen St, Austin, TX 78701"
    );

    const unclosedPem = `-----BEGIN PRIVATE KEY-----\n${"A".repeat(120_000)}\n`;
    const repeatedUrls = `${"https://sub.example.com/path/".repeat(200)} end.`;
    const noisyLatinWords = `${"Thomas ".repeat(5000)}end`;
    const kvFiller = `${"key=".repeat(4000)}${"value ".repeat(2000)}`;

    for (const sample of [unclosedPem, repeatedUrls, noisyLatinWords, kvFiller]) {
      const cpuStart = process.cpuUsage();
      const result = detectPrivacyMatches(sample);
      const delta = process.cpuUsage(cpuStart);
      const cpuMs = (delta.user + delta.system) / 1000;

      assert.ok(Array.isArray(result));
      assert.ok(
        cpuMs < 50,
        `Expected adversarial sample (len=${sample.length}) < 50ms CPU, took ${cpuMs.toFixed(2)}ms`
      );
    }
  });

  it("completes 100 KB realistic mixed prompt redaction well within latency budget", () => {
    redactText(
      "Warmup Claire Bernard claire@example.com +1-555-234-5678 sk-proj-TestSyntheticKey000000000001 10.0.0.1 742 Evergreen St, Austin, TX 78701"
    );

    const chunk =
      "Contact Claire Bernard at claire.bernard@example.com or +1-555-234-5678, " +
      "token sk-proj-TestSyntheticKey000000000001, server 10.20.30.40, address 742 Evergreen St, Austin, TX 78701.\n";
    const payload = chunk.repeat(Math.floor(100_000 / chunk.length));

    const cpuStart = process.cpuUsage();
    const { maskedText, entries } = redactText(payload);
    const delta = process.cpuUsage(cpuStart);
    const cpuMs = (delta.user + delta.system) / 1000;

    assert.ok(entries.length > 0);
    assert.equal(maskedText.includes("claire.bernard@example.com"), false);
    assert.ok(cpuMs < 100, `Expected 100KB redact < 100ms CPU, took ${cpuMs.toFixed(2)}ms`);
  });

  it("resolves 10,000 non-overlapping reverse-priority candidates in O(n log n) (< 50 ms)", () => {
    const count = 10_000;
    const candidates: DetectionCandidate[] = new Array(count);
    for (let i = 0; i < count; i += 1) {
      candidates[i] = {
        start: i * 2,
        end: i * 2 + 1,
        category: "KEY",
        value: "x",
        priority: i,
        rule: "test.perf",
      };
    }

    // Full-size warm-up so the measurement excludes cold JIT compilation.
    resolveOverlaps(candidates);

    const cpuStart = process.cpuUsage();
    const resolved = resolveOverlaps(candidates);
    const delta = process.cpuUsage(cpuStart);
    const cpuMs = (delta.user + delta.system) / 1000;

    assert.equal(resolved.length, count);
    for (let i = 0; i < count; i += 1) {
      assert.equal(resolved[i]?.start, i * 2);
    }
    assert.ok(cpuMs < 50, `Expected resolveOverlaps(10k) < 50ms CPU, took ${cpuMs.toFixed(2)}ms`);
  });
});
