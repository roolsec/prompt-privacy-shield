import {
  DEFAULT_MAX_INPUT_LENGTH,
  MAX_CUSTOM_TERMS,
  MAX_CUSTOM_TERM_LENGTH,
  PRIVACY_CATEGORIES,
  applyRedaction,
  countTokens,
  detectPrivacyMatches,
  isMaskToken,
  replaceExactValue,
  summarizeCategories,
  type CustomTermEntry,
} from "../../core/index.js";
import { resolveLocale } from "../../i18n/resolve.js";
import {
  isPlainRecord,
  type ExtensionRequest,
  type ExtensionResponse,
  type ExtensionSettings,
  type RedactTextResponse,
  type UnmaskTextResponse,
  type UnmaskTokensResponse,
} from "./protocol.js";
import {
  buildVaultScopeKey,
  deriveTrustedOrigin,
  isTrustedExtensionUiSender,
  type TrustedSenderInfo,
} from "./scope.js";
import {
  SETTINGS_STORAGE_KEY,
  cloneDefaultSettings,
  normalizeSettings,
  toContentConfig,
} from "./settings.js";
import { VaultManager, type StorageAreaLike } from "./vault.js";

export interface BackgroundControllerDeps {
  extensionId: string;
  localStorage: StorageAreaLike;
  sessionStorage: StorageAreaLike;
}

function ok<T>(data: T): ExtensionResponse<T> {
  return { ok: true, data };
}

function fail(error: string): ExtensionResponse<never> {
  return { ok: false, error };
}

const MAX_IPC_TOKENS = 1000;
const MAX_IPC_SKIP_VALUES = MAX_CUSTOM_TERMS;
const MAX_IPC_SKIP_VALUE_LENGTH = 4096;
const PENDING_DIALOG_MIGRATION_TTL_MS = 120_000;
const PENDING_MIGRATIONS_STORAGE_KEY = "pps_pending_dialog_migrations_v1";

interface PendingDialogMigration {
  fromScopeKey: string;
  tokens: string[];
  createdAt: number;
}

function toRedactResponse(
  maskedText: string,
  scopeKey: string,
  matches: Parameters<typeof summarizeCategories>[0]
): RedactTextResponse {
  return {
    maskedText,
    scopeKey,
    summary: summarizeCategories(matches),
    matchCount: matches.length,
    tokenCount: countTokens(maskedText),
  };
}

function validateExclusionAddition(
  value: string,
  existingExcludedValues: readonly string[]
): string | null {
  if (value.length === 0) {
    return "Invalid exclusion value";
  }
  if (value.length > MAX_CUSTOM_TERM_LENGTH) {
    return "Exclusion value exceeds maximum allowed length";
  }
  if (
    !existingExcludedValues.includes(value) &&
    existingExcludedValues.length >= MAX_CUSTOM_TERMS
  ) {
    return "Exclusion list limit reached";
  }
  return null;
}

function isOriginDisabled(
  senderOrigin: string,
  disabledOrigins: readonly string[]
): boolean {
  const lower = senderOrigin.toLowerCase();
  if (disabledOrigins.includes(lower)) return true;
  try {
    const parsed = new URL(lower);
    if (parsed.port) {
      return disabledOrigins.includes(`${parsed.protocol}//${parsed.hostname}`);
    }
  } catch {
    // Ignore malformed origin.
  }
  return false;
}

