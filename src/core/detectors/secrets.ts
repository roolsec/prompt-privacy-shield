import { URI_SCHEMES } from "../data/domains.js";
import {
  CLI_SECRET_FLAGS,
  CVV_CODE_LABELS,
  KEY_KV_IDENTIFIER_STEMS,
  KEY_NAME_STEM_SOURCES,
  KEY_PROSE_LABELS,
  NON_SECRET_KEY_SUFFIX_RE,
  NON_SECRET_KEY_SUFFIX_SET,
  NON_SECRET_PROSE_WORDS,
  NON_SECRET_VALUE_RE,
  PASS_KV_IDENTIFIER_STEMS,
  PASS_PROSE_LABELS,
  PROSE_BRIDGE_WORDS,
} from "../data/secret-keywords.js";
import {
  SECRET_TRAILING_CHARS,
  compileRegExp,
  escapeRegExp,
  execGlobal,
  extractCaptureSpan,
  trimBalancedTrailing,
} from "../regex-utils.js";
import { isMaskToken } from "../tokens.js";
import type { DetectionCandidate, PrivacyCategory } from "../types.js";

const PEM_BEGIN_PREFIX = "-----BEGIN ";
const PEM_HEADER_RE = /-----BEGIN ([A-Z0-9 -]{0,40}PRIVATE KEY(?: BLOCK)?)-----/y;
const MAX_STRUCTURED_SECRET_LEN = 4096;
const MAX_PROSE_SECRET_LEN = 300;

const PROVIDER_KEY_RULES: ReadonlyArray<{
  hints: readonly string[];
  rule: string;
  re: RegExp;
}> = [
  {
    hints: ["sk-"],
    rule: "secret.provider.openai_anthropic",
    re: /(?<![\p{L}\p{N}_-])sk-(?:proj-|svcacct-|ant-[a-z0-9-]+-)?[A-Za-z0-9_-]{20,}(?![\p{L}\p{N}_-])/gu,
  },
  {
    hints: ["ghp_", "gho_", "ghu_", "ghs_", "ghr_", "github_pat_"],
    rule: "secret.provider.github",
    re: /(?<![\p{L}\p{N}_-])(?:(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})(?![\p{L}\p{N}_-])/gu,
  },
  {
    hints: ["AKIA", "ASIA", "AROA", "AIDA"],
    rule: "secret.provider.aws",
    re: /(?<![\p{L}\p{N}_-])(?:AKIA|ASIA|AROA|AIDA)[0-9A-Z]{16}(?![\p{L}\p{N}_-])/gu,
  },
  {
    hints: ["AIza"],
    rule: "secret.provider.google",
    re: /(?<![\p{L}\p{N}_-])AIza[0-9A-Za-z_-]{35}(?![\p{L}\p{N}_-])/gu,
  },
  {
    hints: ["xoxb-", "xoxa-", "xoxp-", "xoxr-", "xoxs-"],
    rule: "secret.provider.slack",
    re: /(?<![\p{L}\p{N}_-])xox[baprs]-[0-9A-Za-z-]{10,}(?![\p{L}\p{N}_-])/gu,
  },
  {
    hints: ["_live_", "_test_"],
    rule: "secret.provider.stripe",
    re: /(?<![\p{L}\p{N}_-])[sr]k_(?:live|test)_[0-9A-Za-z]{16,}(?![\p{L}\p{N}_-])/gu,
  },
  {
    hints: [":"],
    rule: "secret.provider.telegram",
    re: /(?<![\p{L}\p{N}_-])\d{8,10}:[A-Za-z0-9_-]{35}(?![\p{L}\p{N}_-])/gu,
  },
  {
    hints: ["eyJ"],
    rule: "secret.provider.jwt",
    re: /(?<![\p{L}\p{N}_-])eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}(?![\p{L}\p{N}_-])/gu,
  },
  {
    hints: ["hf_"],
    rule: "secret.provider.huggingface",
    re: /(?<![\p{L}\p{N}_-])hf_[A-Za-z0-9]{20,}(?![\p{L}\p{N}_-])/gu,
  },
  {
    hints: ["npm_"],
    rule: "secret.provider.npm",
    re: /(?<![\p{L}\p{N}_-])npm_[A-Za-z0-9]{30,}(?![\p{L}\p{N}_-])/gu,
  },
  {
    hints: ["pypi-AgEI"],
    rule: "secret.provider.pypi",
    re: /(?<![\p{L}\p{N}_-])pypi-AgEI[A-Za-z0-9_-]{30,}(?![\p{L}\p{N}_-])/gu,
  },
  {
    hints: ["glpat-"],
    rule: "secret.provider.gitlab",
    re: /(?<![\p{L}\p{N}_-])glpat-[A-Za-z0-9_-]{20,}(?![\p{L}\p{N}_-])/gu,
  },
];

