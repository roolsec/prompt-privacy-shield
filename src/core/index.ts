export { detectPrivacyMatches, redactText } from "./detect.js";
export { resolveOverlaps, splitAroundExistingTokens } from "./overlap.js";
export {
  escapeRegExp,
  trimBalancedTrailing,
} from "./regex-utils.js";
export {
  TOKEN_ALPHABET,
  TOKEN_ID_DEFAULT_LEN,
  TOKEN_ID_MAX_LEN,
  TOKEN_ID_MIN_LEN,
  TOKEN_PREFIX,
  applyRedaction,
  countTokens,
  createMaskToken,
  findMaskTokenSpans,
  generateTokenId,
  isMaskToken,
  lookupTokenEntry,
  normalizeTokenLength,
  parseMaskToken,
  replaceExactValue,
  resolveTokenOriginal,
  summarizeCategories,
  unmaskText,
  type ApplyRedactionOptions,
  type ParsedMaskToken,
  type TokenSpan,
} from "./tokens.js";
export {
  DEFAULT_MAX_INPUT_LENGTH,
  MAX_CUSTOM_TERM_LENGTH,
  MAX_CUSTOM_TERMS,
  PRIVACY_CATEGORIES,
  type CategorySummary,
  type CustomTermEntry,
  type DetectPrivacyOptions,
  type DetectionCandidate,
  type MaskEntry,
  type PrivacyCategory,
  type RedactionResult,
  type TokenLookupSource,
} from "./types.js";
