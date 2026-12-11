import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { detectPrivacyMatches, redactText } from "../../src/core/index.js";

describe("core secret and credential detection", () => {
  it("masks known provider tokens, Bearer auth, Basic auth, and JWTs", () => {
    const text = [
      "OpenAI: sk-proj-TestSyntheticKey000000000001",
      "Anthropic: sk-ant-api03-SyntheticAnthropicKey00000000",
      "GitHub: ghp_TestSyntheticGitHubToken00000000001",
      "FineGitHub: github_pat_SyntheticFineGrainedToken0000000001",
      "AWS: AKIA0000000000SYNTH1",
      "Google: AIza000000000000000000000000000000SYNTH",
      "Slack: " + "xoxb-" + "0000000000-0000000000-SyntheticTestToken",
      "Stripe: rk_test_00000000000000000001",
      "Telegram: 123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghi",
      "JWT: eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ0ZXN0In0.SyntheticSigValue1234",
      "Authorization: Bearer abcdefghij1234567890",
      "Authorization: Basic dXNlcjpzZWNyZXRwYXNz",
    ].join("\n");

    const { maskedText, entries } = redactText(text);
    assert.equal(entries.length, 12);
    assert.equal(maskedText.includes("sk-proj-"), false);
    assert.equal(maskedText.includes("Authorization: Bearer MASK-KEY-"), true);
    assert.equal(maskedText.includes("Authorization: Basic MASK-PASS-"), true);
    assert.equal(maskedText.includes("ghp_"), false);
    assert.equal(maskedText.includes("AKIA"), false);
    assert.equal(maskedText.includes("eyJhbGciOiJIUzI1NiJ9"), false);
  });

  it("supports env var suffixes while rejecting non-secret metadata keys", () => {
    const text = [
      "OPENAI_API_KEY_PROD=custom_secret_prod_998877",
      "DB_PASSWORD_OLD=LegacyPass!99",
      "OPENAI_API_KEY_LENGTH=64",
      "PASSWORD_MIN_LENGTH=12",
      "TOKEN_TTL=3600",
      "API_KEY_HEADER=X-Api-Key",
      "API_KEY_FILE=/run/secrets/api_key",
      "bypass=true",
      "compass=north123",
    ].join("\n");

    const matches = detectPrivacyMatches(text);
    const values = matches.map((m) => m.value);
    assert.deepEqual(values, ["custom_secret_prod_998877", "LegacyPass!99"]);
  });

  it("handles internal quotes, quoted edge whitespace, compact JSON, and CLI long flags", () => {
    const text = [
      "password=p@s'word123456",
      'api_key=" spaced_secret_987654 "',
      '{"clientSecret":"CompactJsonSecret_123"}',
      "cli --password=FlagSecretValue!42 --api-key FlagKeyValue_9988 -p 2222",
    ].join("\n");

    const matches = detectPrivacyMatches(text);
    const byVal = new Map(matches.map((m) => [m.value, m]));

    assert.ok(byVal.has("p@s'word123456"));
    assert.ok(byVal.has("spaced_secret_987654"));
    assert.ok(byVal.has("CompactJsonSecret_123"));
    assert.ok(byVal.has("FlagSecretValue!42"));
    assert.ok(byVal.has("FlagKeyValue_9988"));
    assert.equal(byVal.has("2222"), false);

    // Ensure trimmed quotes leave surrounding quotation marks outside masked span.
    const { maskedText } = redactText('api_key=" spaced_secret_987654 "');
    assert.match(maskedText, /^api_key=" MASK-KEY-[A-Z2-7]{12} "$/);
  });

  it("masks PEM and PGP private key blocks and avoids false positives on placeholders or prose idioms", () => {
    const pem = [
      "-----BEGIN OPENSSH PRIVATE KEY-----",
      "b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQ==",
      "-----END OPENSSH PRIVATE KEY-----",
    ].join("\n");

    const pgp = [
      "-----BEGIN PGP PRIVATE KEY BLOCK-----",
      "lQOYBGSyntheticBlockBody==",
      "-----END PGP PRIVATE KEY BLOCK-----",
    ].join("\n");

    const safe = [
      "The secret is patience and practice.",
      "My password is expired and missing.",
      '{"password": "${DB_PASSWORD}", "api_key": "changeme", "token": "<YOUR_TOKEN>"}',
    ].join("\n");

    const pemMatches = detectPrivacyMatches(`${pem}\n${pgp}`);
    assert.equal(pemMatches.length, 2);
    assert.equal(pemMatches[0]?.category, "PRIVKEY");
    assert.equal(pemMatches[1]?.category, "PRIVKEY");

    assert.equal(detectPrivacyMatches(safe).length, 0);
  });

  it("detects multilingual secret descriptions without zh category collisions", () => {
    const text = [
      "My password is TestPass987! and my api key: keyVal_12345678",
      "Мій пароль від пошти — MyCyrPass!22",
      "密钥: zh_secret_key_889900",
      "密码是: zh_pass_val_4455",
      "Mot de passe: FrenchPass!77",
      "Contraseña: SpanishPass!88",
    ].join("\n");

    const matches = detectPrivacyMatches(text);
    const byVal = new Map(matches.map((m) => [m.value, m.category]));
    assert.equal(byVal.get("TestPass987!"), "PASS");
    assert.equal(byVal.get("keyVal_12345678"), "KEY");
    assert.equal(byVal.get("MyCyrPass!22"), "PASS");
    assert.equal(byVal.get("zh_secret_key_889900"), "KEY");
    assert.equal(byVal.get("zh_pass_val_4455"), "PASS");
    assert.equal(byVal.get("FrenchPass!77"), "PASS");
    assert.equal(byVal.get("SpanishPass!88"), "PASS");
  });

  it("masks only innermost PEM blocks when unclosed BEGIN or stray END markers are present", () => {
    const text = [
      "Check header -----BEGIN PRIVATE KEY----- before token MASK-KEY-ABCDEF234567",
      "-----BEGIN OPENSSH PRIVATE KEY-----",
      "b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQ==",
      "-----END OPENSSH PRIVATE KEY-----",
      "-----BEGIN PRIVATE KEY-----",
      "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQ==",
      "-----END PRIVATE KEY-----",
      "Stray -----END PRIVATE KEY-----",
    ].join("\n");

    const privkeyMatches = detectPrivacyMatches(text).filter((m) => m.category === "PRIVKEY");
    assert.equal(privkeyMatches.length, 2);
    assert.equal(privkeyMatches[0]?.value.startsWith("-----BEGIN OPENSSH PRIVATE KEY-----"), true);
    assert.equal(privkeyMatches[1]?.value.startsWith("-----BEGIN PRIVATE KEY-----"), true);
    assert.equal(privkeyMatches[1]?.value.endsWith("-----END PRIVATE KEY-----"), true);

    const { maskedText } = redactText(text);
    assert.equal(maskedText.includes("b3BlbnNzaC1rZXktdjE"), false);
    assert.equal(maskedText.includes("MIIEvQIBADANBgkqhkiG"), false);
    assert.equal(maskedText.includes("MASK-KEY-ABCDEF234567"), true);
    assert.equal(maskedText.includes("Stray -----END PRIVATE KEY"), true);
  });

  it("splits and masks PGP private key blocks containing an embedded MASK-* token", () => {
    const pgpWithToken = [
      "-----BEGIN PGP PRIVATE KEY BLOCK-----",
      "Comment: MASK-EMAIL-ABCDEF234567",
      "lQOYBGSyntheticBlockBody==",
      "-----END PGP PRIVATE KEY BLOCK-----",
    ].join("\n");

    const { maskedText, entries } = redactText(pgpWithToken);
    assert.equal(entries.some((e) => e.category === "PRIVKEY"), true);
    assert.equal(maskedText.includes("lQOYBGSyntheticBlockBody=="), false);
    assert.equal(maskedText.includes("MASK-EMAIL-ABCDEF234567"), true);
  });

  it("masks structured secrets above 300 chars while capping prose secrets", () => {
    const longTokenUnquoted = `FwoGZXIvYXdzE${"A".repeat(587)}`;
    const longTokenQuoted = `IQoJb3JpZ2luX2Vj${"B".repeat(585)}`;
    const longCliToken = `cliTok_${"C".repeat(593)}`;
    const longProseSecret = `ProseSecret_${"D".repeat(320)}`;

    const text = [
      `AWS_SESSION_TOKEN=${longTokenUnquoted}`,
      `AWS_SESSION_TOKEN="${longTokenQuoted}"`,
      `tool --token ${longCliToken}`,
      `My password is ${longProseSecret}`,
    ].join("\n");

    const matches = detectPrivacyMatches(text);
    const values = new Set(matches.map((m) => m.value));
    assert.equal(values.has(longTokenUnquoted), true);
    assert.equal(values.has(longTokenQuoted), true);
    assert.equal(values.has(longCliToken), true);
    assert.equal(values.has(longProseSecret), false);
  });

  it("masks unknown custom-scheme secret values while leaving known URI schemes to URL detection", () => {
    const text = [
      "API_KEY=customproto://secret12345",
      "API_KEY=https://docs.example.com/auth",
    ].join("\n");

    const matches = detectPrivacyMatches(text);
    const customMatch = matches.find((m) => m.value === "customproto://secret12345");
    assert.ok(customMatch);
    assert.equal(customMatch.category, "KEY");

    const httpsKeyMatch = matches.find(
      (m) => m.category === "KEY" && m.value.includes("https://docs.example.com")
    );
    assert.equal(httpsKeyMatch, undefined);
  });

  it("does not false-positive BASIC_AUTH_RE on plain single-case prose words >= 12 chars", () => {
    const prose = "Basic authentication, basic configuration, and basic documentation.";
    assert.equal(detectPrivacyMatches(prose).length, 0);

    const authHeader = "Authorization: Basic dXNlcjpwYXNz";
    const matches = detectPrivacyMatches(authHeader);
    assert.equal(matches.length, 1);
    assert.equal(matches[0]?.category, "PASS");
    assert.equal(matches[0]?.value, "dXNlcjpwYXNz");
  });

  it("rejects oversized unquoted structured secrets above MAX_STRUCTURED_SECRET_LEN", () => {
    const oversized = `API_KEY=${"A".repeat(5000)}`;
    assert.equal(detectPrivacyMatches(oversized).length, 0);
  });

  it("detects pincode, puk, and 3-4 digit cvv/cvc codes", () => {
    const matches = detectPrivacyMatches(
      "pincode: 4321, puk: 87654321, cvv: 123, cvc2=9876, cid: 123"
    );
    assert.deepEqual(
      matches.map((m) => [m.category, m.value]),
      [
        ["PASS", "4321"],
        ["PASS", "87654321"],
        ["CARD", "123"],
        ["CARD", "9876"],
      ]
    );
  });
});
