import { findMaskTokenSpans, type TokenSpan } from "./tokens.js";
import type { DetectionCandidate, PrivacyCategory } from "./types.js";

const SPLITTABLE_CATEGORIES: ReadonlySet<PrivacyCategory> = new Set([
  "PRIVKEY",
  "KEY",
  "PASS",
  "URL",
  "DOMAIN",
  "EMAIL",
  "NAME",
  "ADDRESS",
]);

const SEAM_CONNECTOR_CHARS = new Set(["-", "/", ":", "@", ".", ",", ";"]);
const MEANINGFUL_FRAGMENT_RE = /[\p{L}\p{N}]{2,}/u;
const DIGIT_RE = /\p{N}/u;
const ALPHA_OR_DIGIT_RE = /[\p{L}\p{N}]/u;
const DOMAIN_HOST_RE = /^[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+$/u;
const BARE_SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/*$/i;
const EMAIL_FRAGMENT_RE = /[^\s@]+@[^\s@]+/u;

function isSeamTrimChar(ch: string): boolean {
  return /\s/.test(ch) || SEAM_CONNECTOR_CHARS.has(ch);
}

function isMeaningfulFragment(category: PrivacyCategory, value: string): boolean {
  if (!value) return false;

  if (category === "DOMAIN") {
    return DOMAIN_HOST_RE.test(value);
  }

  if (category === "URL") {
    if (BARE_SCHEME_RE.test(value)) return false;
    return (
      ALPHA_OR_DIGIT_RE.test(value) &&
      (value.includes(".") ||
        value.includes("/") ||
        value.includes(":") ||
        value.includes("?") ||
        value.includes("="))
    );
  }

  if (category === "EMAIL") {
    return EMAIL_FRAGMENT_RE.test(value) && MEANINGFUL_FRAGMENT_RE.test(value);
  }

  if (category === "ADDRESS") {
    return MEANINGFUL_FRAGMENT_RE.test(value) || DIGIT_RE.test(value);
  }

  return MEANINGFUL_FRAGMENT_RE.test(value);
}

/**
 * Splits a candidate around existing `MASK-*` spans so injected placeholders
 * cannot suppress redaction of adjacent credentials, names, or addresses.
 */
export function splitAroundExistingTokens(
  text: string,
  candidates: readonly DetectionCandidate[]
): DetectionCandidate[] {
  const existingTokens = findMaskTokenSpans(text);
  if (existingTokens.length === 0) {
    return [...candidates];
  }

  const result: DetectionCandidate[] = [];

  for (const candidate of candidates) {
    const overlapping = collectOverlappingTokens(candidate, existingTokens);
    if (overlapping.length === 0) {
      result.push(candidate);
      continue;
    }

    if (!SPLITTABLE_CATEGORIES.has(candidate.category)) {
      continue;
    }

    let cursor = candidate.start;
    const rawSlices: Array<{
      start: number;
      end: number;
      trimLeftSeam: boolean;
      trimRightSeam: boolean;
    }> = [];

    for (const token of overlapping) {
      if (token.start > cursor) {
        rawSlices.push({
          start: cursor,
          end: token.start,
          trimLeftSeam: cursor > candidate.start,
          trimRightSeam: true,
        });
      }
      if (token.end > cursor) {
        cursor = token.end;
      }
    }

    if (cursor < candidate.end) {
      rawSlices.push({
        start: cursor,
        end: candidate.end,
        trimLeftSeam: true,
        trimRightSeam: false,
      });
    }

    for (const slice of rawSlices) {
      let s = slice.start;
      let e = slice.end;

      if (slice.trimLeftSeam) {
        while (s < e) {
          const ch = text[s];
          if (ch === undefined || !isSeamTrimChar(ch)) break;
          s += 1;
        }
      }

      if (slice.trimRightSeam) {
        while (e > s) {
          const ch = text[e - 1];
          if (ch === undefined || !isSeamTrimChar(ch)) break;
          e -= 1;
        }
      }

      if (s >= e) continue;
      const fragment = text.slice(s, e);
      if (!isMeaningfulFragment(candidate.category, fragment)) continue;

      result.push({
        start: s,
        end: e,
        category: candidate.category,
        value: fragment,
        priority: candidate.priority,
        rule: `${candidate.rule}:split`,
      });
    }
  }

  return result;
}

function collectOverlappingTokens(
  candidate: DetectionCandidate,
  tokens: readonly TokenSpan[]
): TokenSpan[] {
  // Tokens are sorted by start; binary search first token whose end > candidate.start.
  let lo = 0;
  let hi = tokens.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const tok = tokens[mid];
    if (tok && tok.end <= candidate.start) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }

  const hits: TokenSpan[] = [];
  for (let i = lo; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (!tok || tok.start >= candidate.end) break;
    hits.push(tok);
  }
  return hits;
}

