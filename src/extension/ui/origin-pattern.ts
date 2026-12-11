const LOCALHOST_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);
const HAS_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:(?:\/\/|[^0-9])/;
const IPV4_RE =
  /^(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const DNS_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function isValidRfcHostname(hostname: string): boolean {
  if (!hostname || hostname.length > 253 || !hostname.includes(".")) {
    return false;
  }
  if (IPV4_RE.test(hostname)) {
    return true;
  }
  const labels = hostname.split(".");
  const tld = labels[labels.length - 1];
  if (!tld || /^\d+$/.test(tld)) {
    return false;
  }
  return labels.every((label) => DNS_LABEL_RE.test(label));
}

export function parseCustomOriginPattern(rawInput: string): {
  origin: string;
  pattern: string;
} {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error("Enter a valid site URL (e.g. chat.example.com)");
  }

  let candidate = trimmed;
  if (!HAS_SCHEME_RE.test(candidate)) {
    const hostPart = candidate.split("/")[0]?.toLowerCase() ?? "";
    const hostOnly = hostPart.startsWith("[")
      ? (hostPart.match(/^\[[^\]]+\]/)?.[0] ?? hostPart)
      : (hostPart.split(":")[0] ?? hostPart);
    const scheme = LOCALHOST_HOSTNAMES.has(hostOnly) ? "http://" : "https://";
    candidate = `${scheme}${candidate}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error("Invalid URL format");
  }

  const hostLower = parsed.hostname.toLowerCase();
  const isLocalhost = LOCALHOST_HOSTNAMES.has(hostLower);
  if (hostLower.includes("*")) {
    throw new Error(
      "Wildcards (*) are not supported; enter a single site hostname (e.g. chat.example.com)"
    );
  }
  if (!isLocalhost && !isValidRfcHostname(hostLower)) {
    throw new Error("Invalid host name");
  }

  const matchPattern = `${parsed.protocol}//${parsed.hostname}/*`;

  if (parsed.protocol === "https:") {
    return {
      origin: parsed.origin,
      pattern: matchPattern,
    };
  }

  if (parsed.protocol === "http:" && isLocalhost) {
    return {
      origin: parsed.origin,
      pattern: matchPattern,
    };
  }

  throw new Error(
    "Only HTTPS origins or HTTP localhost / 127.0.0.1 / [::1] are permitted"
  );
}
