import { PHONE_FIELD_LABELS } from "../data/contact-keywords.js";
import {
  ATOMIC_DOMAIN_LABEL_SRC,
  GENERAL_TLD_SRC,
} from "../data/domains.js";
import {
  compileRegExp,
  escapeRegExp,
  execGlobal,
  extractCaptureSpan,
} from "../regex-utils.js";
import type { DetectionCandidate } from "../types.js";

const CARD_SEPARATED_RE =
  /(?<![\p{L}\d_.-])\d{4}[ \t-]+(?:\d{4}[ \t-]\d{4}(?:[ \t-]\d{1,7})?|\d{6}[ \t-]\d{4,5})(?![\p{L}\d_-]|\.\d)/gu;
const CARD_CONTIGUOUS_RE =
  /(?<![\p{L}\d_.-])\d{13,19}(?![\p{L}\d_-]|\.\d)/gu;

const EMAIL_RE = compileRegExp(
  `(?<![\\p{L}\\p{N}._%+-])[\\p{L}\\p{N}._%+-]{1,64}(?![\\p{L}\\p{N}._%+-])@(?:${ATOMIC_DOMAIN_LABEL_SRC}\\.)+(?:${GENERAL_TLD_SRC})(?![\\p{L}\\p{N}_-]|\\.(?=[\\p{L}\\p{N}]))`,
  "giu"
);

const PHONE_PLUS_RE =
  /(?<![\p{L}\d_+])\+[1-9](?:\d{0,2}(?:[ \t().-]+\d{1,5}){1,6}|\d{6,14})(?![\p{L}\d_-])/gu;
const PHONE_PAREN_RE =
  /(?<![\p{L}\d_+])(?:(?:0|1|8)[ \t.-]?)?\(\d{2,5}\)[ \t.-]?\d{2,4}(?:[ \t.-]?\d{2,4}){1,3}(?![\p{L}\d_])/gu;
const PHONE_NATIONAL_SEPARATED_RE =
  /(?<![\p{L}\d_+])(?:8|0\d{1,3})[ \t-]+\d{2,4}(?:[ \t-]+\d{2,4}){1,3}(?![\p{L}\d_-])/gu;
const PHONE_NANP_RE =
  /(?<![\p{L}\d_+-])(?:1[ \t.-])?\d{3}[ \t.-]\d{3}[ \t.-]\d{4}(?![\p{L}\d_-])/gu;
const PHONE_LABELS_SRC = [...PHONE_FIELD_LABELS]
  .sort((a, b) => b.length - a.length)
  .map(escapeRegExp)
  .join("|");
const PHONE_LABELED_RE = compileRegExp(
  `(?<![\\p{L}\\p{N}_])(?:${PHONE_LABELS_SRC})(?:[ \\t]+(?:is|are|—|–|-)|[ \\t]*[:：=—–-])[ \\t]*(\\+?\\d[\\d \\t().-]{5,20}\\d)(?![\\p{L}\\d_-])`,
  "gidu"
);

const ISO_DATE_RE = /^\d{4}[.-]\d{1,2}[.-]\d{1,2}$/;
const IPV4_LOOKALIKE_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const CARD_LEADING_DIGITS = new Set(["2", "3", "4", "5", "6"]);

function passesLuhn(digits: string): boolean {
  let sum = 0;
  let shouldDouble = false;

  for (let i = digits.length - 1; i >= 0; i -= 1) {
    const code = digits.charCodeAt(i) - 48;
    if (code < 0 || code > 9) return false;
    let d = code;
    if (shouldDouble) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    shouldDouble = !shouldDouble;
  }

  return sum % 10 === 0;
}

function isValidCardCandidate(raw: string): boolean {
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 13 || digits.length > 19) return false;

  const first = digits[0];
  if (!first || !CARD_LEADING_DIGITS.has(first)) return false;

  let allSame = true;
  for (let i = 1; i < digits.length; i += 1) {
    if (digits[i] !== first) {
      allSame = false;
      break;
    }
  }
  if (allSame) return false;

  return passesLuhn(digits);
}

