import { execGlobal, getBoundedExactRegExp } from "./regex-utils.js";
import {
  PRIVACY_CATEGORIES,
  type CategorySummary,
  type DetectionCandidate,
  type MaskEntry,
  type PrivacyCategory,
  type RedactionResult,
  type TokenLookupSource,
} from "./types.js";

export const TOKEN_PREFIX = "MASK-";
export const TOKEN_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const TOKEN_ID_MIN_LEN = 6;
export const TOKEN_ID_DEFAULT_LEN = 12;
export const TOKEN_ID_MAX_LEN = 20;

const CATEGORY_PATTERN = PRIVACY_CATEGORIES.join("|");
const TOKEN_EXACT_RE = new RegExp(
  `^MASK-(${CATEGORY_PATTERN})-([A-Z2-7]{${TOKEN_ID_MIN_LEN},${TOKEN_ID_MAX_LEN}})$`
);
const TOKEN_GLOBAL_RE = new RegExp(
  `(?<![\\p{L}\\p{N}_])MASK-(?:${CATEGORY_PATTERN})-[A-Z2-7]{${TOKEN_ID_MIN_LEN},${TOKEN_ID_MAX_LEN}}(?![\\p{L}\\p{N}_])`,
  "gu"
);

const CATEGORY_SET: ReadonlySet<string> = new Set(PRIVACY_CATEGORIES);
const WORD_CHAR_EDGE_RE = /^[\p{L}\p{N}_]|[\p{L}\p{N}_]$/u;

export interface ParsedMaskToken {
  token: string;
  category: PrivacyCategory;
  id: string;
}

export interface TokenSpan extends ParsedMaskToken {
  start: number;
  end: number;
}

export interface ApplyRedactionOptions {
  existingEntries?: readonly MaskEntry[];
  tokenLength?: number;
}

interface CryptoProvider {
  getRandomValues(target: Uint8Array): Uint8Array;
}

function getCryptoProvider(): CryptoProvider {
  const maybeCrypto = Reflect.get(globalThis, "crypto") as unknown;
  if (
    typeof maybeCrypto === "object" &&
    maybeCrypto !== null &&
    "getRandomValues" in maybeCrypto &&
    typeof (maybeCrypto as { getRandomValues?: unknown }).getRandomValues === "function"
  ) {
    return maybeCrypto as CryptoProvider;
  }
  throw new Error("Cryptographic random generator is unavailable");
}

export function normalizeTokenLength(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return TOKEN_ID_DEFAULT_LEN;
  }
  const intVal = Math.floor(value);
  return Math.max(TOKEN_ID_MIN_LEN, Math.min(TOKEN_ID_MAX_LEN, intVal));
}

export function generateTokenId(length: number = TOKEN_ID_DEFAULT_LEN): string {
  const len = normalizeTokenLength(length);
  const crypto = getCryptoProvider();
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);

  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    const byte = bytes[i];
    if (byte === undefined) {
      throw new Error("Unexpected random buffer bounds");
    }
    // TOKEN_ALPHABET has 32 chars (power of two dividing 256 evenly: zero modulo bias).
    out += TOKEN_ALPHABET.charAt(byte & 31);
  }
  return out;
}

export function isMaskToken(value: string): boolean {
  return TOKEN_EXACT_RE.test(value);
}

export function parseMaskToken(token: string): ParsedMaskToken | null {
  const match = TOKEN_EXACT_RE.exec(token);
  if (!match) return null;

  const category = match[1];
  const id = match[2];
  if (!category || !id || !CATEGORY_SET.has(category)) return null;

  return {
    token,
    category: category as PrivacyCategory,
    id,
  };
}

export function findMaskTokenSpans(text: string): TokenSpan[] {
  const spans: TokenSpan[] = [];
  execGlobal(TOKEN_GLOBAL_RE, text, (match) => {
    const token = match[0];
    const parsed = parseMaskToken(token);
    if (!parsed) return;
    spans.push({
      ...parsed,
      start: match.index,
      end: match.index + token.length,
    });
  });
  return spans;
}

export function createMaskToken(
  category: PrivacyCategory,
  existingTokens?: ReadonlySet<string>,
  tokenLength: number = TOKEN_ID_DEFAULT_LEN
): string {
  const len = normalizeTokenLength(tokenLength);
  for (let attempt = 0; attempt < 64; attempt += 1) {
    const token = `${TOKEN_PREFIX}${category}-${generateTokenId(len)}`;
    if (!existingTokens || !existingTokens.has(token)) {
      return token;
    }
  }
  throw new Error("Failed to allocate unique mask token");
}

