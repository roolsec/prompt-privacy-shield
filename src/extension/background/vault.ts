import {
  isMaskToken,
  unmaskText,
  type MaskEntry,
  type PrivacyCategory,
} from "../../core/index.js";
import {
  CATEGORY_SET,
  isPlainRecord,
  type VaultRecord,
  type VaultScopeSummary,
  type VaultStorageMode,
  type VaultStorageStats,
} from "./protocol.js";

export const VAULT_STORAGE_KEY = "pps_vault_v1";
export const VAULT_QUOTA_BYTES = 10 * 1024 * 1024;

export interface StorageAreaLike {
  get(keys: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string): Promise<void>;
  getBytesInUse?(keys?: string | string[] | null): Promise<number>;
}

interface PersistedScope {
  updatedAt: number;
  entries: Record<string, VaultRecord>;
}

type PersistedVault = Record<string, PersistedScope>;

function createEmptyVault(): PersistedVault {
  return Object.create(null) as PersistedVault;
}

function sanitizeVaultRecord(tokenKey: string, raw: unknown): VaultRecord | null {
  if (!isMaskToken(tokenKey) || !isPlainRecord(raw)) return null;
  if (raw["token"] !== tokenKey) return null;
  if (typeof raw["original"] !== "string" || raw["original"].length === 0) return null;
  if (typeof raw["category"] !== "string" || !CATEGORY_SET.has(raw["category"])) return null;

  const createdAt =
    typeof raw["createdAt"] === "number" && Number.isFinite(raw["createdAt"])
      ? raw["createdAt"]
      : 0;

  return {
    token: tokenKey,
    original: raw["original"],
    category: raw["category"] as PrivacyCategory,
    createdAt,
  };
}

function sanitizeVault(raw: unknown): PersistedVault {
  const clean = createEmptyVault();
  if (!isPlainRecord(raw)) return clean;

  for (const scopeKey of Object.keys(raw)) {
    if (!scopeKey) continue;
    const rawScope = raw[scopeKey];
    if (!isPlainRecord(rawScope) || !isPlainRecord(rawScope["entries"])) continue;

    const cleanEntries = Object.create(null) as Record<string, VaultRecord>;
    let count = 0;

    for (const tokenKey of Object.keys(rawScope["entries"])) {
      const record = sanitizeVaultRecord(tokenKey, rawScope["entries"][tokenKey]);
      if (!record) continue;
      cleanEntries[tokenKey] = record;
      count += 1;
    }

    if (count === 0) continue;

    const updatedAt =
      typeof rawScope["updatedAt"] === "number" && Number.isFinite(rawScope["updatedAt"])
        ? rawScope["updatedAt"]
        : 0;

    clean[scopeKey] = {
      updatedAt,
      entries: cleanEntries,
    };
  }

  return clean;
}

function toSerializableVault(
  vault: PersistedVault
): Record<string, { updatedAt: number; entries: Record<string, VaultRecord> }> {
  const plainVault: Record<string, { updatedAt: number; entries: Record<string, VaultRecord> }> =
    {};
  for (const [scopeKey, scope] of Object.entries(vault)) {
    if (!scope || scopeKey === "__proto__") continue;
    const plainEntries: Record<string, VaultRecord> = {};
    for (const [tokenKey, record] of Object.entries(scope.entries)) {
      if (!record || tokenKey === "__proto__") continue;
      plainEntries[tokenKey] = { ...record };
    }
    plainVault[scopeKey] = {
      updatedAt: scope.updatedAt,
      entries: plainEntries,
    };
  }
  return plainVault;
}

export class VaultManager {
  private readonly localStorage: StorageAreaLike;
  private readonly sessionStorage: StorageAreaLike;
  private readonly cache: Record<VaultStorageMode, PersistedVault | null> = {
    local: null,
    session: null,
  };
  private queue: Promise<void> = Promise.resolve();

  constructor(localStorage: StorageAreaLike, sessionStorage: StorageAreaLike) {
    this.localStorage = localStorage;
    this.sessionStorage = sessionStorage;
  }