export function createBackgroundController(deps: BackgroundControllerDeps) {
  const vault = new VaultManager(deps.localStorage, deps.sessionStorage);
  let pendingDialogMigrations: Map<string, PendingDialogMigration> | null = null;
  let requestQueue: Promise<unknown> = Promise.resolve();

  async function loadPendingMigrations(): Promise<Map<string, PendingDialogMigration>> {
    if (pendingDialogMigrations !== null) {
      return pendingDialogMigrations;
    }
    const map = new Map<string, PendingDialogMigration>();
    try {
      const rawMap = await deps.sessionStorage.get(PENDING_MIGRATIONS_STORAGE_KEY);
      const stored = rawMap[PENDING_MIGRATIONS_STORAGE_KEY];
      if (isPlainRecord(stored)) {
        const now = Date.now();
        for (const [k, v] of Object.entries(stored)) {
          if (!isPlainRecord(v)) continue;
          const fromScopeKey = v["fromScopeKey"];
          const createdAt = v["createdAt"];
          const rawTokens = v["tokens"];
          if (
            typeof fromScopeKey !== "string" ||
            !fromScopeKey.startsWith("dialog:") ||
            typeof createdAt !== "number" ||
            !Number.isFinite(createdAt) ||
            now - createdAt > PENDING_DIALOG_MIGRATION_TTL_MS ||
            !Array.isArray(rawTokens)
          ) {
            continue;
          }
          const tokens = rawTokens
            .filter((t): t is string => typeof t === "string" && isMaskToken(t))
            .slice(0, MAX_IPC_TOKENS);
          if (tokens.length > 0) {
            map.set(k, { fromScopeKey, tokens, createdAt });
          }
        }
      }
    } catch {
      // Ignore transient sessionStorage read errors.
    }
    pendingDialogMigrations = map;
    return map;
  }

  async function savePendingMigrations(
    map: Map<string, PendingDialogMigration>
  ): Promise<void> {
    try {
      if (map.size === 0) {
        await deps.sessionStorage.remove(PENDING_MIGRATIONS_STORAGE_KEY);
        return;
      }
      const obj: Record<string, PendingDialogMigration> = {};
      for (const [k, v] of map) {
        if (k === "__proto__") continue;
        obj[k] = v;
      }
      await deps.sessionStorage.set({ [PENDING_MIGRATIONS_STORAGE_KEY]: obj });
    } catch {
      // Ignore transient sessionStorage write errors.
    }
  }

  function getMigrationTabKey(
    sender: TrustedSenderInfo,
    senderOrigin: string | null
  ): string | null {
    // Only top-level frames drive SPA chat URL transitions; ignore subframes.
    if (sender.frameId !== undefined && sender.frameId !== 0) {
      return null;
    }
    const tabId = sender.tab?.id;
    if (
      senderOrigin === null ||
      typeof tabId !== "number" ||
      !Number.isInteger(tabId) ||
      tabId < 0
    ) {
      return null;
    }
    return `${tabId}:${senderOrigin}`;
  }

  function extractDialogPath(scopeKey: string): string {
    const idx = scopeKey.indexOf("::");
    return idx === -1 ? "" : scopeKey.slice(idx + 2);
  }

  async function recordPendingDialogMigration(
    scopeMode: ExtensionSettings["scopeMode"],
    sender: TrustedSenderInfo,
    senderOrigin: string | null,
    scopeKey: string,
    newTokens: readonly string[]
  ): Promise<void> {
    if (scopeMode !== "dialog" || !scopeKey.startsWith("dialog:") || newTokens.length === 0) {
      return;
    }
    const tabKey = getMigrationTabKey(sender, senderOrigin);
    if (!tabKey) return;

    const map = await loadPendingMigrations();
    const now = Date.now();
    for (const [k, pending] of map) {
      if (now - pending.createdAt > PENDING_DIALOG_MIGRATION_TTL_MS) {
        map.delete(k);
      }
    }

    const existing = map.get(tabKey);
    const samePendingDraft =
      existing &&
      existing.fromScopeKey === scopeKey &&
      now - existing.createdAt <= PENDING_DIALOG_MIGRATION_TTL_MS;

    const mergedTokens = samePendingDraft
      ? Array.from(new Set([...existing.tokens, ...newTokens])).slice(0, MAX_IPC_TOKENS)
      : newTokens.slice(0, MAX_IPC_TOKENS);

    map.set(tabKey, {
      fromScopeKey: scopeKey,
      tokens: mergedTokens,
      createdAt: now,
    });
    await savePendingMigrations(map);
  }

  async function maybeMigratePendingDialog(
    settings: ExtensionSettings,
    sender: TrustedSenderInfo,
    senderOrigin: string | null,
    targetScopeKey: string | null
  ): Promise<void> {
    if (
      settings.scopeMode !== "dialog" ||
      !targetScopeKey ||
      !targetScopeKey.startsWith("dialog:")
    ) {
      return;
    }
    const tabKey = getMigrationTabKey(sender, senderOrigin);
    if (!tabKey) return;

    const map = await loadPendingMigrations();
    const pending = map.get(tabKey);
    if (!pending) return;

    if (Date.now() - pending.createdAt > PENDING_DIALOG_MIGRATION_TTL_MS) {
      map.delete(tabKey);
      await savePendingMigrations(map);
      return;
    }
    if (pending.fromScopeKey === targetScopeKey) {
      return;
    }

    map.delete(tabKey);
    await savePendingMigrations(map);
    // Only migrate forward into a deeper chat route,
    // never backward when returning to a shorter root/new-chat URL.
    if (
      extractDialogPath(targetScopeKey).length <=
      extractDialogPath(pending.fromScopeKey).length
    ) {
      return;
    }

    await vault.moveEntries(
      settings.vaultStorageMode,
      pending.fromScopeKey,
      targetScopeKey,
      pending.tokens
    );
  }

  function enqueueRequest<T>(task: () => Promise<T>): Promise<T> {
    const run = requestQueue.then(task, task);
    requestQueue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  async function readSettings(): Promise<ExtensionSettings> {
    const rawMap = await deps.localStorage.get(SETTINGS_STORAGE_KEY);
    return normalizeSettings(rawMap[SETTINGS_STORAGE_KEY]);
  }

  async function writeSettings(settings: ExtensionSettings): Promise<void> {
    await deps.localStorage.set({ [SETTINGS_STORAGE_KEY]: settings });
  }

  function initializeDefaultSettings(uiLanguage?: string): Promise<void> {
    return enqueueRequest(async () => {
      const rawMap = await deps.localStorage.get(SETTINGS_STORAGE_KEY);
      if (rawMap[SETTINGS_STORAGE_KEY] !== undefined) return;

      await writeSettings(cloneDefaultSettings(resolveLocale(uiLanguage)));
    });
  }

  async function handleContentRequest(
    req: ExtensionRequest,
    sender: TrustedSenderInfo,
    settings: ExtensionSettings,
    allowOpaque: boolean
  ): Promise<ExtensionResponse> {
    const senderOrigin = deriveTrustedOrigin(sender, true);
    const originDisabled =
      senderOrigin !== null && isOriginDisabled(senderOrigin, settings.disabledOrigins);
    const effectiveEnabled = settings.enabled && !originDisabled;

    const resolveScopeKey = (pageUrl?: string): string | null =>
      buildVaultScopeKey(settings.scopeMode, sender, pageUrl, allowOpaque);

    const resolveScopeAndMigrate = async (pageUrl?: string): Promise<string | null> => {
      const scopeKey = resolveScopeKey(pageUrl);
      await maybeMigratePendingDialog(settings, sender, senderOrigin, scopeKey);
      return scopeKey;
    };

    const resolveReadableScopeKeys = (pageUrl?: string): string[] => {
      const primary = resolveScopeKey(pageUrl);
      if (!primary) return [];
      const keys = new Set<string>([primary]);
      for (const mode of ["dialog", "site", "global"] as const) {
        const candidate = buildVaultScopeKey(mode, sender, pageUrl, allowOpaque);
        if (candidate) keys.add(candidate);
      }
      return [...keys];
    };

    switch (req.type) {
      case "GET_CONTENT_CONFIG": {
        await resolveScopeAndMigrate(req.pageUrl);
        const readableScopes = resolveReadableScopeKeys(req.pageUrl);
        let vaultCount = 0;
        for (const sk of readableScopes) {
          vaultCount += (
            await vault.getEntriesForScope(settings.vaultStorageMode, sk)
          ).length;
        }
        return ok({ ...toContentConfig(settings), enabled: effectiveEnabled, vaultCount });
      }

      case "REDACT_TEXT": {
        if (!effectiveEnabled) {
          return fail("Protection is disabled");
        }
        if (typeof req.text !== "string") {
          return fail("Invalid text payload");
        }
        if (req.text.length > DEFAULT_MAX_INPUT_LENGTH) {
          return fail("Input exceeds maximum allowed length");
        }
        if (
          req.skipValues !== undefined &&
          (!Array.isArray(req.skipValues) || req.skipValues.length > MAX_IPC_SKIP_VALUES)
        ) {
          return fail("Invalid skipValues list");
        }
        const scopeKey = await resolveScopeAndMigrate(req.pageUrl);
        if (!scopeKey) {
          return fail("Cannot derive trusted scope");
        }

        const extraSkipped = Array.isArray(req.skipValues)
          ? req.skipValues.filter(
              (v): v is string =>
                typeof v === "string" &&
                v.length > 0 &&
                v.length <= MAX_IPC_SKIP_VALUE_LENGTH
            )
          : [];
        const matches = detectPrivacyMatches(req.text, {
          ignoreLocalhostIps: settings.ignoreLocalhostIps,
          customTerms: settings.customTerms,
          disabledCategories: settings.disabledCategories,
          excludedValues: [...settings.excludedValues, ...extraSkipped],
        });

        if (matches.length === 0) {
          return ok(toRedactResponse(req.text, scopeKey, []));
        }

        const existingEntries = await vault.getEntriesForScope(
          settings.vaultStorageMode,
          scopeKey
        );

        const redaction = applyRedaction(req.text, matches, {
          existingEntries,
          tokenLength: settings.tokenLength,
        });

        if (redaction.entries.length > 0) {
          await vault.upsertEntries(
            settings.vaultStorageMode,
            scopeKey,
            redaction.entries
          );
          await recordPendingDialogMigration(
            settings.scopeMode,
            sender,
            senderOrigin,
            scopeKey,
            redaction.entries.map((e) => e.token)
          );
        }

        return ok(toRedactResponse(redaction.maskedText, scopeKey, redaction.matches));
      }

      case "CONTENT_UNMASK_TEXT": {
        if (!effectiveEnabled) {
          return fail("Protection is disabled");
        }
        if (typeof req.text !== "string") {
          return fail("Invalid text payload");
        }
        if (req.text.length > DEFAULT_MAX_INPUT_LENGTH) {
          return fail("Input exceeds maximum allowed length");
        }
        const scopeKey = await resolveScopeAndMigrate(req.pageUrl);
        if (!scopeKey) {
          return fail("Cannot derive trusted scope");
        }

        const unmaskedText = await vault.unmaskForScope(
          settings.vaultStorageMode,
          scopeKey,
          req.text
        );
        const payload: UnmaskTextResponse = { unmaskedText, scopeKey };
        return ok(payload);
      }

      case "CONTENT_UNMASK_TOKENS": {
        if (!effectiveEnabled) {
          return fail("Protection is disabled");
        }
        if (!Array.isArray(req.tokens) || req.tokens.length > MAX_IPC_TOKENS) {
          return fail("Invalid tokens array");
        }
        const scopeKey = await resolveScopeAndMigrate(req.pageUrl);
        if (!scopeKey) {
          return fail("Cannot derive trusted scope");
        }
        const readableScopes = resolveReadableScopeKeys(req.pageUrl);
        const entryMap = new Map<string, string>();
        for (let i = readableScopes.length - 1; i >= 0; i -= 1) {
          const entries = await vault.getEntriesForScope(
            settings.vaultStorageMode,
            readableScopes[i]!
          );
          for (const e of entries) {
            entryMap.set(e.token, e.original);
          }
        }
        const values: Record<string, string> = {};
        for (const token of req.tokens) {
          if (typeof token === "string" && isMaskToken(token)) {
            const original = entryMap.get(token);
            if (original !== undefined) {
              values[token] = original;
            }
          }
        }
        const payload: UnmaskTokensResponse = { values, scopeKey };
        return ok(payload);
      }

      case "REDACT_SELECTION": {
        if (!effectiveEnabled) {
          return fail("Protection is disabled");
        }
        if (typeof req.text !== "string" || req.text.length === 0) {
          return fail("Invalid text payload");
        }
        if (req.text.length > DEFAULT_MAX_INPUT_LENGTH) {
          return fail("Input exceeds maximum allowed length");
        }
        if (!PRIVACY_CATEGORIES.includes(req.category)) {
          return fail("Invalid privacy category");
        }
        const scopeKey = await resolveScopeAndMigrate(req.pageUrl);
        if (!scopeKey) {
          return fail("Cannot derive trusted scope");
        }
        const existingEntries = await vault.getEntriesForScope(
          settings.vaultStorageMode,
          scopeKey
        );
        const redaction = applyRedaction(
          req.text,
          [
            {
              start: 0,
              end: req.text.length,
              category: req.category,
              value: req.text,
              priority: 100,
              rule: "manual_selection",
            },
          ],
          {
            existingEntries,
            tokenLength: settings.tokenLength,
          }
        );
        if (redaction.entries.length > 0) {
          await vault.upsertEntries(
            settings.vaultStorageMode,
            scopeKey,
            redaction.entries
          );
          await recordPendingDialogMigration(
            settings.scopeMode,
            sender,
            senderOrigin,
            scopeKey,
            redaction.entries.map((e) => e.token)
          );
        }
        if (req.addToDictionary && req.text.trim().length >= 2) {
          const trimmedTerm = req.text.trim();
          const lower = trimmedTerm.toLowerCase();
          const merged = normalizeSettings({
            ...settings,
            customTerms: [
              ...settings.customTerms.filter((t) => t.term.toLowerCase() !== lower),
              { term: trimmedTerm, category: req.category },
            ],
          });
          await writeSettings(merged);
        }
        return ok(toRedactResponse(redaction.maskedText, scopeKey, redaction.matches));
      }

      case "CONTENT_ADD_EXCLUSION": {
        if (!effectiveEnabled) {
          return fail("Protection is disabled");
        }
        if (typeof req.value !== "string") {
          return fail("Invalid exclusion value");
        }
        const trimmed = req.value.trim();
        const exclusionErr = validateExclusionAddition(trimmed, settings.excludedValues);
        if (exclusionErr) {
          return fail(exclusionErr);
        }
        const merged = normalizeSettings({
          ...settings,
          excludedValues: [...settings.excludedValues, trimmed],
        });
        await writeSettings(merged);
        return ok(toContentConfig(merged));
      }

      case "CONTENT_CANCEL_MASK": {
        if (!effectiveEnabled) {
          return fail("Protection is disabled");
        }
        if (
          typeof req.token !== "string" ||
          !isMaskToken(req.token) ||
          typeof req.text !== "string"
        ) {
          return fail("Invalid cancel mask request");
        }
        if (req.text.length > DEFAULT_MAX_INPUT_LENGTH) {
          return fail("Input exceeds maximum allowed length");
        }
        const scopeKey = await resolveScopeAndMigrate(req.pageUrl);
        if (!scopeKey) {
          return fail("Cannot derive trusted scope");
        }
        const entries = await vault.getEntriesForScope(
          settings.vaultStorageMode,
          scopeKey
        );
        const entry = entries.find((e) => e.token === req.token);
        if (!entry) {
          return ok({ unmaskedText: req.text, excludedValue: "", scopeKey });
        }
        const exclusionValue = entry.original.trim();
        const exclusionErr = validateExclusionAddition(
          exclusionValue,
          settings.excludedValues
        );
        if (exclusionErr) {
          return fail(exclusionErr);
        }
        const unmaskedText = replaceExactValue(req.text, req.token, entry.original);
        await vault.deleteEntry(settings.vaultStorageMode, scopeKey, req.token);
        const merged = normalizeSettings({
          ...settings,
          excludedValues: [...settings.excludedValues, exclusionValue],
        });
        await writeSettings(merged);
        return ok({ unmaskedText, excludedValue: entry.original, scopeKey });
      }

      case "CONTENT_SET_ENABLED": {
        if (!effectiveEnabled) {
          return fail("Protection is disabled");
        }
        if (typeof req.enabled !== "boolean") {
          return fail("Invalid enabled flag");
        }
        const merged = normalizeSettings({
          ...settings,
          enabled: req.enabled,
        });
        await writeSettings(merged);
        return ok(toContentConfig(merged));
      }

      case "CONTENT_UPDATE_SETTINGS": {
        if (!effectiveEnabled) {
          return fail("Protection is disabled");
        }
        if (!isPlainRecord(req.patch)) {
          return fail("Invalid settings patch");
        }
        const safePatch: Partial<ExtensionSettings> = {};
        if ("customTerms" in req.patch) safePatch.customTerms = req.patch.customTerms as CustomTermEntry[];
        if ("excludedValues" in req.patch) safePatch.excludedValues = req.patch.excludedValues as string[];

        const merged = normalizeSettings({ ...settings, ...safePatch });
        await writeSettings(merged);
        return ok(toContentConfig(merged));
      }

      default:
        return fail("Forbidden action for content context");
    }
  }

  async function handleUiRequest(
    req: ExtensionRequest,
    settings: ExtensionSettings
  ): Promise<ExtensionResponse> {
    switch (req.type) {
      case "SETTINGS_GET":
        return ok(settings);

      case "SETTINGS_UPDATE": {
        if (!isPlainRecord(req.patch)) {
          return fail("Invalid settings patch");
        }
        const merged = normalizeSettings({ ...settings, ...req.patch });
        if (settings.vaultStorageMode !== merged.vaultStorageMode) {
          await vault.migrateStorageMode(
            settings.vaultStorageMode,
            merged.vaultStorageMode
          );
        }
        await writeSettings(merged);
        return ok(merged);
      }

      case "VAULT_LIST_SCOPES":
        return ok(await vault.listScopes(settings.vaultStorageMode));

      case "VAULT_GET_STATS":
        return ok(await vault.getStats(settings.vaultStorageMode));

      case "VAULT_RESOLVE_SCOPE": {
        if (typeof req.url !== "string" || !req.url) {
          return fail("Invalid url");
        }
        let parsedUrl: URL;
        try {
          parsedUrl = new URL(req.url);
        } catch {
          return fail("Invalid url");
        }
        if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
          return fail("Unsupported origin protocol");
        }
        const scopeKey = buildVaultScopeKey(settings.scopeMode, {
          origin: parsedUrl.origin,
          url: req.url,
          tab:
            typeof req.tabId === "number" && Number.isInteger(req.tabId)
              ? { id: req.tabId, url: req.url }
              : { url: req.url },
        });
        if (!scopeKey) {
          return fail("Cannot resolve scope");
        }
        return ok({ scopeKey });
      }

      case "VAULT_GET_SCOPE": {
        if (typeof req.scopeKey !== "string" || !req.scopeKey) {
          return fail("Invalid scopeKey");
        }
        return ok(await vault.getEntriesForScope(settings.vaultStorageMode, req.scopeKey));
      }

      case "VAULT_UNMASK_TEXT": {
        if (typeof req.scopeKey !== "string" || !req.scopeKey) {
          return fail("Invalid scopeKey");
        }
        if (typeof req.text !== "string") {
          return fail("Invalid text payload");
        }
        if (req.text.length > DEFAULT_MAX_INPUT_LENGTH) {
          return fail("Input exceeds maximum allowed length");
        }
        const unmaskedText = await vault.unmaskForScope(
          settings.vaultStorageMode,
          req.scopeKey,
          req.text
        );
        const payload: UnmaskTextResponse = {
          unmaskedText,
          scopeKey: req.scopeKey,
        };
        return ok(payload);
      }

      case "VAULT_DELETE_ENTRY": {
        if (
          typeof req.scopeKey !== "string" ||
          !req.scopeKey ||
          typeof req.token !== "string" ||
          !isMaskToken(req.token)
        ) {
          return fail("Invalid scopeKey or token");
        }
        const deleted = await vault.deleteEntry(
          settings.vaultStorageMode,
          req.scopeKey,
          req.token
        );
        return ok({ deleted });
      }

      case "VAULT_CLEAR_SCOPE": {
        if (typeof req.scopeKey !== "string" || !req.scopeKey) {
          return fail("Invalid scopeKey");
        }
        const cleared = await vault.clearScope(settings.vaultStorageMode, req.scopeKey);
        return ok({ cleared });
      }

      case "VAULT_CLEAR_ALL":
        if (pendingDialogMigrations !== null) {
          pendingDialogMigrations.clear();
        }
        await savePendingMigrations(new Map());
        await vault.clearAll(settings.vaultStorageMode);
        return ok({ cleared: true });

      default:
        return fail("Unsupported UI action");
    }
  }

  async function handleMessage(
    message: unknown,
    sender: TrustedSenderInfo
  ): Promise<ExtensionResponse> {
    if (!isPlainRecord(message) || typeof message["type"] !== "string") {
      return fail("Malformed request");
    }

    const isUi = isTrustedExtensionUiSender(sender, deps.extensionId);
    if (!isUi && sender.id !== deps.extensionId) {
      return fail("Unauthorized sender");
    }

    try {
      const req = message as unknown as ExtensionRequest;
      const runRequest = async (): Promise<ExtensionResponse> => {
        const settings = await readSettings();
        if (isUi) {
          return await handleUiRequest(req, settings);
        }
        const allowOpaque = settings.directDomUnmask && settings.unmaskInSandboxes;
        const originValid =
          req.type === "GET_CONTENT_CONFIG"
            ? deriveTrustedOrigin(sender, true) !== null
            : deriveTrustedOrigin(sender, allowOpaque) !== null;
        if (!originValid) {
          return fail("Unauthorized sender");
        }
        return await handleContentRequest(req, sender, settings, allowOpaque);
      };

      // Serialize all requests so reads never observe a partially migrated vault.
      return await enqueueRequest(runRequest);
    } catch (err) {
      return fail(err instanceof Error ? err.message : "Internal error");
    }
  }

  return {
    handleMessage,
    initializeDefaultSettings,
  };
}