function isPlausiblePhone(raw: string): boolean {
  const trimmed = raw.trim();
  if (ISO_DATE_RE.test(trimmed)) return false;
  if (IPV4_LOOKALIKE_RE.test(trimmed)) return false;

  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return false;

  let allSame = true;
  for (let i = 1; i < digits.length; i += 1) {
    if (digits[i] !== digits[0]) {
      allSame = false;
      break;
    }
  }
  if (allSame && !trimmed.startsWith("+")) return false;

  // Reject unbalanced outer parentheses such as "555-123-4567)".
  let balance = 0;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === "(") balance += 1;
    else if (ch === ")") balance -= 1;
    if (balance < 0) return false;
  }
  if (balance !== 0) return false;

  return true;
}

export function detectFinancialAndContact(text: string): DetectionCandidate[] {
  const out: DetectionCandidate[] = [];
  const hasDigit = /\d/.test(text);

  if (hasDigit) {
    if (/\d{4}[ \t-]/.test(text)) {
      execGlobal(CARD_SEPARATED_RE, text, (match) => {
        const value = match[0];
        if (!value || !isValidCardCandidate(value)) return;
        out.push({
          start: match.index,
          end: match.index + value.length,
          category: "CARD",
          value,
          priority: 80,
          rule: "financial.card.separated",
        });
      });
    }

    if (/\d{13}/.test(text)) {
      execGlobal(CARD_CONTIGUOUS_RE, text, (match) => {
        const value = match[0];
        if (!value || !isValidCardCandidate(value)) return;
        out.push({
          start: match.index,
          end: match.index + value.length,
          category: "CARD",
          value,
          priority: 80,
          rule: "financial.card.contiguous",
        });
      });
    }
  }

  if (text.includes("@") && text.includes(".")) {
    execGlobal(EMAIL_RE, text, (match) => {
      const value = match[0];
      if (!value) return;
      const atIdx = value.indexOf("@");
      const local = value.slice(0, atIdx);
      if (!local || local.startsWith(".") || local.endsWith(".") || local.includes("..")) {
        return;
      }
      out.push({
        start: match.index,
        end: match.index + value.length,
        category: "EMAIL",
        value,
        priority: 72,
        rule: "contact.email",
      });
    });
  }

  if (hasDigit) {
    const phoneRules: Array<[string, RegExp]> = [];
    if (text.includes("+")) {
      phoneRules.push(["contact.phone.plus", PHONE_PLUS_RE]);
    }
    if (text.includes("(")) {
      phoneRules.push(["contact.phone.paren", PHONE_PAREN_RE]);
    }
    if (text.includes(" ") || text.includes("\t") || text.includes("-")) {
      phoneRules.push(["contact.phone.national", PHONE_NATIONAL_SEPARATED_RE]);
      phoneRules.push(["contact.phone.nanp", PHONE_NANP_RE]);
    } else if (text.includes(".")) {
      phoneRules.push(["contact.phone.nanp", PHONE_NANP_RE]);
    }

    for (const [rule, re] of phoneRules) {
      execGlobal(re, text, (match) => {
        const value = match[0];
        if (!value || !isPlausiblePhone(value)) return;
        out.push({
          start: match.index,
          end: match.index + value.length,
          category: "PHONE",
          value,
          priority: 70,
          rule,
        });
      });
    }

    if (
      text.includes(":") ||
      text.includes("：") ||
      text.includes("=") ||
      text.includes("-") ||
      text.includes("—") ||
      text.includes("–") ||
      text.includes(" ") ||
      text.includes("\t")
    ) {
      execGlobal(PHONE_LABELED_RE, text, (match) => {
        const cap = extractCaptureSpan(match, 1);
        if (!cap || !isPlausiblePhone(cap.value)) return;
        out.push({
          start: cap.start,
          end: cap.end,
          category: "PHONE",
          value: cap.value,
          priority: 71,
          rule: "contact.phone.labeled",
        });
      });
    }
  }

  return out;
}
