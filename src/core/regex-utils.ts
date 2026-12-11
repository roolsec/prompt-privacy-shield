const REGEX_META_RE = /[.*+?^${}()|[\]\\]/g;
const LEADING_WORD_CHAR_RE = /^[\p{L}\p{N}_]/u;
const TRAILING_WORD_CHAR_RE = /[\p{L}\p{N}_]$/u;

export const URL_TRAILING_CHARS = new Set([".", ",", ";", ":", "!", "?", "\"", "'", "`", ">"]);
export const SECRET_TRAILING_CHARS = new Set([".", ",", ";", "\"", "'", "`", ">"]);

export function escapeRegExp(value: string): string {
  return value.replace(REGEX_META_RE, "\\$&");
}

export function compileRegExp(pattern: string, flags: string): RegExp {
  return new RegExp(pattern, flags);
}

/**
 * Executes a precompiled stateful regex across `text`, always resetting `lastIndex`
 * on exit so shared module-level regexes cannot leak cursor state across calls.
 */
export function execGlobal(
  re: RegExp,
  text: string,
  onMatch: (match: RegExpExecArray) => boolean | void
): void {
  if (!re.global && !re.sticky) {
    throw new TypeError("execGlobal requires a global or sticky RegExp");
  }

  re.lastIndex = 0;
  try {
    while (true) {
      const match = re.exec(text);
      if (!match) break;

      const shouldContinue = onMatch(match);
      if (shouldContinue === false) break;

      if (match[0].length === 0) {
        if (!re.global) break;
        const cp = re.unicode ? text.codePointAt(match.index) : undefined;
        const step = cp !== undefined && cp > 0xffff ? 2 : 1;
        re.lastIndex = match.index + step;
      }
    }
  } finally {
    re.lastIndex = 0;
  }
}

export function execAt(
  re: RegExp,
  text: string,
  index: number
): RegExpExecArray | null {
  re.lastIndex = index;
  try {
    return re.exec(text);
  } finally {
    re.lastIndex = 0;
  }
}

/**
 * Extracts exact `[start, end]` offsets for a capture group using ES2022 `/d` match indices.
 */
export function extractCaptureSpan(
  match: RegExpExecArray,
  groupIndex: number
): { start: number; end: number; value: string } | null {
  const value = match[groupIndex];
  if (value === undefined) return null;

  const span = match.indices?.[groupIndex];
  if (!span) return null;

  return {
    start: span[0],
    end: span[1],
    value,
  };
}

/**
 * Trims trailing delimiter punctuation and unmatched closing brackets in a single O(k) pass.
 */
export function trimBalancedTrailing(
  text: string,
  start: number,
  end: number,
  trailingChars: ReadonlySet<string> = URL_TRAILING_CHARS
): number {
  let openParen = 0;
  let closeParen = 0;
  let openBracket = 0;
  let closeBracket = 0;
  let openBrace = 0;
  let closeBrace = 0;

  for (let i = start; i < end; i += 1) {
    const ch = text[i];
    if (ch === "(") openParen += 1;
    else if (ch === ")") closeParen += 1;
    else if (ch === "[") openBracket += 1;
    else if (ch === "]") closeBracket += 1;
    else if (ch === "{") openBrace += 1;
    else if (ch === "}") closeBrace += 1;
  }

  let nextEnd = end;
  while (nextEnd > start) {
    const ch = text[nextEnd - 1];
    if (ch === undefined) break;

    if (ch === ")" && closeParen > openParen) {
      closeParen -= 1;
      nextEnd -= 1;
      continue;
    }
    if (ch === "]" && closeBracket > openBracket) {
      closeBracket -= 1;
      nextEnd -= 1;
      continue;
    }
    if (ch === "}" && closeBrace > openBrace) {
      closeBrace -= 1;
      nextEnd -= 1;
      continue;
    }
    if (trailingChars.has(ch)) {
      nextEnd -= 1;
      continue;
    }
    break;
  }

  return nextEnd;
}

/**
 * Compiles a regex matching `value` as a standalone token with Unicode word guards.
 */
export function getBoundedExactRegExp(value: string): RegExp {
  const leftGuard = LEADING_WORD_CHAR_RE.test(value) ? "(?<![\\p{L}\\p{N}_])" : "";
  const rightGuard = TRAILING_WORD_CHAR_RE.test(value) ? "(?![\\p{L}\\p{N}_])" : "";
  return new RegExp(`${leftGuard}${escapeRegExp(value)}${rightGuard}`, "gu");
}