function getRawLookupValue(
  source: TokenLookupSource,
  token: string
): MaskEntry | string | undefined {
  if (source instanceof Map) {
    return source.get(token);
  }
  if (!Object.hasOwn(source, token)) {
    return undefined;
  }
  return (source as Readonly<Record<string, MaskEntry | string | undefined>>)[token];
}

export function resolveTokenOriginal(source: TokenLookupSource, token: string): string | undefined {
  if (!isMaskToken(token)) return undefined;
  const raw = getRawLookupValue(source, token);
  if (typeof raw === "string") return raw;
  if (raw && typeof raw === "object" && typeof raw.original === "string") {
    return raw.original;
  }
  return undefined;
}

export function lookupTokenEntry(source: TokenLookupSource, token: string): MaskEntry | undefined {
  if (!isMaskToken(token)) return undefined;
  const raw = getRawLookupValue(source, token);
  if (
    raw &&
    typeof raw === "object" &&
    typeof raw.original === "string" &&
    typeof raw.token === "string" &&
    typeof raw.category === "string"
  ) {
    return raw;
  }
  return undefined;
}

export function replaceExactValue(
  text: string,
  searchValue: string,
  replacement: string
): string {
  if (!searchValue || !text.includes(searchValue)) {
    return text;
  }

  if (WORD_CHAR_EDGE_RE.test(searchValue)) {
    const re = getBoundedExactRegExp(searchValue);
    return text.replace(re, () => replacement);
  }

  return text.split(searchValue).join(replacement);
}

function entryKey(category: PrivacyCategory, original: string): string {
  return `${category}\0${original}`;
}

export function applyRedaction(
  text: string,
  matches: readonly DetectionCandidate[],
  options: ApplyRedactionOptions = {}
): RedactionResult {
  const tokenLength = normalizeTokenLength(options.tokenLength);

  const usedTokens = new Set<string>();
  const existingByKey = new Map<string, MaskEntry>();
  if (options.existingEntries) {
    for (const entry of options.existingEntries) {
      usedTokens.add(entry.token);
      const key = entryKey(entry.category, entry.original);
      if (!existingByKey.has(key)) {
        existingByKey.set(key, entry);
      }
    }
  }

  const sorted = [...matches].sort((a, b) => a.start - b.start || a.end - b.end);
  const chunks: string[] = [];
  const emittedEntries = new Map<string, MaskEntry>();
  let cursor = 0;

  for (const match of sorted) {
    if (match.start < cursor || match.end > text.length || match.start >= match.end) {
      throw new RangeError(`Invalid or overlapping match range [${match.start}, ${match.end}]`);
    }

    chunks.push(text.slice(cursor, match.start));

    const key = entryKey(match.category, match.value);
    let entry = existingByKey.get(key);
    if (!entry) {
      const token = createMaskToken(match.category, usedTokens, tokenLength);
      usedTokens.add(token);
      entry = {
        token,
        original: match.value,
        category: match.category,
      };
      existingByKey.set(key, entry);
    }

    if (!emittedEntries.has(entry.token)) {
      emittedEntries.set(entry.token, entry);
    }

    chunks.push(entry.token);
    cursor = match.end;
  }

  chunks.push(text.slice(cursor));

  return {
    maskedText: chunks.join(""),
    entries: Array.from(emittedEntries.values()),
    matches: sorted,
  };
}

export function unmaskText(text: string, source: TokenLookupSource): string {
  if (!text.includes(TOKEN_PREFIX)) {
    return text;
  }
  TOKEN_GLOBAL_RE.lastIndex = 0;
  try {
    return text.replace(TOKEN_GLOBAL_RE, (token) => resolveTokenOriginal(source, token) ?? token);
  } finally {
    TOKEN_GLOBAL_RE.lastIndex = 0;
  }
}

export function countTokens(text: string): number {
  if (!text.includes(TOKEN_PREFIX)) return 0;
  let count = 0;
  execGlobal(TOKEN_GLOBAL_RE, text, () => {
    count += 1;
  });
  return count;
}

export function summarizeCategories(
  items: readonly (Pick<DetectionCandidate, "category"> | Pick<MaskEntry, "category">)[]
): CategorySummary {
  const summary: CategorySummary = Object.create(null) as CategorySummary;
  for (const item of items) {
    const prev = summary[item.category] ?? 0;
    summary[item.category] = prev + 1;
  }
  return summary;
}
