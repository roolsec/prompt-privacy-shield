import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_MAX_INPUT_LENGTH,
  MAX_CUSTOM_TERMS,
  MAX_CUSTOM_TERM_LENGTH,
} from "../../src/core/index.js";
import type {
  ContentConfig,
  ExtensionSettings,
  RedactTextResponse,
  UnmaskTextResponse,
  UnmaskTokensResponse,
  VaultRecord,
  VaultScopeSummary,
} from "../../src/extension/background/protocol.js";
import { createBackgroundController } from "../../src/extension/background/router.js";
import type { TrustedSenderInfo } from "../../src/extension/background/scope.js";
import {
  DEFAULT_EXTENSION_SETTINGS,
  SETTINGS_STORAGE_KEY,
  normalizeSettings,
} from "../../src/extension/background/settings.js";
import {
  VAULT_STORAGE_KEY,
  VaultManager,
  type StorageAreaLike,
} from "../../src/extension/background/vault.js";

function createMemoryStorage(): StorageAreaLike & { dump(): Record<string, unknown> } {
  const store = new Map<string, unknown>();
  return {
    async get(key: string) {
      return store.has(key) ? { [key]: structuredClone(store.get(key)) } : {};
    },
    async set(items: Record<string, unknown>) {
      for (const [key, val] of Object.entries(items)) {
        store.set(key, structuredClone(val));
      }
    },
    async remove(key: string) {
      store.delete(key);
    },
    dump() {
      return Object.fromEntries(store.entries());
    },
  };
}

const EXT_ID = "pps-test-extension-id";

const UI_SENDER: TrustedSenderInfo = {
  id: EXT_ID,
  url: `chrome-extension://${EXT_ID}/ui/sidepanel.html`,
};

const CHAT_A_SENDER: TrustedSenderInfo = {
  id: EXT_ID,
  origin: "https://chat.example.com",
  url: "https://chat.example.com/c/chat-a",
  tab: { id: 10, url: "https://chat.example.com/c/chat-a" },
};

const CHAT_B_SENDER: TrustedSenderInfo = {
  id: EXT_ID,
  origin: "https://chat.example.com",
  url: "https://chat.example.com/c/chat-b",
  tab: { id: 11, url: "https://chat.example.com/c/chat-b" },
};

const CLAUDE_SENDER: TrustedSenderInfo = {
  id: EXT_ID,
  origin: "https://other.example.org",
  url: "https://other.example.org/chat/123",
  tab: { id: 12, url: "https://other.example.org/chat/123" },
};