const BEARER_AUTH_RE =
  /(?<![\p{L}\p{N}_])Bearer[ \t]+([A-Za-z0-9._~+/=-]{16,})/gidu;
const BASIC_AUTH_RE =
  /(?<![\p{L}\p{N}_])Basic[ \t]+([A-Za-z0-9+/]{8,}={0,2})(?![\p{L}\p{N}_])/gidu;
const CVV_LABELS_SRC = [...CVV_CODE_LABELS]
  .sort((a, b) => b.length - a.length)
  .map(escapeRegExp)
  .join("|");
const CVV_HINT_RE = compileRegExp(CVV_LABELS_SRC, "i");
const CVV_CODE_RE = compileRegExp(
  `(?<![\\p{L}\\p{N}_])(?:${CVV_LABELS_SRC})[ \\t]*(?:[:：=][ \\t]*|[ \\t]+)["'\`]?(\\d{3,4})["'\`]?(?![\\p{L}\\p{N}_])`,
  "gidu"
);

function buildSecretValuePattern(maxLen: number): string {
  return `(?:(?<vq>["'\`])(?<qval>[^\\r\\n]{1,${maxLen}}?)\\k<vq>|(?<uval>[^"'\`\\s\\r\\n,;][\\S]*?)(?=$|[\\s,;]))`;
}

const STRUCTURED_SECRET_VALUE_SRC = buildSecretValuePattern(MAX_STRUCTURED_SECRET_LEN);
const PROSE_SECRET_VALUE_SRC = buildSecretValuePattern(MAX_PROSE_SECRET_LEN);

const KV_ASSIGNMENT_RE = compileRegExp(
  "(?<![\\p{L}\\p{N}_-])" +
    "(?:(?<kq>[\"'`])(?<qkey>[A-Za-z][A-Za-z0-9_-]{1,80})\\k<kq>|(?<ukey>[A-Za-z][A-Za-z0-9_-]{1,80})(?![A-Za-z0-9_-]))" +
    "[ \\t]*(?:=>|:=|=|:)[ \\t]*" +
    STRUCTURED_SECRET_VALUE_SRC,
  "gdu"
);

const CLI_FLAGS_SRC = CLI_SECRET_FLAGS.map(escapeRegExp).join("|");
const CLI_FLAG_SECRET_RE = compileRegExp(
  `(?<=^|[\\s;|&(])--(?<flag>${CLI_FLAGS_SRC})(?:=|[ \\t]+)` + STRUCTURED_SECRET_VALUE_SRC,
  "gidu"
);

