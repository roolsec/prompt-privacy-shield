import {
  ADDRESS_FIELD_LABELS,
  CYR_STREET_PREFIX_SRC,
  EU_COMPOUND_STREET_SUFFIX_SRC,
  EU_STREET_PREFIX_SRC,
  EU_STREET_SUFFIX_SRC,
  UNIT_TAIL_SRC,
  US_STATES_SRC,
  US_STREET_SUFFIX_SRC,
} from "../data/addresses.js";
import {
  CYR_CAP_WORD_SRC,
  CYR_NAME_FIELD_LABELS,
  CYR_STOP_WORDS,
  CYR_UP_SRC,
  isCyrillicFirstName,
  isCyrillicPatronymic,
  isLikelyCyrillicSurname,
  isPureCyrillicWord,
} from "../data/names-cyrillic.js";
import {
  LATIN_FIRST_NAMES,
  LATIN_NAME_FIELD_LABELS,
  LATIN_STOP_WORDS,
  LAT_CAP_WORD_SRC,
  LAT_PARTICLE_SRC,
  LAT_TITLE_PREFIX_SRC,
  LAT_UP_SRC,
  isPlausibleLatinSurname,
} from "../data/names-latin.js";
import {
  compileRegExp,
  escapeRegExp,
  execAt,
  execGlobal,
  extractCaptureSpan,
} from "../regex-utils.js";
import { TOKEN_ID_MAX_LEN, TOKEN_ID_MIN_LEN } from "../tokens.js";
import type { DetectionCandidate } from "../types.js";

const ADDRESS_NUM_FIRST_RE = compileRegExp(
  `(?<![\\p{L}\\p{N}_])\\d{1,6}[A-Za-z]?[ \\t]+(?:[NSEW]\\.?[ \\t]+)?(?:[\\p{L}0-9'.-]{1,25}[ \\t]+){1,4}(?:${US_STREET_SUFFIX_SRC}|${EU_STREET_SUFFIX_SRC})${UNIT_TAIL_SRC}(?:[ \\t]*,[ \\t]*(?:\\d{4,5}[ \\t]+)?[\\p{L} .'-]{2,35}(?:,?[ \\t]+(?:${US_STATES_SRC}[ \\t]+\\d{5}(?:-\\d{4})?|[A-Z]{1,2}\\d[A-Z0-9]?[ \\t]+\\d[A-Z]{2}|UK))?)?(?![\\p{L}\\d_-])`,
  "gu"
);

const ADDRESS_PO_BOX_RE = compileRegExp(
  `(?<![\\p{L}\\p{N}_])P\\.?O\\.?[ \\t]*Box[ \\t]+\\d{1,6}(?:[ \\t]*,[ \\t]*[A-Za-z .'-]{2,35})?(?:[ \\t]*,?[ \\t]+${US_STATES_SRC}[ \\t]+\\d{5}(?:-\\d{4})?)?(?![\\p{L}\\p{N}_])`,
  "giu"
);

const ADDRESS_EU_SUFFIX_STREET_FIRST_RE = compileRegExp(
  `(?<![\\p{L}\\p{N}_])[\\p{L}][\\p{L}-]{2,30}(?:[ \\t]+[\\p{L}][\\p{L}-]{1,25}){0,2}(?:${EU_COMPOUND_STREET_SUFFIX_SRC}|[ \\t]+${EU_STREET_SUFFIX_SRC})[ \\t]+\\d{1,5}[A-Za-z]?${UNIT_TAIL_SRC}(?:[ \\t]*,[ \\t]*(?:\\d{4,5}[ \\t]+)?[\\p{L}][\\p{L} -]{2,30})?(?![\\p{L}\\d_-])`,
  "giu"
);

