import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { detectPrivacyMatches } from "../../src/core/index.js";

describe("core network, financial, and contact detection", () => {
  it("handles IPv4, entire 127.0.0.0/8 loopback range, RFC 4291 IPv6, MAC, and ASN", () => {
    const text = [
      "Prod IP: 192.168.10.25. Backup: 10.0.5.12",
      "OID 1.3.6.1.4.1 version 2.4.8.16",
      "Localhost: 127.0.0.1 and 127.0.1.5 and 0.0.0.0 and ::1 and 0:0::1",
      "IPv6 A: 2001:db8::1, B: fe80::1%eth0, C: ::ffff:192.0.2.128, D: fe80::",
      "Bad IPv6: 12:34:56 and 2001:::1",
      "MAC: 00:1A:2B:3C:4D:5E",
      "Network AS13335 and ASN: 64512",
    ].join("\n");

    const defaultMatches = detectPrivacyMatches(text);
    const byVal = new Map(defaultMatches.map((m) => [m.value, m.category]));

    assert.equal(byVal.get("192.168.10.25"), "IPV4");
    assert.equal(byVal.get("10.0.5.12"), "IPV4");
    assert.equal(byVal.has("1.3.6.1"), false);
    assert.equal(byVal.has("127.0.0.1"), false);
    assert.equal(byVal.has("127.0.1.5"), false);
    assert.equal(byVal.has("0.0.0.0"), false);
    assert.equal(byVal.has("::1"), false);
    assert.equal(byVal.has("0:0::1"), false);
    assert.equal(byVal.get("2001:db8::1"), "IPV6");
    assert.equal(byVal.get("fe80::1%eth0"), "IPV6");
    assert.equal(byVal.get("::ffff:192.0.2.128"), "IPV6");
    assert.equal(byVal.get("fe80::"), "IPV6");
    assert.equal(byVal.has("12:34:56"), false);
    assert.equal(byVal.has("2001:::1"), false);
    assert.equal(byVal.get("00:1A:2B:3C:4D:5E"), "MAC");
    assert.equal(byVal.get("AS13335"), "ASN");
    assert.equal(byVal.get("ASN: 64512"), "ASN");

    const withLocal = detectPrivacyMatches("Loopback 127.0.1.5 and ::1", {
      ignoreLocalhostIps: false,
    });
    assert.deepEqual(
      withLocal.map((m) => [m.category, m.value]),
      [
        ["IPV4", "127.0.1.5"],
        ["IPV6", "::1"],
      ]
    );
  });

  it("masks Punycode TLDs, IDN domains, IP URLs, and multi-scheme URIs", () => {
    const text = [
      "Visit https://docs.acme.internal/wiki/Foo_(bar).",
      "IDN URL: https://приклад.укр/панель?x=1",
      "Punycode: example.xn--p1ai and www.münchen.de and münchen.de",
      "Internal IP URL: http://192.168.1.50:8080/admin",
      "Local API: http://127.0.0.1:11434/api/generate",
      "Creds Local: http://admin:LocalPass99@127.0.0.1:8080/admin",
      "DB: postgres://app:p@ss:word@db.internal:5432/prod",
      "DATABASE_URL=postgres://admin:SuperSecret99@postgres:5432/mydb",
      "Redis: redis://:MyRedisPass99@redis:6379/0",
      "No creds single-label: http://docs/guide",
      "JDBC: jdbc:postgresql://db.corp.local:5432/analytics",
      "Examples: example.com www.example.org https://example.net/docs https://example.test/api localhost.localdomain",
      "Example with creds: https://admin:Secret99@example.com/admin",
      "Code props: user.name window.top file.info deploy.sh",
    ].join("\n");

    const matches = detectPrivacyMatches(text);
    const byVal = new Map(matches.map((m) => [m.value, m.category]));

    assert.equal(byVal.get("https://docs.acme.internal/wiki/Foo_(bar)"), "URL");
    assert.equal(byVal.get("https://приклад.укр/панель?x=1"), "URL");
    assert.equal(byVal.get("example.xn--p1ai"), "DOMAIN");
    assert.equal(byVal.get("www.münchen.de"), "DOMAIN");
    assert.equal(byVal.get("münchen.de"), "DOMAIN");
    assert.equal(byVal.get("http://192.168.1.50:8080/admin"), "URL");
    assert.equal(byVal.has("http://127.0.0.1:11434/api/generate"), false);
    assert.equal(byVal.get("http://admin:LocalPass99@127.0.0.1:8080/admin"), "URL");
    assert.equal(byVal.get("postgres://app:p@ss:word@db.internal:5432/prod"), "URL");
    assert.equal(byVal.get("postgres://admin:SuperSecret99@postgres:5432/mydb"), "URL");
    assert.equal(byVal.get("redis://:MyRedisPass99@redis:6379/0"), "URL");
    assert.equal(byVal.has("http://docs/guide"), false);
    assert.equal(byVal.get("jdbc:postgresql://db.corp.local:5432/analytics"), "URL");
    assert.equal(byVal.get("https://admin:Secret99@example.com/admin"), "URL");

    assert.equal(byVal.has("example.com"), false);
    assert.equal(byVal.has("www.example.org"), false);
    assert.equal(byVal.has("https://example.net/docs"), false);
    assert.equal(byVal.has("https://example.test/api"), false);
    assert.equal(byVal.has("localhost.localdomain"), false);

    assert.equal(byVal.has("user.name"), false);
    assert.equal(byVal.has("window.top"), false);
    assert.equal(byVal.has("file.info"), false);
    assert.equal(byVal.has("deploy.sh"), false);
  });

  it("detects Luhn-valid cards (Visa/Amex/Diners/contiguous), IDN emails, and bounded phones", () => {
    const text = [
      "Visa: 4242-4242-4242-4242.",
      "Amex: 3400-000000-00009",
      "Diners: 3050-000000-0003",
      "Contiguous: 4000000000000002",
      "Bad Luhn: 4000-0000-0000-0003",
      "Email ASCII: claire.bernard+dev@sub.example.co.uk",
      "Email IDN: ivan@приклад.укр",
      "Phone INT: +380 (50) 123-45-67 and +1-555-234-5678",
      "Phone Labeled: Телефон: 8 916 555-12-34",
      "Non-phone identifier: user0501234567 and 2026-12-03",
    ].join("\n");

    const matches = detectPrivacyMatches(text);
    const byVal = new Map(matches.map((m) => [m.value, m.category]));

    assert.equal(byVal.get("4242-4242-4242-4242"), "CARD");
    assert.equal(byVal.get("3400-000000-00009"), "CARD");
    assert.equal(byVal.get("3050-000000-0003"), "CARD");
    assert.equal(byVal.get("4000000000000002"), "CARD");
    assert.equal(byVal.has("4000-0000-0000-0003"), false);

    assert.equal(byVal.get("claire.bernard+dev@sub.example.co.uk"), "EMAIL");
    assert.equal(byVal.get("ivan@приклад.укр"), "EMAIL");

    assert.equal(byVal.get("+380 (50) 123-45-67"), "PHONE");
    assert.equal(byVal.get("+1-555-234-5678"), "PHONE");
    assert.equal(byVal.get("8 916 555-12-34"), "PHONE");
    assert.equal(byVal.has("user0501234567"), false);
    assert.equal(byVal.has("2026-12-03"), false);
  });

  it("does not match truncated EMAIL local parts immediately after %", () => {
    const oversizedWithPercent = `prefix%${"a".repeat(64)}@company.org`;
    const matches = detectPrivacyMatches(oversizedWithPercent);
    assert.equal(matches.some((m) => m.category === "EMAIL"), false);
  });
});