const ALL_KEY_PROSE_SET = new Set(KEY_PROSE_LABELS.map((label) => label.toLowerCase()));
const CJK_CHAR_RE = /[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const PROSE_LABELS_ALL = [...KEY_PROSE_LABELS, ...PASS_PROSE_LABELS];
const NON_CJK_PROSE_LABELS = PROSE_LABELS_ALL.filter((l) => !CJK_CHAR_RE.test(l)).sort(
  (a, b) => b.length - a.length
);
const CJK_PROSE_LABELS = PROSE_LABELS_ALL.filter((l) => CJK_CHAR_RE.test(l)).sort(
  (a, b) => b.length - a.length
);
const PROSE_BRIDGES_SORTED = [...PROSE_BRIDGE_WORDS].sort((a, b) => b.length - a.length);
const BRIDGE_SEP_SRC = `(?:[ \\t]+(?:${PROSE_BRIDGES_SORTED.map(escapeRegExp).join("|")})(?![\\p{L}\\p{N}_])[ \\t]*[:：=]?|(?:[ \\t]+[\\p{L}]{1,16}){0,2}[ \\t]*[:：=—–-])`;

const PROSE_SECRET_RE = compileRegExp(
  `(?<![\\p{L}\\p{N}_])(?<label>${NON_CJK_PROSE_LABELS.map(escapeRegExp).join("|")})${BRIDGE_SEP_SRC}` +
    `[ \\t]*${PROSE_SECRET_VALUE_SRC}`,
  "gidu"
);

const CJK_PROSE_SECRET_RE = compileRegExp(
  `(?<![A-Za-z0-9_])(?<label>${CJK_PROSE_LABELS.map(escapeRegExp).join("|")})[ \\t]*` +
    `(?:(?:是|为|は|은|는)?[ \\t]*[:：=—–-]|(?:是|为|は|은|는))[ \\t]*` +
    PROSE_SECRET_VALUE_SRC,
  "gidu"
);

const KEY_STEM_LIST_RE = new RegExp(`^(?:${KEY_NAME_STEM_SOURCES.join("|")})$`, "i");
const KEY_STEM_SET = new Set(KEY_KV_IDENTIFIER_STEMS);
const PASS_STEM_SET = new Set(PASS_KV_IDENTIFIER_STEMS);
const CAMEL_OR_SEP_TOKEN_RE = /[A-Z]+(?=[A-Z][a-z]|$|\d)|[A-Z]?[a-z]+|\d+/g;

const MIXED_OR_SYMBOL_SECRET_RE = /[0-9_@#$%^&*!+=.~/-]|[a-z].*[A-Z]|[A-Z].*[a-z]/;
const KNOWN_URI_SCHEME_PREFIX_RE = compileRegExp(
  `^(?:${URI_SCHEMES.join("|")}):\\/\\/`,
  "i"
);

function tokenizeKeyName(rawKey: string): string[] {
  const parts: string[] = [];
  for (const chunk of rawKey.split(/[_-]+/)) {
    if (!chunk) continue;
    const subParts = chunk.match(CAMEL_OR_SEP_TOKEN_RE);
    if (subParts) {
      for (const p of subParts) {
        parts.push(p.toLowerCase());
      }
    } else {
      parts.push(chunk.toLowerCase());
    }
  }
  return parts;
}

function classifySecretKeyName(rawKey: string): PrivacyCategory | null {
  if (NON_SECRET_KEY_SUFFIX_RE.test(rawKey)) {
    return null;
  }

  const lower = rawKey.toLowerCase();
  if (KEY_STEM_LIST_RE.test(lower)) {
    return "KEY";
  }
  if (PASS_STEM_SET.has(lower)) {
    return "PASS";
  }

  const tokens = tokenizeKeyName(rawKey);
  if (tokens.length < 2) {
    return null;
  }
  const lastToken = tokens[tokens.length - 1];
  if (lastToken && NON_SECRET_KEY_SUFFIX_SET.has(lastToken)) {
    return null;
  }

  for (let i = 0; i < tokens.length - 1; i += 1) {
    const pair = `${tokens[i]}_${tokens[i + 1]}`;
    if (KEY_STEM_LIST_RE.test(pair)) {
      return "KEY";
    }
  }

  for (let i = 0; i < tokens.length - 2; i += 1) {
    const triple = `${tokens[i]}_${tokens[i + 1]}_${tokens[i + 2]}`;
    if (KEY_STEM_LIST_RE.test(triple)) {
      return "KEY";
    }
  }

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (!tok) continue;
    if (KEY_STEM_SET.has(tok)) {
      return "KEY";
    }
    if (PASS_STEM_SET.has(tok)) {
      return "PASS";
    }
  }

  return null;
}

function isAcceptableSecretValue(
  rawValue: string,
  wasQuoted: boolean,
  isProse: boolean,
  isPassphrase: boolean
): boolean {
  const maxLen = isProse ? MAX_PROSE_SECRET_LEN : MAX_STRUCTURED_SECRET_LEN;
  if (rawValue.length < 4 || rawValue.length > maxLen) return false;
  if (isMaskToken(rawValue)) return false;
  if (NON_SECRET_VALUE_RE.test(rawValue)) return false;
  if (KNOWN_URI_SCHEME_PREFIX_RE.test(rawValue)) return false;

  if (wasQuoted && /\s/.test(rawValue) && !isPassphrase) {
    return false;
  }

  const lower = rawValue.toLowerCase();
  if (NON_SECRET_PROSE_WORDS.has(lower)) return false;

  return true;
}

function detectPrivateKeyBlocks(text: string, out: DetectionCandidate[]): void {
  let cursor = 0;
  while (cursor < text.length) {
    const beginIdx = text.indexOf(PEM_BEGIN_PREFIX, cursor);
    if (beginIdx === -1) break;

    PEM_HEADER_RE.lastIndex = beginIdx;
    const headerMatch = PEM_HEADER_RE.exec(text);
    if (!headerMatch) {
      cursor = beginIdx + PEM_BEGIN_PREFIX.length;
      continue;
    }

    const label = headerMatch[1];
    if (!label) {
      cursor = beginIdx + PEM_BEGIN_PREFIX.length;
      continue;
    }

    const beginMarker = headerMatch[0];
    const headerEnd = beginIdx + beginMarker.length;
    const endMarker = `-----END ${label}-----`;
    const nextBeginIdx = text.indexOf(beginMarker, headerEnd);
    let endIdx: number;
    if (nextBeginIdx !== -1) {
      const localEndIdx = text.slice(headerEnd, nextBeginIdx).indexOf(endMarker);
      if (localEndIdx === -1) {
        cursor = headerEnd;
        continue;
      }
      endIdx = headerEnd + localEndIdx;
    } else {
      endIdx = text.indexOf(endMarker, headerEnd);
      if (endIdx === -1) {
        // Do not quadratic-scan or over-mask unclosed headers.
        cursor = headerEnd;
        continue;
      }
    }

    const blockEnd = endIdx + endMarker.length;
    out.push({
      start: beginIdx,
      end: blockEnd,
      category: "PRIVKEY",
      value: text.slice(beginIdx, blockEnd),
      priority: 100,
      rule: "secret.privkey.pem",
    });
    cursor = blockEnd;
  }
  PEM_HEADER_RE.lastIndex = 0;
}

function trimSpan(
  text: string,
  start: number,
  end: number,
  wasQuoted: boolean
): { start: number; end: number; value: string } | null {
  let s = start;
  let e = end;

  if (wasQuoted) {
    while (s < e && /\s/.test(text[s] ?? "")) s += 1;
    while (e > s && /\s/.test(text[e - 1] ?? "")) e -= 1;
  } else {
    e = trimBalancedTrailing(text, s, e, SECRET_TRAILING_CHARS);
  }

  if (s >= e) return null;
  return { start: s, end: e, value: text.slice(s, e) };
}

function pushNamedValueMatch(
  text: string,
  match: RegExpExecArray,
  category: PrivacyCategory,
  priority: number,
  rule: string,
  isProse: boolean,
  isPassphrase: boolean,
  out: DetectionCandidate[]
): void {
  const groups = match.groups;
  const indices = match.indices?.groups;
  if (!groups || !indices) return;

  const isQuoted = groups["qval"] !== undefined;
  const span = isQuoted ? indices["qval"] : indices["uval"];
  if (!span) return;

  const trimmed = trimSpan(text, span[0], span[1], isQuoted);
  if (!trimmed) return;
  if (!isAcceptableSecretValue(trimmed.value, isQuoted, isProse, isPassphrase)) return;

  out.push({
    start: trimmed.start,
    end: trimmed.end,
    category,
    value: trimmed.value,
    priority,
    rule,
  });
}

export function detectSecrets(text: string): DetectionCandidate[] {
  const out: DetectionCandidate[] = [];

  if (text.includes(PEM_BEGIN_PREFIX)) {
    detectPrivateKeyBlocks(text, out);
  }

  for (const { hints, rule, re } of PROVIDER_KEY_RULES) {
    let matchedHint = false;
    for (const h of hints) {
      if (text.includes(h)) {
        matchedHint = true;
        break;
      }
    }
    if (!matchedHint) continue;
    execGlobal(re, text, (match) => {
      const value = match[0];
      if (!value) return;
      out.push({
        start: match.index,
        end: match.index + value.length,
        category: "KEY",
        value,
        priority: 90,
        rule,
      });
    });
  }

  if (/bearer[ \t]/i.test(text)) {
    execGlobal(BEARER_AUTH_RE, text, (match) => {
      const cap = extractCaptureSpan(match, 1);
      if (!cap) return;
      const end = trimBalancedTrailing(text, cap.start, cap.end, SECRET_TRAILING_CHARS);
      if (end <= cap.start) return;
      const value = text.slice(cap.start, end);
      if (value.length < 16 || NON_SECRET_VALUE_RE.test(value)) return;
      out.push({
        start: cap.start,
        end,
        category: "KEY",
        value,
        priority: 88,
        rule: "secret.auth.bearer",
      });
    });
  }

  if (/basic[ \t]/i.test(text)) {
    execGlobal(BASIC_AUTH_RE, text, (match) => {
      const cap = extractCaptureSpan(match, 1);
      if (!cap) return;
      if (cap.value.length < 8) return;
      if (
        !cap.value.endsWith("=") &&
        !MIXED_OR_SYMBOL_SECRET_RE.test(cap.value)
      ) {
        return;
      }
      if (NON_SECRET_VALUE_RE.test(cap.value)) return;
      out.push({
        start: cap.start,
        end: cap.end,
        category: "PASS",
        value: cap.value,
        priority: 86,
        rule: "secret.auth.basic",
      });
    });
  }

  if (CVV_HINT_RE.test(text)) {
    execGlobal(CVV_CODE_RE, text, (match) => {
      const cap = extractCaptureSpan(match, 1);
      if (!cap) return;
      out.push({
        start: cap.start,
        end: cap.end,
        category: "CARD",
        value: cap.value,
        priority: 86,
        rule: "secret.card.cvv",
      });
    });
  }

  if (text.includes("=") || text.includes(":")) {
    execGlobal(KV_ASSIGNMENT_RE, text, (match) => {
      const rawKey = match.groups?.["qkey"] ?? match.groups?.["ukey"];
      if (!rawKey) return;

      const category = classifySecretKeyName(rawKey);
      if (!category) return;

      const lowerKey = rawKey.toLowerCase();
      const isPassphrase = lowerKey.includes("passphrase");
      const priority = category === "KEY" ? 85 : 82;

      pushNamedValueMatch(
        text,
        match,
        category,
        priority,
        category === "KEY" ? "secret.kv.key" : "secret.kv.pass",
        false,
        isPassphrase,
        out
      );
    });
  }

  if (text.includes("--")) {
    execGlobal(CLI_FLAG_SECRET_RE, text, (match) => {
      const rawFlag = match.groups?.["flag"];
      if (!rawFlag) return;

      const lower = rawFlag.toLowerCase();
      const category: PrivacyCategory = PASS_STEM_SET.has(lower) ? "PASS" : "KEY";
      const priority = category === "KEY" ? 86 : 84;

      pushNamedValueMatch(
        text,
        match,
        category,
        priority,
        "secret.cli.flag",
        false,
        lower === "passphrase",
        out
      );
    });
  }

  const runProseRule = (re: RegExp, ruleName: string): void => {
    execGlobal(re, text, (match) => {
      const rawLabel = match.groups?.["label"];
      if (!rawLabel) return;

      const lower = rawLabel.toLowerCase();
      const category: PrivacyCategory = ALL_KEY_PROSE_SET.has(lower) ? "KEY" : "PASS";
      const priority = category === "KEY" ? 84 : 81;

      pushNamedValueMatch(
        text,
        match,
        category,
        priority,
        ruleName,
        true,
        lower.includes("passphrase"),
        out
      );
    });
  };

  if (
    text.includes(" ") ||
    text.includes("\t") ||
    text.includes(":") ||
    text.includes("：") ||
    text.includes("=") ||
    text.includes("—") ||
    text.includes("–") ||
    text.includes("-")
  ) {
    runProseRule(PROSE_SECRET_RE, "secret.prose");
  }
  if (/[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) {
    runProseRule(CJK_PROSE_SECRET_RE, "secret.prose.cjk");
  }

  return out;
}