function coordIndex(coords: Float64Array, len: number, pos: number): number {
  let lo = 0;
  let hi = len - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const val = coords[mid];
    if (val === undefined || val < pos) {
      lo = mid + 1;
    } else if (val > pos) {
      hi = mid - 1;
    } else {
      return mid;
    }
  }
  return lo;
}

function hasOverlap(
  hasAny: Uint8Array,
  isFull: Uint8Array,
  node: number,
  l: number,
  r: number,
  ql: number,
  qr: number
): boolean {
  if (isFull[node]) return true;
  if (!hasAny[node]) return false;
  if (ql <= l && r <= qr) return true;
  const mid = (l + r) >>> 1;
  if (ql < mid && hasOverlap(hasAny, isFull, node * 2, l, mid, ql, qr)) return true;
  if (qr > mid && hasOverlap(hasAny, isFull, node * 2 + 1, mid, r, ql, qr)) return true;
  return false;
}

function markOccupied(
  hasAny: Uint8Array,
  isFull: Uint8Array,
  node: number,
  l: number,
  r: number,
  ql: number,
  qr: number
): void {
  hasAny[node] = 1;
  if (ql <= l && r <= qr) {
    isFull[node] = 1;
    return;
  }
  if (isFull[node]) return;
  const mid = (l + r) >>> 1;
  if (ql < mid) markOccupied(hasAny, isFull, node * 2, l, mid, ql, qr);
  if (qr > mid) markOccupied(hasAny, isFull, node * 2 + 1, mid, r, ql, qr);
  if (isFull[node * 2] && isFull[node * 2 + 1]) {
    isFull[node] = 1;
  }
}

/**
 * Resolves overlapping candidates by priority descending, span length descending,
 * start offset ascending, and returns accepted spans ordered by start offset.
 */
export function resolveOverlaps(candidates: readonly DetectionCandidate[]): DetectionCandidate[] {
  const valid = candidates.filter((c) => c.start < c.end);
  if (valid.length === 0) return [];

  valid.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    const lenDiff = (b.end - b.start) - (a.end - a.start);
    if (lenDiff !== 0) return lenDiff;
    if (a.start !== b.start) return a.start - b.start;
    if (a.rule < b.rule) return -1;
    if (a.rule > b.rule) return 1;
    return 0;
  });

  const coords = new Float64Array(valid.length * 2);
  for (let i = 0; i < valid.length; i += 1) {
    const c = valid[i];
    if (!c) continue;
    coords[i * 2] = c.start;
    coords[i * 2 + 1] = c.end;
  }
  coords.sort();

  let uniqueLen = 0;
  for (let i = 0; i < coords.length; i += 1) {
    const val = coords[i];
    if (val === undefined) continue;
    if (uniqueLen === 0 || coords[uniqueLen - 1] !== val) {
      coords[uniqueLen] = val;
      uniqueLen += 1;
    }
  }

  const elemCount = uniqueLen - 1;
  const hasAny = new Uint8Array(4 * elemCount);
  const isFull = new Uint8Array(4 * elemCount);

  const accepted: DetectionCandidate[] = [];
  for (const candidate of valid) {
    const ql = coordIndex(coords, uniqueLen, candidate.start);
    const qr = coordIndex(coords, uniqueLen, candidate.end);
    if (!hasOverlap(hasAny, isFull, 1, 0, elemCount, ql, qr)) {
      markOccupied(hasAny, isFull, 1, 0, elemCount, ql, qr);
      accepted.push(candidate);
    }
  }

  accepted.sort((a, b) => a.start - b.start);
  return accepted;
}
