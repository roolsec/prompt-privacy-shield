import {
  ATOMIC_DOMAIN_LABEL_SRC,
  CODE_PROPERTY_PREFIXES,
  GENERAL_TLD_SRC,
  IDN_TLD_SRC,
  IGNORED_EXAMPLE_DOMAINS,
  SAFE_ASCII_TLD_SRC,
  URI_SCHEMES,
} from "../data/domains.js";
import {
  URL_TRAILING_CHARS,
  compileRegExp,
  execGlobal,
  trimBalancedTrailing,
} from "../regex-utils.js";
import { isMaskToken } from "../tokens.js";
import type { DetectionCandidate } from "../types.js";

const IPV4_OCTET_SRC = "(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)";
const IPV4_CORE_SRC = `${IPV4_OCTET_SRC}(?:\\.${IPV4_OCTET_SRC}){3}`;

const IPV4_RE = compileRegExp(
  `(?<![\\p{L}\\d_]|\\d\\.)${IPV4_CORE_SRC}(?![\\p{L}\\d_]|\\.\\d)`,
  "gu"
);

const IPV6_CANDIDATE_RE =
  /(?<![\p{L}\d_:])(?:[0-9A-Fa-f]{0,4}:){2,7}[0-9A-Fa-f]{0,4}(?:\.\d{1,3}){0,3}(?:%[A-Za-z0-9_.-]+)?(?![\p{L}\d_:])/gu;

const MAC_RE =
  /(?<![\p{L}\d_:-])(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}(?![\p{L}\d_:-])/gu;

const ASN_COMPACT_RE = /(?<![\p{L}\d_])AS([1-9]\d{1,9})(?![\p{L}\d_])/gu;
const ASN_LABELED_RE = /(?<![\p{L}\p{N}_])ASN[: \t#-]+([1-9]\d{1,9})(?![\p{L}\p{N}_])/giu;

const URI_SCHEME_SRC = `(?:${URI_SCHEMES.join("|")})`;
const UNICODE_HOST_SRC = `${ATOMIC_DOMAIN_LABEL_SRC}(?:\\.${ATOMIC_DOMAIN_LABEL_SRC})*\\.(?:${GENERAL_TLD_SRC})`;
const SINGLE_LABEL_HOST_SRC = "[A-Za-z0-9](?:[A-Za-z0-9_-]{0,61}[A-Za-z0-9])?(?![\\p{L}\\p{N}._-])";
const URL_HOST_SRC = `(?:\\[[0-9A-Fa-f:.]+(?:%[A-Za-z0-9_.-]+)?\\]|${IPV4_CORE_SRC}|localhost|${UNICODE_HOST_SRC}|${SINGLE_LABEL_HOST_SRC})`;

const URL_RE = compileRegExp(
  `(?<![\\p{L}\\p{N}_-])(?<scheme>${URI_SCHEME_SRC}):\\/\\/(?<userinfo>[^\\s/"'\`<>]+@)?(?<host>${URL_HOST_SRC})(?::\\d{1,5})?(?:[/?#][^\\s"'\`<>]*)?`,
  "gidu"
);

const WWW_DOMAIN_RE = compileRegExp(
  `(?<![\\p{L}\\p{N}._-])www\\.(?:${ATOMIC_DOMAIN_LABEL_SRC}\\.)+(?:${GENERAL_TLD_SRC})(?![\\p{L}\\p{N}_-]|\\.(?=[\\p{L}\\p{N}]))`,
  "giu"
);

const BARE_DOMAIN_RE = compileRegExp(
  `(?<![\\p{L}\\p{N}._@/-])(?:${ATOMIC_DOMAIN_LABEL_SRC}\\.)+(?:${SAFE_ASCII_TLD_SRC}|${IDN_TLD_SRC})(?![\\p{L}\\p{N}_-]|\\.(?=[\\p{L}\\p{N}]))`,
  "giu"
);

const NON_ASCII_RE = /[^\x00-\x7f]/;
const HEX_GROUP_RE = /^[0-9A-Fa-f]{1,4}$/;
const AMBIGUOUS_PROPERTY_TLDS = new Set([
  "name",
  "info",
  "top",
  "run",
  "me",
  "to",
  "in",
  "co",
  "io",
  "app",
  "dev",
]);

function isIgnoredIpv4(ip: string): boolean {
  const parts = ip.split(".");
  if (parts.length !== 4) return false;
  const o0 = Number(parts[0]);
  const o1 = Number(parts[1]);
  const o2 = Number(parts[2]);
  const o3 = Number(parts[3]);
  return o0 === 127 || (o0 === 0 && o1 === 0 && o2 === 0 && o3 === 0);
}

function parseIpv4Octets(ip: string): number[] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/.test(part)) return null;
    nums.push(Number(part));
  }
  return nums;
}