describe("background settings, scope isolation, vault storage, and privileges", () => {
  it("normalizes settings fail-closed with secure defaults", () => {
    assert.equal(DEFAULT_EXTENSION_SETTINGS.scopeMode, "dialog");
    assert.equal(DEFAULT_EXTENSION_SETTINGS.vaultStorageMode, "local");
    assert.equal(DEFAULT_EXTENSION_SETTINGS.directDomUnmask, true);
    assert.equal(DEFAULT_EXTENSION_SETTINGS.unmaskInSandboxes, false);
    assert.equal(DEFAULT_EXTENSION_SETTINGS.sendAction, "auto");
    assert.equal(DEFAULT_EXTENSION_SETTINGS.tokenLength, 12);

    const normalized = normalizeSettings({
      sendAction: "invalid",
      scopeMode: "invalid",
      vaultStorageMode: "disk",
      directDomUnmask: "yes",
      pauseSeconds: 99999,
      tokenLength: 2,
      locale: "uk-UA",
      disabledCategories: ["EMAIL", "NOT_A_CAT", "EMAIL"],
      customTerms: [
        { term: "  Acme Corp  ", category: "OTHER" },
        { term: "Acme Corp", category: "OTHER" },
        { term: "", category: "OTHER" },
        { term: "x".repeat(MAX_CUSTOM_TERM_LENGTH + 1), category: "OTHER" },
        ...Array.from({ length: MAX_CUSTOM_TERMS + 20 }, (_, i) => ({
          term: `term-${i}`,
          category: "OTHER",
        })),
      ],
    });

    assert.equal(normalized.sendAction, "auto");
    assert.equal(normalized.scopeMode, "dialog");
    assert.equal(normalized.vaultStorageMode, "local");
    assert.equal(normalized.directDomUnmask, true);
    assert.equal(normalized.pauseSeconds, 3600);
    assert.equal(normalized.tokenLength, 6);
    assert.equal(normalized.locale, "en");
    assert.deepEqual(normalized.disabledCategories, ["EMAIL"]);
    assert.equal(normalized.customTerms.length, MAX_CUSTOM_TERMS);

    assert.equal(normalizeSettings({ tokenLength: 50 }).tokenLength, 20);
  });

  it("enforces dialog scope isolation, token reuse, and rejects cross-origin SPA pageUrl spoofing", async () => {
    const local = createMemoryStorage();
    const session = createMemoryStorage();
    const controller = createBackgroundController({
      extensionId: EXT_ID,
      localStorage: local,
      sessionStorage: session,
    });

    await controller.initializeDefaultSettings("ru-RU");
    const settingsRes = await controller.handleMessage({ type: "SETTINGS_GET" }, UI_SENDER);
    assert.equal(settingsRes.ok, true);
    assert.equal((settingsRes.data as ExtensionSettings).locale, "ru");

    const r1 = await controller.handleMessage(
      { type: "REDACT_TEXT", text: "Key: sk-proj-TestSyntheticKey000000000001" },
      CHAT_A_SENDER
    );
    assert.equal(r1.ok, true);
    const data1 = r1.data as RedactTextResponse;
    assert.equal(data1.scopeKey, "dialog:https://chat.example.com::/c/chat-a");
    assert.equal(data1.matchCount, 1);

    // Same secret in same dialog reuses identical token.
    const r1Again = await controller.handleMessage(
      { type: "REDACT_TEXT", text: "Reuse sk-proj-TestSyntheticKey000000000001" },
      CHAT_A_SENDER
    );
    assert.equal(r1Again.ok, true);
    assert.equal(
      (r1Again.data as RedactTextResponse).maskedText.replace("Reuse ", ""),
      data1.maskedText.replace("Key: ", "")
    );

    // Different dialog on same site gets a different scope & token.
    const r2 = await controller.handleMessage(
      { type: "REDACT_TEXT", text: "Key: sk-proj-TestSyntheticKey000000000001" },
      CHAT_B_SENDER
    );
    assert.equal(r2.ok, true);
    const data2 = r2.data as RedactTextResponse;
    assert.equal(data2.scopeKey, "dialog:https://chat.example.com::/c/chat-b");
    assert.notEqual(data2.maskedText, data1.maskedText);

    // Cross-origin pageUrl spoofing must be ignored in favor of trusted sender origin/path.
    const spoofed = await controller.handleMessage(
      {
        type: "REDACT_TEXT",
        text: "Email: alice@example.com",
        pageUrl: "https://other.example.org/chat/123",
      },
      CHAT_A_SENDER
    );
    assert.equal(spoofed.ok, true);
    assert.equal(
      (spoofed.data as RedactTextResponse).scopeKey,
      "dialog:https://chat.example.com::/c/chat-a"
    );

    // Vault data stays in local storage by default.
    assert.ok(local.dump()[VAULT_STORAGE_KEY]);
    assert.equal(session.dump()[VAULT_STORAGE_KEY], undefined);
    assert.ok(local.dump()[SETTINGS_STORAGE_KEY]);
  });

  it("enforces privilege separation between content scripts and extension UI pages", async () => {
    const local = createMemoryStorage();
    const session = createMemoryStorage();
    const controller = createBackgroundController({
      extensionId: EXT_ID,
      localStorage: local,
      sessionStorage: session,
    });

    // Foreign extension ID and untrusted origin must fail closed.
    const foreign = await controller.handleMessage(
      { type: "GET_CONTENT_CONFIG" },
      { id: "other-ext", origin: "https://chat.example.com" }
    );
    assert.equal(foreign.ok, false);

    const nullOrigin = await controller.handleMessage(
      { type: "GET_CONTENT_CONFIG" },
      { id: EXT_ID, origin: "null" }
    );
    assert.equal(nullOrigin.ok, false);

    // Content script cannot read/modify settings or manage vault scopes.
    for (const forbidden of [
      { type: "SETTINGS_GET" },
      { type: "SETTINGS_UPDATE", patch: { scopeMode: "global" } },
      { type: "VAULT_LIST_SCOPES" },
      { type: "VAULT_GET_SCOPE", scopeKey: "dialog:https://chat.example.com::/c/chat-a" },
      { type: "VAULT_CLEAR_ALL" },
    ]) {
      const res = await controller.handleMessage(forbidden, CHAT_A_SENDER);
      assert.equal(res.ok, false);
    }

    const cfgRes = await controller.handleMessage(
      { type: "GET_CONTENT_CONFIG" },
      CHAT_A_SENDER
    );
    assert.equal(cfgRes.ok, true);
    assert.equal((cfgRes.data as ContentConfig).directDomUnmask, true);

    const redRes = await controller.handleMessage(
      { type: "REDACT_TEXT", text: "alice@example.com" },
      CHAT_A_SENDER
    );
    assert.equal(redRes.ok, true);
    const masked = (redRes.data as RedactTextResponse).maskedText;

    // Content unmasking works strictly within the sender's own trusted scope.
    const allowedUnmask = await controller.handleMessage(
      { type: "CONTENT_UNMASK_TEXT", text: masked },
      CHAT_A_SENDER
    );
    assert.equal(allowedUnmask.ok, true);
    assert.equal((allowedUnmask.data as UnmaskTextResponse).unmaskedText, "alice@example.com");

    // Sidepanel / extension UI can restore locally for inspection.
    const uiUnmask = await controller.handleMessage(
      {
        type: "VAULT_UNMASK_TEXT",
        scopeKey: "dialog:https://chat.example.com::/c/chat-a",
        text: masked,
      },
      UI_SENDER
    );
    assert.equal(uiUnmask.ok, true);
    assert.equal((uiUnmask.data as UnmaskTextResponse).unmaskedText, "alice@example.com");

    const otherSiteUnmask = await controller.handleMessage(
      { type: "CONTENT_UNMASK_TEXT", text: masked },
      CLAUDE_SENDER
    );
    assert.equal(otherSiteUnmask.ok, true);
    assert.equal((otherSiteUnmask.data as UnmaskTextResponse).unmaskedText, masked);

    const pem = "-----BEGIN PRIVATE KEY-----\nLINE1\nLINE2\n-----END PRIVATE KEY-----";
    const multiRed = await controller.handleMessage(
      { type: "REDACT_TEXT", text: `${pem}\nbob@example.com` },
      CHAT_A_SENDER
    );
    assert.equal(multiRed.ok, true);
    const [pemToken, bobToken] = (multiRed.data as RedactTextResponse).maskedText.split("\n");
    assert.ok(pemToken && bobToken);

    const batchUnmask = await controller.handleMessage(
      { type: "CONTENT_UNMASK_TOKENS", tokens: [pemToken, bobToken] },
      CHAT_A_SENDER
    );
    assert.equal(batchUnmask.ok, true);
    const batchValues = (batchUnmask.data as UnmaskTokensResponse).values;
    assert.equal(batchValues[pemToken], pem);
    assert.equal(batchValues[bobToken], "bob@example.com");

    const otherBatchUnmask = await controller.handleMessage(
      { type: "CONTENT_UNMASK_TOKENS", tokens: [pemToken, bobToken] },
      CLAUDE_SENDER
    );
    assert.equal(otherBatchUnmask.ok, true);
    assert.deepEqual((otherBatchUnmask.data as UnmaskTokensResponse).values, {});
  });

  it("migrates vault cleanly between session and local storage and serializes concurrent writes", async () => {
    const local = createMemoryStorage();
    const session = createMemoryStorage();
    const controller = createBackgroundController({
      extensionId: EXT_ID,
      localStorage: local,
      sessionStorage: session,
    });

    await Promise.all([
      controller.handleMessage(
        { type: "REDACT_TEXT", text: "Email1: one@example.com" },
        CHAT_A_SENDER
      ),
      controller.handleMessage(
        { type: "REDACT_TEXT", text: "Email2: two@example.com" },
        CHAT_A_SENDER
      ),
    ]);

    const entriesRes = await controller.handleMessage(
      { type: "VAULT_GET_SCOPE", scopeKey: "dialog:https://chat.example.com::/c/chat-a" },
      UI_SENDER
    );
    assert.equal(entriesRes.ok, true);
    assert.equal((entriesRes.data as VaultRecord[]).length, 2);

    // Switch local -> session: records move to session and disk key is wiped.
    await controller.handleMessage(
      { type: "SETTINGS_UPDATE", patch: { vaultStorageMode: "session" } },
      UI_SENDER
    );
    assert.equal(local.dump()[VAULT_STORAGE_KEY], undefined);
    assert.ok(session.dump()[VAULT_STORAGE_KEY]);

    const scopesSession = await controller.handleMessage({ type: "VAULT_LIST_SCOPES" }, UI_SENDER);
    assert.equal(scopesSession.ok, true);
    assert.equal((scopesSession.data as VaultScopeSummary[])[0]?.entryCount, 2);

    // Switch session -> local: records move back to local and session key is removed.
    await controller.handleMessage(
      { type: "SETTINGS_UPDATE", patch: { vaultStorageMode: "local" } },
      UI_SENDER
    );
    assert.equal(session.dump()[VAULT_STORAGE_KEY], undefined);
    assert.ok(local.dump()[VAULT_STORAGE_KEY]);
  });

  it("supports VAULT_RESOLVE_SCOPE for UI senders with privilege checks", async () => {
    const local = createMemoryStorage();
    const session = createMemoryStorage();
    const controller = createBackgroundController({
      extensionId: EXT_ID,
      localStorage: local,
      sessionStorage: session,
    });

    const resolved = await controller.handleMessage(
      { type: "VAULT_RESOLVE_SCOPE", url: "https://chat.example.com/c/chat-a", tabId: 10 },
      UI_SENDER
    );
    assert.equal(resolved.ok, true);
    assert.deepEqual(resolved.data, { scopeKey: "dialog:https://chat.example.com::/c/chat-a" });

    const resolveFromContent = await controller.handleMessage(
      { type: "VAULT_RESOLVE_SCOPE", url: "https://chat.example.com/c/chat-a", tabId: 101 },
      CHAT_A_SENDER
    );
    assert.equal(resolveFromContent.ok, false);
  });

  it("supports HUD content actions (REDACT_SELECTION, CONTENT_ADD_EXCLUSION, CONTENT_SET_ENABLED) and vaultCount", async () => {
    const local = createMemoryStorage();
    const session = createMemoryStorage();
    const controller = createBackgroundController({
      extensionId: EXT_ID,
      localStorage: local,
      sessionStorage: session,
    });

    const selRes = await controller.handleMessage(
      {
        type: "REDACT_SELECTION",
        text: "InternalSecretPhrase",
        category: "OTHER",
        addToDictionary: true,
        pageUrl: "https://chat.example.com/c/chat-a",
      },
      CHAT_A_SENDER
    );
    assert.equal(selRes.ok, true);
    assert.match((selRes.data as RedactTextResponse).maskedText, /^MASK-OTHER-[A-Z2-7]{12}$/);

    const exclRes = await controller.handleMessage(
      { type: "CONTENT_ADD_EXCLUSION", value: "example-ignore-val" },
      CHAT_A_SENDER
    );
    assert.equal(exclRes.ok, true);
    assert.ok((exclRes.data as ContentConfig).excludedValues.includes("example-ignore-val"));
    assert.ok(
      (exclRes.data as ContentConfig).customTerms.some(
        (t) => t.term === "InternalSecretPhrase" && t.category === "OTHER"
      )
    );

    const cfgRes = await controller.handleMessage(
      { type: "GET_CONTENT_CONFIG", pageUrl: "https://chat.example.com/c/chat-a" },
      CHAT_A_SENDER
    );
    assert.equal(cfgRes.ok, true);
    assert.equal((cfgRes.data as ContentConfig).vaultCount, 1);

    const maskedToken = (selRes.data as RedactTextResponse).maskedText;
    const cancelRes = await controller.handleMessage(
      {
        type: "CONTENT_CANCEL_MASK",
        token: maskedToken,
        text: `Use ${maskedToken} here`,
        pageUrl: "https://chat.example.com/c/chat-a",
      },
      CHAT_A_SENDER
    );
    assert.equal(cancelRes.ok, true);

    const nameSelRes = await controller.handleMessage(
      {
        type: "REDACT_SELECTION",
        text: "Назар Вовк",
        category: "NAME",
        addToDictionary: true,
        pageUrl: "https://chat.example.com/c/chat-a",
      },
      CHAT_A_SENDER
    );
    assert.equal(nameSelRes.ok, true);
    assert.match((nameSelRes.data as RedactTextResponse).maskedText, /^MASK-NAME-[A-Z2-7]{12}$/);

    const afterNameCfg = await controller.handleMessage(
      { type: "GET_CONTENT_CONFIG", pageUrl: "https://chat.example.com/c/chat-a" },
      CHAT_A_SENDER
    );
    assert.equal(afterNameCfg.ok, true);
    assert.ok(
      (afterNameCfg.data as ContentConfig).customTerms.some(
        (t) => t.term === "Назар Вовк" && t.category === "NAME"
      )
    );

    const redactAfterRes = await controller.handleMessage(
      {
        type: "REDACT_TEXT",
        text: "Привіт, Назар Вовк",
        pageUrl: "https://chat.example.com/c/chat-a",
      },
      CHAT_A_SENDER
    );
    assert.equal(redactAfterRes.ok, true);
    assert.match(
      (redactAfterRes.data as RedactTextResponse).maskedText,
      /^Привіт, MASK-NAME-[A-Z2-7]{12}$/
    );
    assert.deepEqual(cancelRes.data, {
      unmaskedText: "Use InternalSecretPhrase here",
      excludedValue: "InternalSecretPhrase",
      scopeKey: "dialog:https://chat.example.com::/c/chat-a",
    });

    const hudSettingsRes = await controller.handleMessage(
      {
        type: "CONTENT_UPDATE_SETTINGS",
        patch: {
          theme: "dark",
          scopeMode: "global",
          sendAction: "allow",
          enabled: false,
          excludedValues: ["example-ignore-val", "hud-extra-ignore"],
        } as unknown as Partial<ContentConfig>,
      },
      CHAT_A_SENDER
    );
    assert.equal(hudSettingsRes.ok, true);
    assert.equal((hudSettingsRes.data as ContentConfig).theme, "auto");
    assert.equal((hudSettingsRes.data as ContentConfig).scopeMode, "dialog");
    assert.equal((hudSettingsRes.data as ContentConfig).sendAction, "auto");
    assert.equal((hudSettingsRes.data as ContentConfig).enabled, true);
    assert.ok((hudSettingsRes.data as ContentConfig).excludedValues.includes("hud-extra-ignore"));

    const skipRes = await controller.handleMessage(
      {
        type: "REDACT_TEXT",
        text: "alice@example.com and bob@example.com",
        skipValues: ["alice@example.com"],
        pageUrl: "https://chat.example.com/c/chat-a",
      },
      CHAT_A_SENDER
    );
    assert.equal(skipRes.ok, true);
    const skipData = skipRes.data as RedactTextResponse;
    assert.equal(skipData.matchCount, 1);
    assert.ok(skipData.maskedText.includes("alice@example.com"));

    const toggleOff = await controller.handleMessage(
      { type: "CONTENT_SET_ENABLED", enabled: false },
      CHAT_A_SENDER
    );
    assert.equal(toggleOff.ok, true);
    assert.equal((toggleOff.data as ContentConfig).enabled, false);
  });

  it("rejects mutating content requests when origin is disabled or global protection is off", async () => {
    const local = createMemoryStorage();
    const session = createMemoryStorage();
    const controller = createBackgroundController({
      extensionId: EXT_ID,
      localStorage: local,
      sessionStorage: session,
    });

    const disableOriginRes = await controller.handleMessage(
      {
        type: "SETTINGS_UPDATE",
        patch: { disabledOrigins: ["https://chat.example.com"] },
      },
      UI_SENDER
    );
    assert.equal(disableOriginRes.ok, true);

    const blockedRequests: Array<Record<string, unknown>> = [
      { type: "REDACT_TEXT", text: "alice@example.com", pageUrl: "https://chat.example.com/c/chat-a" },
      {
        type: "REDACT_SELECTION",
        text: "secret",
        category: "OTHER",
        addToDictionary: false,
        pageUrl: "https://chat.example.com/c/chat-a",
      },
      {
        type: "CONTENT_CANCEL_MASK",
        token: "MASK-EMAIL-K7M3Q5V2X4P6",
        text: "MASK-EMAIL-K7M3Q5V2X4P6",
        pageUrl: "https://chat.example.com/c/chat-a",
      },
      { type: "CONTENT_ADD_EXCLUSION", value: "alice@example.com" },
      { type: "CONTENT_UPDATE_SETTINGS", patch: { excludedValues: ["alice@example.com"] } },
      { type: "CONTENT_SET_ENABLED", enabled: true },
    ];

    for (const req of blockedRequests) {
      const res = await controller.handleMessage(req, CHAT_A_SENDER);
      assert.equal(res.ok, false, `expected rejection on disabled origin for ${String(req["type"])}`);
    }

    const portOriginRes = await controller.handleMessage(
      {
        type: "REDACT_TEXT",
        text: "alice@example.com",
        pageUrl: "https://chat.example.com:8443/c/chat-a",
      },
      {
        id: EXT_ID,
        origin: "https://chat.example.com:8443",
        url: "https://chat.example.com:8443/c/chat-a",
        tab: { id: 99, url: "https://chat.example.com:8443/c/chat-a" },
      }
    );
    assert.equal(portOriginRes.ok, false);
    if (!portOriginRes.ok) {
      assert.equal(portOriginRes.error, "Protection is disabled");
    }

    const allowedPortOriginRes = await controller.handleMessage(
      {
        type: "REDACT_TEXT",
        text: "alice@example.com",
        pageUrl: "https://allowed.example.com:8443/c/chat-a",
      },
      {
        id: EXT_ID,
        origin: "https://allowed.example.com:8443",
        url: "https://allowed.example.com:8443/c/chat-a",
        tab: { id: 100, url: "https://allowed.example.com:8443/c/chat-a" },
      }
    );
    assert.equal(allowedPortOriginRes.ok, true);

    await controller.handleMessage(
      {
        type: "SETTINGS_UPDATE",
        patch: { disabledOrigins: [], enabled: false },
      },
      UI_SENDER
    );

    for (const req of blockedRequests) {
      const res = await controller.handleMessage(req, CHAT_A_SENDER);
      assert.equal(res.ok, false, `expected rejection when disabled globally for ${String(req["type"])}`);
    }
  });

  it("caches vault reads in memory and stays consistent across mutations and storage migration", async () => {
    const baseLocal = createMemoryStorage();
    const baseSession = createMemoryStorage();
    let localVaultReads = 0;
    let sessionVaultReads = 0;

    const local: StorageAreaLike = {
      async get(key: string) {
        if (key === VAULT_STORAGE_KEY) localVaultReads += 1;
        return baseLocal.get(key);
      },
      set: (items) => baseLocal.set(items),
      remove: (key) => baseLocal.remove(key),
    };
    const session: StorageAreaLike = {
      async get(key: string) {
        if (key === VAULT_STORAGE_KEY) sessionVaultReads += 1;
        return baseSession.get(key);
      },
      set: (items) => baseSession.set(items),
      remove: (key) => baseSession.remove(key),
    };

    const controller = createBackgroundController({
      extensionId: EXT_ID,
      localStorage: local,
      sessionStorage: session,
    });
    await controller.initializeDefaultSettings("en");

    const r1 = await controller.handleMessage(
      { type: "REDACT_TEXT", text: "alice@example.com and bob@example.com" },
      CHAT_A_SENDER
    );
    assert.equal(r1.ok, true);
    const d1 = r1.data as RedactTextResponse;
    assert.equal(localVaultReads, 1);

    const r2 = await controller.handleMessage(
      { type: "REDACT_TEXT", text: "carol@example.com" },
      CHAT_B_SENDER
    );
    assert.equal(r2.ok, true);
    assert.equal(localVaultReads, 1);

    const [firstToken, secondToken] = d1.maskedText.split(" and ");
    assert.ok(firstToken && secondToken);

    // Repeated reads must hit in-memory cache without additional storage.get(VAULT_STORAGE_KEY).
    for (let i = 0; i < 3; i += 1) {
      const getScope = await controller.handleMessage(
        { type: "VAULT_GET_SCOPE", scopeKey: d1.scopeKey },
        UI_SENDER
      );
      assert.equal(getScope.ok, true);
      const records = getScope.data as VaultRecord[];
      assert.equal(records.length, 2);
      // Mutate returned record copy to verify cache isolation.
      if (records[0]) {
        records[0].original = "mutated@example.com";
      }

      const listScopes = await controller.handleMessage(
        { type: "VAULT_LIST_SCOPES" },
        UI_SENDER
      );
      assert.equal(listScopes.ok, true);
      assert.equal((listScopes.data as VaultScopeSummary[]).length, 2);

      const unmaskTokens = await controller.handleMessage(
        { type: "CONTENT_UNMASK_TOKENS", tokens: [firstToken, secondToken] },
        CHAT_A_SENDER
      );
      assert.equal(unmaskTokens.ok, true);
      const tokenValues = Object.values((unmaskTokens.data as UnmaskTokensResponse).values);
      assert.ok(tokenValues.includes("alice@example.com"));
      assert.ok(!tokenValues.includes("mutated@example.com"));
    }
    assert.equal(localVaultReads, 1);

    // Delete single entry, clear one scope, migrate to session, and clear all.
    const delRes = await controller.handleMessage(
      { type: "VAULT_DELETE_ENTRY", scopeKey: d1.scopeKey, token: firstToken },
      UI_SENDER
    );
    assert.equal(delRes.ok, true);
    const afterDel = await controller.handleMessage(
      { type: "VAULT_GET_SCOPE", scopeKey: d1.scopeKey },
      UI_SENDER
    );
    assert.equal(afterDel.ok, true);
    assert.equal((afterDel.data as VaultRecord[]).length, 1);
    assert.equal(localVaultReads, 1);

    const clearScopeRes = await controller.handleMessage(
      { type: "VAULT_CLEAR_SCOPE", scopeKey: d1.scopeKey },
      UI_SENDER
    );
    assert.equal(clearScopeRes.ok, true);
    const scopesAfterClear = await controller.handleMessage(
      { type: "VAULT_LIST_SCOPES" },
      UI_SENDER
    );
    assert.equal(scopesAfterClear.ok, true);
    assert.equal((scopesAfterClear.data as VaultScopeSummary[]).length, 1);
    assert.equal(localVaultReads, 1);

    const migrateRes = await controller.handleMessage(
      { type: "SETTINGS_UPDATE", patch: { vaultStorageMode: "session" } },
      UI_SENDER
    );
    assert.equal(migrateRes.ok, true);
    assert.equal(localVaultReads, 1);
    assert.equal(sessionVaultReads, 1);
    assert.equal(baseLocal.dump()[VAULT_STORAGE_KEY], undefined);

    const sessionScopes = await controller.handleMessage(
      { type: "VAULT_LIST_SCOPES" },
      UI_SENDER
    );
    assert.equal(sessionScopes.ok, true);
    assert.equal((sessionScopes.data as VaultScopeSummary[]).length, 1);
    assert.equal(sessionVaultReads, 1);

    const clearAllRes = await controller.handleMessage(
      { type: "VAULT_CLEAR_ALL" },
      UI_SENDER
    );
    assert.equal(clearAllRes.ok, true);
    assert.equal(baseSession.dump()[VAULT_STORAGE_KEY], undefined);
    const afterClearAll = await controller.handleMessage(
      { type: "VAULT_LIST_SCOPES" },
      UI_SENDER
    );
    assert.equal(afterClearAll.ok, true);
    assert.deepEqual(afterClearAll.data, []);
    assert.equal(sessionVaultReads, 1);
  });

  it("fails closed without deleting existing entries on QuotaExceededError and reports vault stats", async () => {
    const base = createMemoryStorage();
    let maxAllowedScopes = 10;

    const quotaStorage: StorageAreaLike = {
      get: (key) => base.get(key),
      remove: (key) => base.remove(key),
      async set(items) {
        const vault = items[VAULT_STORAGE_KEY] as Record<string, unknown> | undefined;
        if (vault && Object.keys(vault).length > maxAllowedScopes) {
          const err = new Error("Quota exceeded");
          err.name = "QuotaExceededError";
          throw err;
        }
        return base.set(items);
      },
    };

    const sessionBase = createMemoryStorage();
    const sessionQuotaStorage: StorageAreaLike = {
      get: (key) => sessionBase.get(key),
      remove: (key) => sessionBase.remove(key),
      async set() {
        const err = new Error("Quota exceeded");
        err.name = "QuotaExceededError";
        throw err;
      },
    };

    const vault = new VaultManager(quotaStorage, sessionQuotaStorage);

    await vault.upsertEntries("local", "scope:old-1", [
      { token: "MASK-KEY-AAAAAAAAAAAA", original: "sk-old-1", category: "KEY" },
    ]);
    await vault.upsertEntries("local", "scope:old-2", [
      { token: "MASK-KEY-BBBBBBBBBBBB", original: "sk-old-2", category: "KEY" },
    ]);

    const stats = await vault.getStats("local");
    assert.equal(stats.scopeCount, 2);
    assert.equal(stats.entryCount, 2);
    assert.ok(stats.usedBytes > 0);
    assert.ok(stats.quotaBytes > stats.usedBytes);

    // QuotaExceededError on write must fail closed without evicting scope:old-1 or scope:old-2.
    maxAllowedScopes = 2;
    await assert.rejects(
      () =>
        vault.upsertEntries("local", "scope:new", [
          { token: "MASK-KEY-CCCCCCCCCCCC", original: "sk-new-1", category: "KEY" },
        ]),
      (err: unknown) => err instanceof Error && err.name === "QuotaExceededError"
    );

    const scopesAfterWriteFail = await vault.listScopes("local");
    assert.deepEqual(
      scopesAfterWriteFail.map((s) => s.scopeKey).sort(),
      ["scope:old-1", "scope:old-2"]
    );

    // QuotaExceededError during migration must fail closed and preserve source storage intact.
    await assert.rejects(
      () => vault.migrateStorageMode("local", "session"),
      (err: unknown) => err instanceof Error && err.name === "QuotaExceededError"
    );
    const scopesAfterMigrationFail = await vault.listScopes("local");
    assert.deepEqual(
      scopesAfterMigrationFail.map((s) => s.scopeKey).sort(),
      ["scope:old-1", "scope:old-2"]
    );
  });

  it("blocks opaque-origin sandboxed frames from unmasking unless directDomUnmask and unmaskInSandboxes are enabled", async () => {
    const local = createMemoryStorage();
    const session = createMemoryStorage();
    const controller = createBackgroundController({
      extensionId: EXT_ID,
      localStorage: local,
      sessionStorage: session,
    });
    await controller.initializeDefaultSettings("en");

    const SANDBOX_SENDER: TrustedSenderInfo = {
      id: EXT_ID,
      origin: "null",
      tab: { id: 101, url: "https://chat.example.com/c/chat-a" },
    };

    const redRes = await controller.handleMessage(
      { type: "REDACT_TEXT", text: "alice@example.com" },
      CHAT_A_SENDER
    );
    assert.equal(redRes.ok, true);
    const masked = (redRes.data as RedactTextResponse).maskedText;

    // Default (unmaskInSandboxes: false): blocked in dialog mode and global mode.
    for (const scopeMode of ["dialog", "global"] as const) {
      await controller.handleMessage(
        { type: "SETTINGS_UPDATE", patch: { scopeMode } },
        UI_SENDER
      );
      const textRes = await controller.handleMessage(
        { type: "CONTENT_UNMASK_TEXT", text: masked },
        SANDBOX_SENDER
      );
      assert.equal(textRes.ok, false);

      const tokensRes = await controller.handleMessage(
        { type: "CONTENT_UNMASK_TOKENS", tokens: [masked] },
        SANDBOX_SENDER
      );
      assert.equal(tokensRes.ok, false);
    }

    // Content script cannot self-enable unmaskInSandboxes via CONTENT_UPDATE_SETTINGS.
    await controller.handleMessage(
      {
        type: "CONTENT_UPDATE_SETTINGS",
        patch: { unmaskInSandboxes: true } as unknown as Partial<ContentConfig>,
      },
      CHAT_A_SENDER
    );
    const afterSelfEnable = await controller.handleMessage(
      { type: "CONTENT_UNMASK_TEXT", text: masked },
      SANDBOX_SENDER
    );
    assert.equal(afterSelfEnable.ok, false);

    // Trusted UI enables directDomUnmask + unmaskInSandboxes -> sandboxed frame can unmask.
    await controller.handleMessage(
      { type: "SETTINGS_UPDATE", patch: { scopeMode: "dialog", directDomUnmask: true, unmaskInSandboxes: true } },
      UI_SENDER
    );
    const allowedText = await controller.handleMessage(
      { type: "CONTENT_UNMASK_TEXT", text: masked },
      SANDBOX_SENDER
    );
    assert.equal(allowedText.ok, true);
    assert.equal((allowedText.data as UnmaskTextResponse).unmaskedText, "alice@example.com");

    const allowedTokens = await controller.handleMessage(
      { type: "CONTENT_UNMASK_TOKENS", tokens: [masked] },
      SANDBOX_SENDER
    );
    assert.equal(allowedTokens.ok, true);
    assert.equal((allowedTokens.data as UnmaskTokensResponse).values[masked], "alice@example.com");

    // Disabling directDomUnmask blocks sandboxed frame again, while GET_CONTENT_CONFIG still works.
    await controller.handleMessage(
      { type: "SETTINGS_UPDATE", patch: { directDomUnmask: false } },
      UI_SENDER
    );
    const blockedAgainText = await controller.handleMessage(
      { type: "CONTENT_UNMASK_TEXT", text: masked },
      SANDBOX_SENDER
    );
    assert.equal(blockedAgainText.ok, false);

    const blockedAgainTokens = await controller.handleMessage(
      { type: "CONTENT_UNMASK_TOKENS", tokens: [masked] },
      SANDBOX_SENDER
    );
    assert.equal(blockedAgainTokens.ok, false);

    const cfgRes = await controller.handleMessage(
      { type: "GET_CONTENT_CONFIG" },
      SANDBOX_SENDER
    );
    assert.equal(cfgRes.ok, true);
    assert.equal((cfgRes.data as ContentConfig).directDomUnmask, false);
    assert.equal((cfgRes.data as ContentConfig).unmaskInSandboxes, true);

    // When enabled is false, GET_CONTENT_CONFIG reports enabled: false and unmask fails closed.
    await controller.handleMessage(
      {
        type: "SETTINGS_UPDATE",
        patch: {
          enabled: false,
        },
      },
      UI_SENDER
    );
    const disabledCfg = await controller.handleMessage(
      { type: "GET_CONTENT_CONFIG", pageUrl: "https://chat.example.com/c/chat-a" },
      CHAT_A_SENDER
    );
    assert.equal(disabledCfg.ok, true);
    assert.equal((disabledCfg.data as ContentConfig).enabled, false);

    const disabledUnmaskText = await controller.handleMessage(
      { type: "CONTENT_UNMASK_TEXT", text: masked, pageUrl: "https://chat.example.com/c/chat-a" },
      CHAT_A_SENDER
    );
    assert.equal(disabledUnmaskText.ok, false);

    const disabledUnmaskTokens = await controller.handleMessage(
      { type: "CONTENT_UNMASK_TOKENS", tokens: [masked], pageUrl: "https://chat.example.com/c/chat-a" },
      CHAT_A_SENDER
    );
    assert.equal(disabledUnmaskTokens.ok, false);
  });

  it("serializes VAULT_CLEAR_ALL behind concurrent SETTINGS_UPDATE storage migration", async () => {
    const local = createMemoryStorage();
    const session = createMemoryStorage();
    const controller = createBackgroundController({
      extensionId: EXT_ID,
      localStorage: local,
      sessionStorage: session,
    });

    const redactRes = await controller.handleMessage(
      {
        type: "REDACT_TEXT",
        text: "alice@example.com",
        pageUrl: "https://chat.example.com/c/chat-a",
      },
      CHAT_A_SENDER
    );
    assert.equal(redactRes.ok, true);

    const [migrateRes, clearRes] = await Promise.all([
      controller.handleMessage(
        { type: "SETTINGS_UPDATE", patch: { vaultStorageMode: "session" } },
        UI_SENDER
      ),
      controller.handleMessage({ type: "VAULT_CLEAR_ALL" }, UI_SENDER),
    ]);
    assert.equal(migrateRes.ok, true);
    assert.equal(clearRes.ok, true);

    const scopesRes = await controller.handleMessage({ type: "VAULT_LIST_SCOPES" }, UI_SENDER);
    assert.equal(scopesRes.ok, true);
    assert.deepEqual(scopesRes.data, []);

    const statsRes = await controller.handleMessage({ type: "VAULT_GET_STATS" }, UI_SENDER);
    assert.equal(statsRes.ok, true);
    assert.equal((statsRes.data as { entryCount: number }).entryCount, 0);
  });

  it("rejects oversized text payloads in REDACT_SELECTION, CONTENT_UNMASK_TEXT, and VAULT_UNMASK_TEXT", async () => {
    const local = createMemoryStorage();
    const session = createMemoryStorage();
    const controller = createBackgroundController({
      extensionId: EXT_ID,
      localStorage: local,
      sessionStorage: session,
    });

    const oversized = "x".repeat(DEFAULT_MAX_INPUT_LENGTH + 1);

    const selRes = await controller.handleMessage(
      {
        type: "REDACT_SELECTION",
        text: oversized,
        category: "OTHER",
        addToDictionary: false,
        pageUrl: "https://chat.example.com/c/chat-a",
      },
      CHAT_A_SENDER
    );
    assert.equal(selRes.ok, false);

    const contentUnmaskRes = await controller.handleMessage(
      {
        type: "CONTENT_UNMASK_TEXT",
        text: oversized,
        pageUrl: "https://chat.example.com/c/chat-a",
      },
      CHAT_A_SENDER
    );
    assert.equal(contentUnmaskRes.ok, false);

    const vaultUnmaskRes = await controller.handleMessage(
      {
        type: "VAULT_UNMASK_TEXT",
        scopeKey: "dialog:https://chat.example.com::/c/chat-a",
        text: oversized,
      },
      UI_SENDER
    );
    assert.equal(vaultUnmaskRes.ok, false);
  });

  it("skips storage write in VaultManager.upsertEntries when entries are unchanged", async () => {
    const local = createMemoryStorage();
    const session = createMemoryStorage();
    let localSetCount = 0;
    const origSet = local.set;
    local.set = async (items: Record<string, unknown>) => {
      localSetCount += 1;
      await origSet(items);
    };

    const vault = new VaultManager(local, session);
    const scopeKey = "dialog:https://chat.example.com::/c/1";
    const entry = {
      token: "MASK-EMAIL-K7M3Q5V2X4P6",
      original: "alice@example.com",
      category: "EMAIL" as const,
      createdAt: 100,
    };

    await vault.upsertEntries("local", scopeKey, [entry]);
    assert.equal(localSetCount, 1);

    await vault.upsertEntries("local", scopeKey, [entry]);
    assert.equal(localSetCount, 1);

    await vault.upsertEntries("local", scopeKey, [{ ...entry, original: "bob@example.com" }]);
    assert.equal(localSetCount, 2);
  });

  it("shares tokens across dialogs on the same origin in site scopeMode while isolating other origins", async () => {
    const controller = createBackgroundController({
      extensionId: EXT_ID,
      localStorage: createMemoryStorage(),
      sessionStorage: createMemoryStorage(),
    });

    await controller.handleMessage(
      { type: "SETTINGS_UPDATE", patch: { scopeMode: "site" } },
      UI_SENDER
    );

    const redactA = await controller.handleMessage(
      { type: "REDACT_TEXT", text: "alice@example.com", pageUrl: "https://chat.example.com/c/chat-a" },
      CHAT_A_SENDER
    );
    assert.equal(redactA.ok, true);
    if (!redactA.ok) return;
    const dataA = redactA.data as RedactTextResponse;
    assert.equal(dataA.scopeKey, "site:https://chat.example.com");

    const redactB = await controller.handleMessage(
      { type: "REDACT_TEXT", text: "alice@example.com", pageUrl: "https://chat.example.com/c/chat-b" },
      CHAT_B_SENDER
    );
    assert.equal(redactB.ok, true);
    if (!redactB.ok) return;
    const dataB = redactB.data as RedactTextResponse;
    assert.equal(dataB.maskedText, dataA.maskedText);

    const otherOriginRes = await controller.handleMessage(
      { type: "REDACT_TEXT", text: "alice@example.com", pageUrl: "https://other.example.com/c/1" },
      {
        id: EXT_ID,
        origin: "https://other.example.com",
        url: "https://other.example.com/c/1",
        tab: { id: 20, url: "https://other.example.com/c/1" },
      }
    );
    assert.equal(otherOriginRes.ok, true);
    if (!otherOriginRes.ok) return;
    const otherData = otherOriginRes.data as RedactTextResponse;
    assert.equal(otherData.scopeKey, "site:https://other.example.com");
    assert.notEqual(otherData.maskedText, dataA.maskedText);
  });

  it("validates input length and exclusion limits before mutating vault in CONTENT_CANCEL_MASK and CONTENT_ADD_EXCLUSION", async () => {
    const controller = createBackgroundController({
      extensionId: EXT_ID,
      localStorage: createMemoryStorage(),
      sessionStorage: createMemoryStorage(),
    });

    const longTerm = "x".repeat(MAX_CUSTOM_TERM_LENGTH + 1);
    const addOversizedRes = await controller.handleMessage(
      { type: "CONTENT_ADD_EXCLUSION", value: longTerm },
      CHAT_A_SENDER
    );
    assert.equal(addOversizedRes.ok, false);

    const selRes = await controller.handleMessage(
      {
        type: "REDACT_SELECTION",
        text: longTerm,
        category: "OTHER",
        addToDictionary: false,
        pageUrl: "https://chat.example.com/c/chat-a",
      },
      CHAT_A_SENDER
    );
    assert.equal(selRes.ok, true);
    if (!selRes.ok) return;
    const token = (selRes.data as RedactTextResponse).maskedText;

    const oversizedCancelRes = await controller.handleMessage(
      {
        type: "CONTENT_CANCEL_MASK",
        token,
        text: "a".repeat(DEFAULT_MAX_INPUT_LENGTH + 1),
        pageUrl: "https://chat.example.com/c/chat-a",
      },
      CHAT_A_SENDER
    );
    assert.equal(oversizedCancelRes.ok, false);

    const cancelOversizedExclusionRes = await controller.handleMessage(
      {
        type: "CONTENT_CANCEL_MASK",
        token,
        text: token,
        pageUrl: "https://chat.example.com/c/chat-a",
      },
      CHAT_A_SENDER
    );
    assert.equal(cancelOversizedExclusionRes.ok, false);

    // Vault entry must remain intact when exclusion cannot be saved.
    const unmaskAfterFail = await controller.handleMessage(
      {
        type: "CONTENT_UNMASK_TEXT",
        text: token,
        pageUrl: "https://chat.example.com/c/chat-a",
      },
      CHAT_A_SENDER
    );
    assert.equal(unmaskAfterFail.ok, true);
    if (!unmaskAfterFail.ok) return;
    assert.equal((unmaskAfterFail.data as UnmaskTextResponse).unmaskedText, longTerm);

    const fullExclusions = Array.from({ length: MAX_CUSTOM_TERMS }, (_, i) => `excl-${i}`);
    await controller.handleMessage(
      { type: "SETTINGS_UPDATE", patch: { excludedValues: fullExclusions } },
      UI_SENDER
    );
    const overflowAddRes = await controller.handleMessage(
      { type: "CONTENT_ADD_EXCLUSION", value: "one-too-many" },
      CHAT_A_SENDER
    );
    assert.equal(overflowAddRes.ok, false);
  });

  it("serializes reads behind SETTINGS_UPDATE storage migration", async () => {
    const local = createMemoryStorage();
    const session = createMemoryStorage();
    const origRemove = local.remove.bind(local);
    let releaseMigration!: () => void;
    const migrationPaused = new Promise<void>((resolve) => {
      releaseMigration = resolve;
    });
    let inMigrationRemove = false;

    local.remove = async (key: string) => {
      await origRemove(key);
      if (key === VAULT_STORAGE_KEY) {
        inMigrationRemove = true;
        await migrationPaused;
      }
    };

    const controller = createBackgroundController({
      extensionId: EXT_ID,
      localStorage: local,
      sessionStorage: session,
    });

    const redactRes = await controller.handleMessage(
      { type: "REDACT_TEXT", text: "alice@example.com", pageUrl: "https://chat.example.com/c/chat-a" },
      CHAT_A_SENDER
    );
    assert.equal(redactRes.ok, true);
    if (!redactRes.ok) return;
    const masked = (redactRes.data as RedactTextResponse).maskedText;

    const migratePromise = controller.handleMessage(
      { type: "SETTINGS_UPDATE", patch: { vaultStorageMode: "session" } },
      UI_SENDER
    );
    // Yield microtasks so migrateStorageMode reaches local.remove(VAULT_STORAGE_KEY).
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(inMigrationRemove, true);

    const readPromise = controller.handleMessage(
      { type: "CONTENT_UNMASK_TEXT", text: masked, pageUrl: "https://chat.example.com/c/chat-a" },
      CHAT_A_SENDER
    );

    releaseMigration();
    const [migrateRes, readRes] = await Promise.all([migratePromise, readPromise]);
    assert.equal(migrateRes.ok, true);
    assert.equal(readRes.ok, true);
    if (readRes.ok) {
      assert.equal((readRes.data as UnmaskTextResponse).unmaskedText, "alice@example.com");
    }
  });

  it("falls back to TextEncoder in VaultManager.getStats when getBytesInUse throws and freezes defaults", async () => {
    assert.equal(Object.isFrozen(DEFAULT_EXTENSION_SETTINGS), true);
    assert.equal(Object.isFrozen(DEFAULT_EXTENSION_SETTINGS.excludedValues), true);

    const local: StorageAreaLike = {
      ...createMemoryStorage(),
      async getBytesInUse() {
        throw new Error("getBytesInUse unsupported");
      },
    };
    const vault = new VaultManager(local, createMemoryStorage());
    await vault.upsertEntries("local", "dialog:https://chat.example.com::/c/1", [
      {
        token: "MASK-EMAIL-K7M3Q5V2X4P6",
        original: "alice@example.com",
        category: "EMAIL",
      },
    ]);
    const stats = await vault.getStats("local");
    assert.equal(stats.scopeCount, 1);
    assert.equal(stats.entryCount, 1);
    assert.ok(stats.usedBytes > 0);
  });

  it("enforces IPC array length and element bounds on skipValues and tokens", async () => {
    const controller = createBackgroundController({
      extensionId: EXT_ID,
      localStorage: createMemoryStorage(),
      sessionStorage: createMemoryStorage(),
    });

    const tooManySkipValues = Array.from({ length: MAX_CUSTOM_TERMS + 1 }, (_, i) => `skip-${i}`);
    const skipRes = await controller.handleMessage(
      {
        type: "REDACT_TEXT",
        text: "alice@example.com",
        skipValues: tooManySkipValues,
        pageUrl: "https://chat.example.com/c/chat-a",
      },
      CHAT_A_SENDER
    );
    assert.equal(skipRes.ok, false);

    const tooManyTokens = Array.from({ length: 1001 }, () => "MASK-EMAIL-K7M3Q5V2X4P6");
    const tokensRes = await controller.handleMessage(
      {
        type: "CONTENT_UNMASK_TOKENS",
        tokens: tooManyTokens,
        pageUrl: "https://chat.example.com/c/chat-a",
      },
      CHAT_A_SENDER
    );
    assert.equal(tokensRes.ok, false);
  });

  it("keeps existing tokens unmasked in chat across scopeMode changes while creating new tokens in the active scope", async () => {
    const controller = createBackgroundController({
      extensionId: EXT_ID,
      localStorage: createMemoryStorage(),
      sessionStorage: createMemoryStorage(),
    });
    const pageUrl = "https://chat.example.com/c/chat-a";

    // 1. Mask in dialog mode
    const dialogRedact = await controller.handleMessage(
      { type: "REDACT_TEXT", text: "secret-one@example.com", pageUrl },
      CHAT_A_SENDER
    );
    assert.equal(dialogRedact.ok, true);
    const dialogToken = (dialogRedact.data as { maskedText: string }).maskedText;

    // 2. Switch to site mode -> vaultCount still includes dialog entries and unmask works,
    //    while redacting the same value creates a new token in site scope.
    await controller.handleMessage(
      { type: "SETTINGS_UPDATE", patch: { scopeMode: "site" } },
      UI_SENDER
    );
    const siteConfig = await controller.handleMessage(
      { type: "GET_CONTENT_CONFIG", pageUrl },
      CHAT_A_SENDER
    );
    assert.equal(siteConfig.ok, true);
    assert.equal((siteConfig.data as { vaultCount: number }).vaultCount, 1);

    const siteRedact = await controller.handleMessage(
      { type: "REDACT_TEXT", text: "secret-one@example.com", pageUrl },
      CHAT_A_SENDER
    );
    assert.equal(siteRedact.ok, true);
    const siteToken = (siteRedact.data as { maskedText: string }).maskedText;
    assert.notEqual(siteToken, dialogToken);

    // 3. Switch to global mode -> both previous tokens still unmask via CONTENT_UNMASK_TOKENS
    await controller.handleMessage(
      { type: "SETTINGS_UPDATE", patch: { scopeMode: "global" } },
      UI_SENDER
    );
    const unmaskAll = await controller.handleMessage(
      {
        type: "CONTENT_UNMASK_TOKENS",
        tokens: [dialogToken, siteToken],
        pageUrl,
      },
      CHAT_A_SENDER
    );
    assert.equal(unmaskAll.ok, true);
    assert.deepEqual(
      (unmaskAll.data as { values: Record<string, string> }).values,
      {
        [dialogToken]: "secret-one@example.com",
        [siteToken]: "secret-one@example.com",
      }
    );
  });

  it("migrates newly created dialog tokens when an SPA chat assigns a chat URL after first send", async () => {
    const controller = createBackgroundController({
      extensionId: EXT_ID,
      localStorage: createMemoryStorage(),
      sessionStorage: createMemoryStorage(),
    });
    await controller.initializeDefaultSettings("en");

    const chatSender = {
      id: EXT_ID,
      origin: "https://chat.example",
      url: "https://chat.example/app",
      tab: { id: 77, url: "https://chat.example/app" },
    };

    // 1. First prompt sent from /app before the SPA assigns the new chat URL.
    const firstRedact = await controller.handleMessage(
      {
        type: "REDACT_TEXT",
        text: "Check 192.0.2.15",
        pageUrl: "https://chat.example/app",
      },
      chatSender
    );
    assert.equal(firstRedact.ok, true);
    const firstData = firstRedact.data as RedactTextResponse;
    assert.equal(firstData.scopeKey, "dialog:https://chat.example::/app");
    const firstToken = firstData.maskedText.replace("Check ", "");

    // 2. SPA navigates to /app/chat-123 before the first reply arrives.
    const firstReplyUnmask = await controller.handleMessage(
      {
        type: "CONTENT_UNMASK_TOKENS",
        tokens: [firstToken],
        pageUrl: "https://chat.example/app/chat-123",
      },
      chatSender
    );
    assert.equal(firstReplyUnmask.ok, true);
    assert.equal(
      (firstReplyUnmask.data as UnmaskTokensResponse).scopeKey,
      "dialog:https://chat.example::/app/chat-123"
    );
    assert.deepEqual((firstReplyUnmask.data as UnmaskTokensResponse).values, {
      [firstToken]: "192.0.2.15",
    });

    // 3. Vault count on /app/chat-123 reflects the migrated entry, and /app is clean.
    const chatConfig = await controller.handleMessage(
      {
        type: "GET_CONTENT_CONFIG",
        pageUrl: "https://chat.example/app/chat-123",
      },
      chatSender
    );
    assert.equal(chatConfig.ok, true);
    assert.equal((chatConfig.data as { vaultCount: number }).vaultCount, 1);

    // 4. Second prompt in /app/chat-123 reuses the exact same token.
    const secondRedact = await controller.handleMessage(
      {
        type: "REDACT_TEXT",
        text: "Still 192.0.2.15",
        pageUrl: "https://chat.example/app/chat-123",
      },
      chatSender
    );
    assert.equal(secondRedact.ok, true);
    assert.equal((secondRedact.data as RedactTextResponse).maskedText, `Still ${firstToken}`);

    // 5. Starting another new chat at /app does not reuse tokens from /app/chat-123.
    const newChatRedact = await controller.handleMessage(
      {
        type: "REDACT_TEXT",
        text: "Fresh 192.0.2.15",
        pageUrl: "https://chat.example/app",
      },
      chatSender
    );
    assert.equal(newChatRedact.ok, true);
    const newChatToken = (newChatRedact.data as RedactTextResponse).maskedText.replace("Fresh ", "");
    assert.notEqual(newChatToken, firstToken);

    // 6. Navigating from /app to an already-populated /app/chat-123 does not merge entries.
    const existingChatConfig = await controller.handleMessage(
      {
        type: "GET_CONTENT_CONFIG",
        pageUrl: "https://chat.example/app/chat-123",
      },
      chatSender
    );
    assert.equal(existingChatConfig.ok, true);
    assert.equal((existingChatConfig.data as { vaultCount: number }).vaultCount, 1);

    // 7. Even when /app already contains leftover entries, a brand-new secret on /app
    // still migrates to a new /app/chat-456 URL without bringing old /app entries along.
    const thirdRedact = await controller.handleMessage(
      {
        type: "REDACT_TEXT",
        text: "New secret 198.51.100.14",
        pageUrl: "https://chat.example/app",
      },
      chatSender
    );
    assert.equal(thirdRedact.ok, true);
    const thirdToken = (thirdRedact.data as RedactTextResponse).maskedText.replace(
      "New secret ",
      ""
    );

    const thirdReplyUnmask = await controller.handleMessage(
      {
        type: "CONTENT_UNMASK_TOKENS",
        tokens: [thirdToken, newChatToken],
        pageUrl: "https://chat.example/app/chat-456",
      },
      chatSender
    );
    assert.equal(thirdReplyUnmask.ok, true);
    assert.deepEqual((thirdReplyUnmask.data as UnmaskTokensResponse).values, {
      [thirdToken]: "198.51.100.14",
    });

    // 8. Reusing a leftover secret already stored in /app?mode=new still migrates
    // forward to /app/<chatId>?mode=new.
    const reusedOnApp = await controller.handleMessage(
      {
        type: "REDACT_TEXT",
        text: "Reuse 192.0.2.15",
        pageUrl: "https://chat.example/app?mode=new",
      },
      { ...chatSender, frameId: 0 }
    );
    assert.equal(reusedOnApp.ok, true);
    const reusedToken = (reusedOnApp.data as RedactTextResponse).maskedText.replace(
      "Reuse ",
      ""
    );
    assert.equal(reusedToken, newChatToken);

    // Same-origin subframe must not hijack pending migration.
    const subframeConfig = await controller.handleMessage(
      {
        type: "GET_CONTENT_CONFIG",
        pageUrl: "https://chat.example/embed/widget",
      },
      {
        id: EXT_ID,
        frameId: 5,
        origin: "https://chat.example",
        url: "https://chat.example/embed/widget",
        tab: { id: 77, url: "https://chat.example/app?mode=new" },
      }
    );
    assert.equal(subframeConfig.ok, true);

    const reusedReplyUnmask = await controller.handleMessage(
      {
        type: "CONTENT_UNMASK_TOKENS",
        tokens: [reusedToken],
        pageUrl: "https://chat.example/app/chat-789?mode=new",
      },
      { ...chatSender, frameId: 0 }
    );
    assert.equal(reusedReplyUnmask.ok, true);
    assert.deepEqual((reusedReplyUnmask.data as UnmaskTokensResponse).values, {
      [reusedToken]: "192.0.2.15",
    });
  });
});
