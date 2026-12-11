import { execGlobal, escapeRegExp } from "../regex-utils.js";
import {
  MAX_CUSTOM_TERM_LENGTH,
  MAX_CUSTOM_TERMS,
  type CustomTermEntry,
  type DetectionCandidate,
} from "../types.js";

const WORD_CHAR_START_RE = /^[\p{L}\p{N}_]/u;
const WORD_CHAR_END_RE = /[\p{L}\p{N}_]$/u;
const BATCH_SIZE = 100;

interface BoundaryGroup {
  leftWord: boolean;
  rightWord: boolean;
  terms: string[];
}

export function detectCustomTerms(
  text: string,
  customTerms?: readonly CustomTermEntry[]
): DetectionCandidate[] {
  if (!customTerms || customTerms.length === 0) return [];
  if (customTerms.length > MAX_CUSTOM_TERMS) {
    throw new RangeError(`Custom terms count exceeds maximum of ${MAX_CUSTOM_TERMS}`);
  }

  const deduped = new Map<string, CustomTermEntry>();
  for (const rawEntry of customTerms) {
    const trimmed = rawEntry.term.trim();
    if (trimmed.length === 0) continue;
    if (trimmed.length > MAX_CUSTOM_TERM_LENGTH) {
      throw new RangeError(
        `Custom term length exceeds maximum of ${MAX_CUSTOM_TERM_LENGTH} characters`
      );
    }
    const key = trimmed.toLowerCase();
    const existing = deduped.get(key);
    if (!existing || trimmed.length >= existing.term.length) {
      deduped.set(key, { term: trimmed, category: rawEntry.category });
    }
  }

  if (deduped.size === 0) return [];

  const groups: BoundaryGroup[] = [
    { leftWord: true, rightWord: true, terms: [] },
    { leftWord: true, rightWord: false, terms: [] },
    { leftWord: false, rightWord: true, terms: [] },
    { leftWord: false, rightWord: false, terms: [] },
  ];

  for (const entry of deduped.values()) {
    const leftWord = WORD_CHAR_START_RE.test(entry.term);
    const rightWord = WORD_CHAR_END_RE.test(entry.term);
    const idx = (leftWord ? 0 : 2) + (rightWord ? 0 : 1);
    const group = groups[idx];
    if (group) {
      group.terms.push(entry.term);
    }
  }

  const candidates: DetectionCandidate[] = [];

  for (const group of groups) {
    if (group.terms.length === 0) continue;

    group.terms.sort((a, b) => b.length - a.length);
    const leftBoundary = group.leftWord ? "(?<![\\p{L}\\p{N}_])" : "";
    const rightBoundary = group.rightWord ? "(?![\\p{L}\\p{N}_])" : "";

    for (let offset = 0; offset < group.terms.length; offset += BATCH_SIZE) {
      const slice = group.terms.slice(offset, offset + BATCH_SIZE);
      const pattern = `${leftBoundary}(?:${slice.map(escapeRegExp).join("|")})${rightBoundary}`;
      const re = new RegExp(pattern, "giu");

      execGlobal(re, text, (match) => {
        const value = match[0];
        if (!value) return;
        let matchedEntry = deduped.get(value.toLowerCase());
        if (!matchedEntry) {
          // /iu can fold characters (e.g. U+212A Kelvin sign -> k) differently from .toLowerCase().
          const fallbackTerm = slice.find((term) =>
            new RegExp(`^${escapeRegExp(term)}$`, "iu").test(value)
          );
          if (fallbackTerm) {
            matchedEntry = deduped.get(fallbackTerm.toLowerCase());
          }
        }
        candidates.push({
          start: match.index,
          end: match.index + value.length,
          category: matchedEntry?.category ?? "OTHER",
          value,
          priority: 95,
          rule: "custom.term",
        });
      });
    }
  }

  return candidates;
}
