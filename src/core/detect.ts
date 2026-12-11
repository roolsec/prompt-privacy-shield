import { detectCustomTerms } from "./detectors/custom.js";
import { detectFinancialAndContact } from "./detectors/financial-contact.js";
import { detectNetwork } from "./detectors/network.js";
import { detectPii } from "./detectors/pii.js";
import { detectSecrets } from "./detectors/secrets.js";
import { detectWallets } from "./detectors/wallets.js";
import { resolveOverlaps, splitAroundExistingTokens } from "./overlap.js";
import { applyRedaction, type ApplyRedactionOptions } from "./tokens.js";
import {
  DEFAULT_MAX_INPUT_LENGTH,
  type DetectPrivacyOptions,
  type DetectionCandidate,
  type PrivacyCategory,
  type RedactionResult,
} from "./types.js";

function toReadonlySet<T>(input?: ReadonlySet<T> | readonly T[]): ReadonlySet<T> | null {
  if (!input) return null;
  return input instanceof Set ? input : new Set(input);
}

export function detectPrivacyMatches(
  text: string,
  options: DetectPrivacyOptions = {}
): DetectionCandidate[] {
  if (typeof text !== "string") {
    throw new TypeError("Input text must be a string");
  }

  const maxInputLength = options.maxInputLength ?? DEFAULT_MAX_INPUT_LENGTH;
  if (!Number.isFinite(maxInputLength) || maxInputLength <= 0) {
    throw new RangeError("maxInputLength must be a positive finite number");
  }
  if (text.length > maxInputLength) {
    throw new RangeError(
      `Input text length (${text.length}) exceeds maximum (${maxInputLength})`
    );
  }
  if (text.length === 0) {
    return [];
  }

  const ignoreLocalhostIps = options.ignoreLocalhostIps ?? true;
  const disabled = toReadonlySet<PrivacyCategory>(options.disabledCategories);
  const excluded = toReadonlySet<string>(options.excludedValues);

  const rawCandidates: DetectionCandidate[] = [];
  const appendCandidates = (items: readonly DetectionCandidate[]): void => {
    for (const item of items) rawCandidates.push(item);
  };

  appendCandidates(detectCustomTerms(text, options.customTerms));
  if (!disabled?.has("PRIVKEY") || !disabled?.has("KEY") || !disabled?.has("PASS")) {
    appendCandidates(detectSecrets(text));
  }
  if (!disabled?.has("CARD") || !disabled?.has("EMAIL") || !disabled?.has("PHONE")) {
    appendCandidates(detectFinancialAndContact(text));
  }
  if (
    !disabled?.has("URL") ||
    !disabled?.has("DOMAIN") ||
    !disabled?.has("IPV4") ||
    !disabled?.has("IPV6") ||
    !disabled?.has("MAC") ||
    !disabled?.has("ASN")
  ) {
    appendCandidates(detectNetwork(text, ignoreLocalhostIps));
  }
  if (!disabled?.has("ADDRESS") || !disabled?.has("NAME")) {
    appendCandidates(detectPii(text));
  }
  if (!disabled?.has("WALLET")) {
    appendCandidates(detectWallets(text));
  }

  const filtered = rawCandidates.filter((candidate) => {
    if (disabled?.has(candidate.category)) return false;
    if (excluded?.has(candidate.value)) return false;
    return true;
  });

  const splitCandidates = splitAroundExistingTokens(text, filtered);
  const finalCandidates = excluded
    ? splitCandidates.filter((candidate) => !excluded.has(candidate.value))
    : splitCandidates;
  return resolveOverlaps(finalCandidates);
}

export function redactText(
  text: string,
  options: DetectPrivacyOptions & ApplyRedactionOptions = {}
): RedactionResult {
  const matches = detectPrivacyMatches(text, options);
  return applyRedaction(text, matches, options);
}