const ADDRESS_EU_PREFIX_RE = compileRegExp(
  `(?<![\\p{L}\\p{N}_])${EU_STREET_PREFIX_SRC}(?:[ \\t]+(?:de[ \\t]+la|du|des|de|d'|di|da|dos|das|del|della|na|al))?(?:[ \\t]+[\\p{L}][\\p{L}'-]{1,25}){1,4}[ \\t]*,?[ \\t]*(?:nr\\.?|no\\.?|n\\.?)?[ \\t]*\\d{1,5}[A-Za-z]?${UNIT_TAIL_SRC}(?:[ \\t]*,[ \\t]*(?:\\d{2}-?\\d{3,5}[ \\t]+)?[\\p{L}][\\p{L} -]{2,35})?(?![\\p{L}\\p{N}_])`,
  "giu"
);

const ADDRESS_CYR_STREET_RE = compileRegExp(
  `(?<![\\p{L}\\p{N}_])${CYR_STREET_PREFIX_SRC}[ \\t]+(?:[\\p{L}0-9"«»'-]{2,30}[ \\t]+){0,3}[\\p{L}0-9"«»'-]{2,30}[ \\t]*,?[ \\t]*(?:д\\.?|дом|буд\\.?|корп\\.?|к\\.?)?[ \\t]*\\d{1,5}[А-Яа-яA-Za-z]?(?:\\/\\d{1,4})?${UNIT_TAIL_SRC}(?:[ \\t]*,[ \\t]*(?:г\\.?|город|м\\.?)?[ \\t]*[\\p{L}][\\p{L}-]{2,30})?(?![\\p{L}\\p{N}_])`,
  "giu"
);

const ADDRESS_LABELS_SORTED = [...ADDRESS_FIELD_LABELS].sort((a, b) => b.length - a.length);
const ADDRESS_LABELED_RE = compileRegExp(
  `(?<![\\p{L}\\p{N}_])(?:${ADDRESS_LABELS_SORTED.map(escapeRegExp).join("|")})[ \\t]*[:：][ \\t]*([^\\r\\n]{5,180})`,
  "gidu"
);

const TRAILING_INLINE_FIELD_RE =
  /[ \t]+(?:phone|tel|e-?mail|mobile|fax|тел(?:ефон)?|почта|e-?mail)\s*:/i;

const CJK_NAME_LABEL_RE =
  /(?<![\p{L}\p{N}_])(?:姓名|全名|收件人|氏名|お名前|受取人|성함|이름|수령인)[ \t]*[:：][ \t]*([\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}·]{2,8})(?![\p{L}\p{N}_])/gidu;

const ALL_LAT_CYR_NAME_LABELS = [
  ...CYR_NAME_FIELD_LABELS,
  ...LATIN_NAME_FIELD_LABELS.map(escapeRegExp),
].sort((a, b) => b.length - a.length);

const LABELED_NAME_PREFIX_RE = compileRegExp(
  `(?<![\\p{L}\\p{N}_])(?:${ALL_LAT_CYR_NAME_LABELS.join("|")})[ \\t]*(?::|—|–|-)[ \\t]*`,
  "giu"
);

const EMBEDDED_MASK_TOKEN_SRC = `MASK-[A-Z0-9_]+-[A-Z2-7]{${TOKEN_ID_MIN_LEN},${TOKEN_ID_MAX_LEN}}`;

// Case-sensitive sticky patterns evaluated right after a matched name field label.
const LABELED_NAME_TAIL_RE = compileRegExp(
  `(?:` +
    `(?:${EMBEDDED_MASK_TOKEN_SRC}[ \\t]+)?${CYR_CAP_WORD_SRC}[ \\t]+${CYR_UP_SRC}\\.[ \\t]*(?:${CYR_UP_SRC}\\.)?` +
    `|${CYR_UP_SRC}\\.[ \\t]*(?:${CYR_UP_SRC}\\.)?[ \\t]*${CYR_CAP_WORD_SRC}` +
    `|${CYR_CAP_WORD_SRC}[ \\t]*,[ \\t]*${CYR_CAP_WORD_SRC}(?:[ \\t]+${CYR_CAP_WORD_SRC})?` +
    `|(?:${EMBEDDED_MASK_TOKEN_SRC}[ \\t]+)?${CYR_CAP_WORD_SRC}(?:[ \\t]+(?:${CYR_CAP_WORD_SRC}|${EMBEDDED_MASK_TOKEN_SRC})){0,2}` +
    `|${LAT_CAP_WORD_SRC}[ \\t]*,[ \\t]*${LAT_CAP_WORD_SRC}(?:[ \\t]+${LAT_CAP_WORD_SRC})?` +
    `|(?:${EMBEDDED_MASK_TOKEN_SRC}[ \\t]+)?(?:${LAT_CAP_WORD_SRC}|${LAT_UP_SRC}\\.)(?:[ \\t]+(?:${LAT_PARTICLE_SRC}|${LAT_CAP_WORD_SRC}|${LAT_UP_SRC}\\.|${EMBEDDED_MASK_TOKEN_SRC})){0,3}` +
    `)(?![\\p{L}\\p{N}_])`,
  "uy"
);