export function parseIpv6Hextets(raw: string): number[] | null {
  const zoneIdx = raw.indexOf("%");
  const addr = zoneIdx === -1 ? raw : raw.slice(0, zoneIdx);
  if (!addr) return null;

  const doubleColonParts = addr.split("::");
  if (doubleColonParts.length > 2) return null;

  let ipv4TailHextets: number[] = [];
  let mainAddr = addr;

  if (addr.includes(".")) {
    const lastColon = addr.lastIndexOf(":");
    if (lastColon === -1) return null;
    const ipv4Part = addr.slice(lastColon + 1);
    const octets = parseIpv4Octets(ipv4Part);
    if (!octets) return null;
    const o0 = octets[0] ?? 0;
    const o1 = octets[1] ?? 0;
    const o2 = octets[2] ?? 0;
    const o3 = octets[3] ?? 0;
    ipv4TailHextets = [(o0 << 8) | o1, (o2 << 8) | o3];
    const prefix = addr.slice(0, lastColon);
    mainAddr = prefix.endsWith(":") ? `${prefix}:` : prefix;
    if (mainAddr === "") return null;
  }

  const splitSides = mainAddr.split("::");
  if (splitSides.length > 2) return null;

  const leftSide = splitSides[0] ?? "";
  const rightSide = splitSides.length === 2 ? splitSides[1] : undefined;

  const parseGroups = (segment: string): number[] | null => {
    if (!segment) return [];
    const tokens = segment.split(":");
    const out: number[] = [];
    for (const token of tokens) {
      if (!HEX_GROUP_RE.test(token)) return null;
      out.push(Number.parseInt(token, 16));
    }
    return out;
  };

  const left = parseGroups(leftSide);
  if (!left) return null;

  if (rightSide === undefined) {
    const full = [...left, ...ipv4TailHextets];
    return full.length === 8 ? full : null;
  }

  const right = parseGroups(rightSide);
  if (!right) return null;

  const totalSpecified = left.length + right.length + ipv4TailHextets.length;
  if (totalSpecified >= 8) return null;

  const zeroCount = 8 - totalSpecified;
  return [...left, ...new Array<number>(zeroCount).fill(0), ...right, ...ipv4TailHextets];
}

function isLoopbackOrUnspecifiedIpv6(hextets: readonly number[]): boolean {
  if (hextets.length !== 8) return false;
  for (let i = 0; i < 5; i += 1) {
    if (hextets[i] !== 0) return false;
  }
  const h5 = hextets[5] ?? 0;
  const h6 = hextets[6] ?? 0;
  const h7 = hextets[7] ?? 0;

  // :: and ::1
  if (h5 === 0 && h6 === 0 && (h7 === 0 || h7 === 1)) return true;
  // ::ffff:127.0.0.0/8 or ::ffff:0.0.0.0
  if (h5 === 0xffff && ((h6 >>> 8) === 127 || (h6 === 0 && h7 === 0))) return true;
  return false;
}

function isIgnoredExampleHost(host: string): boolean {
  const lower = host.toLowerCase();
  if (IGNORED_EXAMPLE_DOMAINS.has(lower)) return true;
  if (lower.startsWith("www.")) {
    return IGNORED_EXAMPLE_DOMAINS.has(lower.slice(4));
  }
  return false;
}

function isIgnoredUrlHost(host: string): boolean {
  const lower = host.toLowerCase();
  if (lower === "localhost") return true;
  if (isIgnoredIpv4(lower)) return true;
  if (lower.startsWith("[") && lower.endsWith("]")) {
    const hextets = parseIpv6Hextets(lower.slice(1, -1));
    if (hextets && isLoopbackOrUnspecifiedIpv6(hextets)) return true;
  }
  return false;
}

function isValidAsnNumber(digits: string): boolean {
  const num = Number(digits);
  return Number.isInteger(num) && num >= 1 && num <= 4_294_967_295;
}