  private getStorage(mode: VaultStorageMode): StorageAreaLike {
    return mode === "local" ? this.localStorage : this.sessionStorage;
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  private async readVault(mode: VaultStorageMode): Promise<PersistedVault> {
    const cached = this.cache[mode];
    if (cached !== null) return cached;

    const storage = this.getStorage(mode);
    const rawMap = await storage.get(VAULT_STORAGE_KEY);
    const vault = sanitizeVault(rawMap[VAULT_STORAGE_KEY]);
    this.cache[mode] = vault;
    return vault;
  }

  private async writeVault(mode: VaultStorageMode, vault: PersistedVault): Promise<void> {
    const storage = this.getStorage(mode);
    if (Object.keys(vault).length === 0) {
      try {
        await storage.remove(VAULT_STORAGE_KEY);
        this.cache[mode] = vault;
        return;
      } catch (err) {
        this.cache[mode] = null;
        throw err;
      }
    }

    try {
      await storage.set({ [VAULT_STORAGE_KEY]: toSerializableVault(vault) });
      this.cache[mode] = vault;
    } catch (err) {
      this.cache[mode] = null;
      throw err;
    }
  }

  getEntriesForScope(mode: VaultStorageMode, scopeKey: string): Promise<VaultRecord[]> {
    return this.enqueue(async () => {
      const vault = await this.readVault(mode);
      if (!Object.hasOwn(vault, scopeKey)) return [];
      const scope = vault[scopeKey];
      if (!scope) return [];

      return Object.values(scope.entries)
        .map((r) => ({ ...r }))
        .sort((a, b) => b.createdAt - a.createdAt);
    });
  }

  upsertEntries(
    mode: VaultStorageMode,
    scopeKey: string,
    entries: readonly MaskEntry[]
  ): Promise<void> {
    if (entries.length === 0) return Promise.resolve();

    return this.enqueue(async () => {
      const vault = await this.readVault(mode);
      const now = Date.now();

      let scope = Object.hasOwn(vault, scopeKey) ? vault[scopeKey] : undefined;
      let changed = false;

      for (const entry of entries) {
        if (!isMaskToken(entry.token)) continue;
        const existing =
          scope && Object.hasOwn(scope.entries, entry.token)
            ? scope.entries[entry.token]
            : undefined;
        if (
          existing &&
          existing.original === entry.original &&
          existing.category === entry.category
        ) {
          continue;
        }
        if (!scope) {
          scope = {
            updatedAt: now,
            entries: Object.create(null) as Record<string, VaultRecord>,
          };
          vault[scopeKey] = scope;
        }
        scope.entries[entry.token] = {
          token: entry.token,
          original: entry.original,
          category: entry.category,
          createdAt: existing?.createdAt ?? now,
        };
        changed = true;
      }

      if (!changed || !scope) return;
      scope.updatedAt = now;
      await this.writeVault(mode, vault);
    });
  }

  unmaskForScope(
    mode: VaultStorageMode,
    scopeKey: string,
    text: string
  ): Promise<string> {
    return this.enqueue(async () => {
      const vault = await this.readVault(mode);
      if (!Object.hasOwn(vault, scopeKey)) return text;
      const scope = vault[scopeKey];
      if (!scope) return text;

      return unmaskText(text, scope.entries);
    });
  }

  listScopes(mode: VaultStorageMode): Promise<VaultScopeSummary[]> {
    return this.enqueue(async () => {
      const vault = await this.readVault(mode);
      const list: VaultScopeSummary[] = [];
      for (const scopeKey of Object.keys(vault)) {
        const scope = vault[scopeKey];
        if (!scope) continue;
        list.push({
          scopeKey,
          entryCount: Object.keys(scope.entries).length,
          updatedAt: scope.updatedAt,
        });
      }
      list.sort((a, b) => b.updatedAt - a.updatedAt);
      return list;
    });
  }

  getStats(mode: VaultStorageMode): Promise<VaultStorageStats> {
    return this.enqueue(async () => {
      const vault = await this.readVault(mode);
      const scopeKeys = Object.keys(vault);
      let entryCount = 0;
      for (const scopeKey of scopeKeys) {
        const scope = vault[scopeKey];
        if (scope) {
          entryCount += Object.keys(scope.entries).length;
        }
      }
      const storage = this.getStorage(mode);
      let usedBytes: number | undefined;
      if (typeof storage.getBytesInUse === "function") {
        try {
          usedBytes = await storage.getBytesInUse(VAULT_STORAGE_KEY);
        } catch {
          usedBytes = undefined;
        }
      }
      if (usedBytes === undefined) {
        usedBytes =
          scopeKeys.length === 0
            ? 0
            : new TextEncoder().encode(JSON.stringify(vault)).byteLength;
      }
      return {
        scopeCount: scopeKeys.length,
        entryCount,
        usedBytes,
        quotaBytes: VAULT_QUOTA_BYTES,
      };
    });
  }

  deleteEntry(
    mode: VaultStorageMode,
    scopeKey: string,
    token: string
  ): Promise<boolean> {
    if (!isMaskToken(token)) return Promise.resolve(false);

    return this.enqueue(async () => {
      const vault = await this.readVault(mode);
      if (!Object.hasOwn(vault, scopeKey)) return false;
      const scope = vault[scopeKey];
      if (!scope || !Object.hasOwn(scope.entries, token)) return false;

      delete scope.entries[token];
      if (Object.keys(scope.entries).length === 0) {
        delete vault[scopeKey];
      } else {
        scope.updatedAt = Date.now();
      }
      await this.writeVault(mode, vault);
      return true;
    });
  }

  clearScope(mode: VaultStorageMode, scopeKey: string): Promise<boolean> {
    return this.enqueue(async () => {
      const vault = await this.readVault(mode);
      if (!Object.hasOwn(vault, scopeKey)) return false;
      delete vault[scopeKey];
      await this.writeVault(mode, vault);
      return true;
    });
  }

  /**
   * Moves newly created tokens from an initial SPA route scope into a newly
   * created empty chat scope so first-reply unmasking and subsequent prompts share them.
   */
  moveEntries(
    mode: VaultStorageMode,
    fromScopeKey: string,
    toScopeKey: string,
    tokens: readonly string[]
  ): Promise<boolean> {
    if (fromScopeKey === toScopeKey || tokens.length === 0) {
      return Promise.resolve(false);
    }

    return this.enqueue(async () => {
      const vault = await this.readVault(mode);
      if (!Object.hasOwn(vault, fromScopeKey)) return false;
      const fromScope = vault[fromScopeKey];
      if (!fromScope) return false;

      // Never merge into a destination scope that already holds entries from another chat.
      const existingTarget = Object.hasOwn(vault, toScopeKey) ? vault[toScopeKey] : undefined;
      if (existingTarget && Object.keys(existingTarget.entries).length > 0) {
        return false;
      }

      const moved: VaultRecord[] = [];
      for (const token of tokens) {
        if (!isMaskToken(token) || !Object.hasOwn(fromScope.entries, token)) continue;
        const record = fromScope.entries[token];
        if (!record) continue;
        moved.push(record);
      }
      if (moved.length === 0) return false;

      const now = Date.now();
      const targetScope =
        existingTarget ??
        ({
          updatedAt: now,
          entries: Object.create(null) as Record<string, VaultRecord>,
        } satisfies PersistedScope);

      for (const record of moved) {
        targetScope.entries[record.token] = record;
        delete fromScope.entries[record.token];
      }

      if (Object.keys(fromScope.entries).length === 0) {
        delete vault[fromScopeKey];
      } else {
        fromScope.updatedAt = now;
      }
      targetScope.updatedAt = now;
      vault[toScopeKey] = targetScope;

      await this.writeVault(mode, vault);
      return true;
    });
  }

  clearAll(mode: VaultStorageMode): Promise<void> {
    return this.enqueue(async () => {
      try {
        await this.getStorage(mode).remove(VAULT_STORAGE_KEY);
        this.cache[mode] = createEmptyVault();
      } catch (err) {
        this.cache[mode] = null;
        throw err;
      }
    });
  }

  migrateStorageMode(fromMode: VaultStorageMode, toMode: VaultStorageMode): Promise<void> {
    if (fromMode === toMode) return Promise.resolve();

    return this.enqueue(async () => {
      try {
        const sourceVault = await this.readVault(fromMode);
        const hasSourceEntries = Object.keys(sourceVault).length > 0;

        if (hasSourceEntries) {
          const targetVault = await this.readVault(toMode);
          for (const scopeKey of Object.keys(sourceVault)) {
            const srcScope = sourceVault[scopeKey];
            if (!srcScope) continue;

            let dstScope = Object.hasOwn(targetVault, scopeKey)
              ? targetVault[scopeKey]
              : undefined;
            if (!dstScope) {
              dstScope = {
                updatedAt: srcScope.updatedAt,
                entries: Object.create(null) as Record<string, VaultRecord>,
              };
              targetVault[scopeKey] = dstScope;
            }

            for (const tokenKey of Object.keys(srcScope.entries)) {
              const rec = srcScope.entries[tokenKey];
              if (rec) {
                dstScope.entries[tokenKey] = { ...rec };
              }
            }
            dstScope.updatedAt = Math.max(dstScope.updatedAt, srcScope.updatedAt);
          }
          await this.writeVault(toMode, targetVault);
        }

        await this.getStorage(fromMode).remove(VAULT_STORAGE_KEY);
        this.cache[fromMode] = createEmptyVault();
      } catch (err) {
        this.cache[fromMode] = null;
        this.cache[toMode] = null;
        throw err;
      }
    });
  }
}