const CYR_CAP_WORD_RE = compileRegExp(
  `(?<![\\p{L}\\p{N}_])(${CYR_CAP_WORD_SRC})(?![\\p{L}\\p{N}_])`,
  "gu"
);

const CYR_NEXT_WORD_RE = compileRegExp(
  `[ \\t]+(${CYR_CAP_WORD_SRC})(?![\\p{L}\\p{N}_])`,
  "uy"
);

const CYR_INITIALS_PREFIX_RE = compileRegExp(
  `(?<![\\p{L}\\p{N}_])(?:${CYR_UP_SRC}\\.[ \\t]*){1,2}(${CYR_CAP_WORD_SRC})(?![\\p{L}\\p{N}_])`,
  "gu"
);

const CYR_INITIALS_SUFFIX_RE = compileRegExp(
  `(?<![\\p{L}\\p{N}_])(${CYR_CAP_WORD_SRC})[ \\t]+${CYR_UP_SRC}\\.(?:[ \\t]*${CYR_UP_SRC}\\.)?(?![\\p{L}\\p{N}_])`,
  "gu"
);

const LAT_HONORIFIC_RE = compileRegExp(
  `(?<![\\p{L}\\p{N}_])${LAT_TITLE_PREFIX_SRC}[ \\t]+(${LAT_CAP_WORD_SRC}(?:[ \\t]+(?:${LAT_PARTICLE_SRC}[ \\t]+)?${LAT_CAP_WORD_SRC}){0,2})(?![\\p{L}\\p{N}_])`,
  "gu"
);

const LAT_FIRST_WORD_RE =
  /(?<![\p{L}\p{N}_])(\p{Lu}\p{Ll}+(?:-\p{Lu}\p{Ll}+)?)(?![\p{L}\p{N}_])/gu;

const EU_STREET_PREFIX_HINT_RE = compileRegExp(
  `(?<![\\p{L}\\p{N}_])${EU_STREET_PREFIX_SRC}`,
  "iu"
);

const EU_STREET_FIRST_HINT_RE = compileRegExp(
  `(?:${EU_COMPOUND_STREET_SUFFIX_SRC}|[ \\t]${EU_STREET_SUFFIX_SRC})[ \\t]+\\d`,
  "iu"
);

const LAT_FULL_NAME_TAIL_RE = compileRegExp(
  `(?:[ \\t]+(?:${LAT_PARTICLE_SRC}|${EMBEDDED_MASK_TOKEN_SRC}))?[ \\t]+(${LAT_CAP_WORD_SRC})(?![\\p{L}\\p{N}_])`,
  "uy"
);