export function detectNetwork(
  text: string,
  ignoreLocalhostIps: boolean
): DetectionCandidate[] {
  const out: DetectionCandidate[] = [];
  const hasDot = text.includes(".");
  const hasColon = text.includes(":");

  if (text.includes("://")) {
    execGlobal(URL_RE, text, (match) => {
      const raw = match[0];
      if (!raw) return;

      const trimmedEnd = trimBalancedTrailing(
        text,
        match.index,
        match.index + raw.length,
        URL_TRAILING_CHARS
      );
      if (trimmedEnd <= match.index) return;

      const value = text.slice(match.index, trimmedEnd);
      const host = match.groups?.["host"] ?? "";
      const hasUserInfo = Boolean(match.groups?.["userinfo"]);
      const isSingleLabelHost =
        !host.includes(".") && !host.startsWith("[") && host.toLowerCase() !== "localhost";
      if (isSingleLabelHost && !hasUserInfo) {
        return;
      }

      if (host.startsWith("[") && host.endsWith("]")) {
        const inner = host.slice(1, -1);
        if (!parseIpv6Hextets(inner)) return;
      }

      if (ignoreLocalhostIps && !hasUserInfo && isIgnoredUrlHost(host)) {
        return;
      }

      if (!hasUserInfo && isIgnoredExampleHost(host)) {
        return;
      }

      out.push({
        start: match.index,
        end: trimmedEnd,
        category: "URL",
        value,
        priority: 75,
        rule: "network.url",
      });
    });
  }

  if (hasDot) {
    execGlobal(IPV4_RE, text, (match) => {
      const value = match[0];
      if (!value) return;
      if (ignoreLocalhostIps && isIgnoredIpv4(value)) return;
      out.push({
        start: match.index,
        end: match.index + value.length,
        category: "IPV4",
        value,
        priority: 60,
        rule: "network.ipv4",
      });
    });
  }

  if (hasColon) {
    execGlobal(IPV6_CANDIDATE_RE, text, (match) => {
      const value = match[0];
      if (!value) return;
      const hextets = parseIpv6Hextets(value);
      if (!hextets) return;
      if (ignoreLocalhostIps && isLoopbackOrUnspecifiedIpv6(hextets)) return;
      out.push({
        start: match.index,
        end: match.index + value.length,
        category: "IPV6",
        value,
        priority: 60,
        rule: "network.ipv6",
      });
    });
  }

  if (hasColon || text.includes("-")) {
    execGlobal(MAC_RE, text, (match) => {
      const value = match[0];
      if (!value) return;
      out.push({
        start: match.index,
        end: match.index + value.length,
        category: "MAC",
        value,
        priority: 55,
        rule: "network.mac",
      });
    });
  }

  if (text.includes("AS")) {
    execGlobal(ASN_COMPACT_RE, text, (match) => {
      const digits = match[1];
      if (!digits || !isValidAsnNumber(digits)) return;
      const value = match[0];
      if (!value) return;
      out.push({
        start: match.index,
        end: match.index + value.length,
        category: "ASN",
        value,
        priority: 52,
        rule: "network.asn.compact",
      });
    });
  }

  if (text.includes("ASN") || text.includes("asn") || text.includes("Asn")) {
    execGlobal(ASN_LABELED_RE, text, (match) => {
      const digits = match[1];
      if (!digits || !isValidAsnNumber(digits)) return;
      const value = match[0];
      if (!value) return;
      out.push({
        start: match.index,
        end: match.index + value.length,
        category: "ASN",
        value,
        priority: 52,
        rule: "network.asn.labeled",
      });
    });
  }

  if (hasDot) {
    if (/www\./i.test(text)) {
      execGlobal(WWW_DOMAIN_RE, text, (match) => {
        const value = match[0];
        if (!value || isMaskToken(value) || isIgnoredExampleHost(value)) return;
        out.push({
          start: match.index,
          end: match.index + value.length,
          category: "DOMAIN",
          value,
          priority: 48,
          rule: "network.domain.www",
        });
      });
    }

    execGlobal(BARE_DOMAIN_RE, text, (match) => {
      const value = match[0];
      if (!value || isMaskToken(value) || isIgnoredExampleHost(value)) return;

      const labels = value.split(".");
      if (labels.length < 2) return;
      const first = labels[0]?.toLowerCase() ?? "";
      const last = labels[labels.length - 1]?.toLowerCase() ?? "";

      if (labels.length === 2 && AMBIGUOUS_PROPERTY_TLDS.has(last) && CODE_PROPERTY_PREFIXES.has(first)) {
        return;
      }

      // Require numeric labels alone not to pose as domains unless multi-char letters or IDN present.
      if (/^\d+(?:\.\d+)+$/.test(value)) return;

      // For non-ASCII domains with a pure ASCII generic TLD (e.g. "münchen.de"), allow;
      // all labels are already constrained to domain syntax by UNICODE_DOMAIN_LABEL_SRC.
      if (NON_ASCII_RE.test(value) && value.length < 4) return;

      out.push({
        start: match.index,
        end: match.index + value.length,
        category: "DOMAIN",
        value,
        priority: 48,
        rule: "network.domain.bare",
      });
    });
  }

  return out;
}
