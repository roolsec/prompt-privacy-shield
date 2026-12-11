export type PrivacyCategory =
  | "KEY"
  | "PASS"
  | "PRIVKEY"
  | "CARD"
  | "PHONE"
  | "EMAIL"
  | "IPV4"
  | "IPV6"
  | "MAC"
  | "ASN"
  | "URL"
  | "DOMAIN"
  | "NAME"
  | "ADDRESS"
  | "WALLET"
  | "OTHER";

export const PRIVACY_CATEGORIES: readonly PrivacyCategory[] = [
  "KEY",
  "PASS",
  "PRIVKEY",
  "CARD",
  "PHONE",
  "EMAIL",
  "IPV4",
  "IPV6",
  "MAC",
  "ASN",
  "URL",
  "DOMAIN",
  "NAME",
  "ADDRESS",
  "WALLET",
  "OTHER",
];

export const DEFAULT_MAX_INPUT_LENGTH = 512_000;
export const MAX_CUSTOM_TERMS = 500;
export const MAX_CUSTOM_TERM_LENGTH = 200;

export interface DetectionCandidate {
  start: number;
  end: number;
  category: PrivacyCategory;
  value: string;
  priority: number;
  rule: string;
}

export interface MaskEntry {
  token: string;
  original: string;
  category: PrivacyCategory;
}

export type TokenLookupSource =
  | ReadonlyMap<string, MaskEntry | string>
  | Readonly<Record<string, MaskEntry | string>>;

export interface CustomTermEntry {
  term: string;
  category: PrivacyCategory;
}

export interface DetectPrivacyOptions {
  ignoreLocalhostIps?: boolean;
  customTerms?: readonly CustomTermEntry[];
  disabledCategories?: ReadonlySet<PrivacyCategory> | readonly PrivacyCategory[];
  excludedValues?: ReadonlySet<string> | readonly string[];
  maxInputLength?: number;
}

export interface RedactionResult {
  maskedText: string;
  entries: MaskEntry[];
  matches: DetectionCandidate[];
}

export type CategorySummary = Partial<Record<PrivacyCategory, number>>;