const WORD_EXTRACT_RE = /[\p{L}][\p{L}'’-]{1,40}/gu;
const HAS_DIGIT_RE = /\d/;
const CJK_STOP_NAMES = new Set(["没有", "暂无", "未知", "없음", "미정", "不明", "なし"]);

function isStopWord(word: string): boolean {
  const lower = word.toLowerCase();
  return CYR_STOP_WORDS.has(lower) || LATIN_STOP_WORDS.has(lower);
}

function hasOnlyStopWords(phrase: string): boolean {
  const words = phrase.match(WORD_EXTRACT_RE);
  if (!words || words.length === 0) return true;
  return words.every((w) => isStopWord(w));
}

function cleanAddressCandidate(raw: string): string {
  const inlineCut = raw.search(TRAILING_INLINE_FIELD_RE);
  const sliced = inlineCut === -1 ? raw : raw.slice(0, inlineCut);
  return sliced.trim().replace(/[;,.]+$/, "").trim();
}

export function detectAddresses(text: string): DetectionCandidate[] {
  if (!HAS_DIGIT_RE.test(text)) return [];
  const out: DetectionCandidate[] = [];

  if (/[ \t]/.test(text)) {
    const rules: Array<[string, RegExp]> = [
      ["pii.address.num_first", ADDRESS_NUM_FIRST_RE],
    ];
    if (EU_STREET_FIRST_HINT_RE.test(text)) {
      rules.push(["pii.address.eu_suffix_street_first", ADDRESS_EU_SUFFIX_STREET_FIRST_RE]);
    }
    if (EU_STREET_PREFIX_HINT_RE.test(text)) {
      rules.push(["pii.address.eu_prefix", ADDRESS_EU_PREFIX_RE]);
    }
    if (/box/i.test(text)) {
      rules.push(["pii.address.po_box", ADDRESS_PO_BOX_RE]);
    }
    if (/[а-яёіїєґ]/i.test(text)) {
      rules.push(["pii.address.cyr_street", ADDRESS_CYR_STREET_RE]);
    }

    for (const [rule, re] of rules) {
      execGlobal(re, text, (match) => {
        const value = match[0];
        if (!value) return;
        out.push({
          start: match.index,
          end: match.index + value.length,
          category: "ADDRESS",
          value,
          priority: 62,
          rule,
        });
      });
    }
  }

  if (text.includes(":") || text.includes("：")) {
    execGlobal(ADDRESS_LABELED_RE, text, (match) => {
      const cap = extractCaptureSpan(match, 1);
      if (!cap) return;
      const cleaned = cleanAddressCandidate(cap.value);
      if (cleaned.length < 5 || !HAS_DIGIT_RE.test(cleaned)) return;
      const leadTrim = cap.value.length - cap.value.trimStart().length;
      const start = cap.start + leadTrim;
      const end = start + cleaned.length;
      out.push({
        start,
        end,
        category: "ADDRESS",
        value: text.slice(start, end),
        priority: 63,
        rule: "pii.address.labeled",
      });
    });
  }

  return out;
}

export function detectNames(text: string): DetectionCandidate[] {
  const out: DetectionCandidate[] = [];
  const hasLabelDelim =
    text.includes(":") || text.includes("：") || text.includes("-") || text.includes("—") || text.includes("–");
  const hasCyrillicUpper = /[А-ЯЁІЇЄҐЎҚ]/u.test(text);
  const hasWhitespace = /[ \t]/.test(text);

  if (hasLabelDelim) {
    execGlobal(LABELED_NAME_PREFIX_RE, text, (match) => {
      const tailStart = match.index + match[0].length;
      const tail = execAt(LABELED_NAME_TAIL_RE, text, tailStart);
      if (!tail || !tail[0]) return;

      const value = tail[0].trim();
      if (value.length < 2 || hasOnlyStopWords(value)) return;

      out.push({
        start: tailStart,
        end: tailStart + value.length,
        category: "NAME",
        value,
        priority: 58,
        rule: "pii.name.labeled",
      });
    });

    if (text.includes(":") || text.includes("：")) {
      execGlobal(CJK_NAME_LABEL_RE, text, (match) => {
        const cap = extractCaptureSpan(match, 1);
        if (!cap || CJK_STOP_NAMES.has(cap.value)) return;
        out.push({
          start: cap.start,
          end: cap.end,
          category: "NAME",
          value: cap.value,
          priority: 58,
          rule: "pii.name.cjk_labeled",
        });
      });
    }
  }

  if (hasCyrillicUpper && hasWhitespace) {
    execGlobal(CYR_CAP_WORD_RE, text, (match) => {
      const w1 = match[1];
      if (!w1 || isStopWord(w1)) return;

      const w1End = match.index + match[0].length;
      const m2 = execAt(CYR_NEXT_WORD_RE, text, w1End);
      const w2 = m2?.[1];
      if (!m2 || !w2 || isStopWord(w2)) return;

      const w2End = w1End + m2[0].length;
      const m3 = execAt(CYR_NEXT_WORD_RE, text, w2End);
      const w3 = m3?.[1];
      if (m3 && w3 && !isStopWord(w3)) {
        const w3End = w2End + m3[0].length;
        const firstPatLast =
          isCyrillicFirstName(w1) && isCyrillicPatronymic(w2) && isPureCyrillicWord(w3);
        let lastFirstPat =
          isPureCyrillicWord(w1) && isCyrillicFirstName(w2) && isCyrillicPatronymic(w3);
        if (lastFirstPat && !isLikelyCyrillicSurname(w1)) {
          const m4 = execAt(CYR_NEXT_WORD_RE, text, w3End);
          const w4 = m4?.[1];
          if (w4 && !isStopWord(w4) && isPureCyrillicWord(w4)) {
            lastFirstPat = false;
          }
        }
        if (firstPatLast || lastFirstPat) {
          out.push({
            start: match.index,
            end: w3End,
            category: "NAME",
            value: text.slice(match.index, w3End),
            priority: 52,
            rule: "pii.name.cyr.fio",
          });
        }
      }

      const firstLast = isCyrillicFirstName(w1) && isPureCyrillicWord(w2);
      const lastFirst = isLikelyCyrillicSurname(w1) && isCyrillicFirstName(w2);
      if (firstLast || lastFirst) {
        out.push({
          start: match.index,
          end: w2End,
          category: "NAME",
          value: text.slice(match.index, w2End),
          priority: 50,
          rule: "pii.name.cyr.pair",
        });
      }
    });

    if (text.includes(".")) {
      execGlobal(CYR_INITIALS_PREFIX_RE, text, (match) => {
        const surname = match[1];
        if (!surname || isStopWord(surname)) return;
        out.push({
          start: match.index,
          end: match.index + match[0].length,
          category: "NAME",
          value: match[0],
          priority: 51,
          rule: "pii.name.cyr.initials_prefix",
        });
      });

      execGlobal(CYR_INITIALS_SUFFIX_RE, text, (match) => {
        const surname = match[1];
        if (!surname || isStopWord(surname)) return;
        const trimmed = match[0].trimEnd();
        if (!trimmed) return;
        out.push({
          start: match.index,
          end: match.index + trimmed.length,
          category: "NAME",
          value: trimmed,
          priority: 51,
          rule: "pii.name.cyr.initials_suffix",
        });
      });
    }
  }

  if (hasWhitespace) {
    execGlobal(LAT_HONORIFIC_RE, text, (match) => {
      const body = match[1];
      if (!body || hasOnlyStopWords(body)) return;
      out.push({
        start: match.index,
        end: match.index + match[0].length,
        category: "NAME",
        value: match[0],
        priority: 52,
        rule: "pii.name.lat.honorific",
      });
    });

    execGlobal(LAT_FIRST_WORD_RE, text, (match) => {
      const firstWord = match[1];
      if (!firstWord || !LATIN_FIRST_NAMES.has(firstWord.toLowerCase())) return;

      const firstEnd = match.index + match[0].length;
      const tailMatch = execAt(LAT_FULL_NAME_TAIL_RE, text, firstEnd);
      if (!tailMatch || !tailMatch[0]) return;

      const surname = tailMatch[1];
      if (
        !surname ||
        surname.toLowerCase() === firstWord.toLowerCase() ||
        !isPlausibleLatinSurname(surname)
      ) {
        return;
      }

      const fullEnd = firstEnd + tailMatch[0].length;
      out.push({
        start: match.index,
        end: fullEnd,
        category: "NAME",
        value: text.slice(match.index, fullEnd),
        priority: 50,
        rule: "pii.name.lat.pair",
      });
    });
  }

  return out;
}

export function detectPii(text: string): DetectionCandidate[] {
  return [...detectAddresses(text), ...detectNames(text)];
}
