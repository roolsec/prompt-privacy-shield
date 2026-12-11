import type { PrivacyCategory } from "../core/types.js";

export const SUPPORTED_LOCALES = [
  "zh",
  "en",
  "fr",
  "de",
  "it",
  "ja",
  "ko",
  "pl",
  "pt",
  "ru",
  "es",
  "uk",
] as const;

export type LocaleCode = (typeof SUPPORTED_LOCALES)[number];

export const DEFAULT_LOCALE: LocaleCode = "en";

export interface LocaleMessages {
  languageLabel: string;
  sendButtonKeywords: readonly string[];
  editSubmitKeywords: readonly string[];
  categories: Record<PrivacyCategory, string>;
  common: {
    restore: string;
    show: string;
    hide: string;
    doNotMask: string;
    skipThisTime: string;
    add: string;
    delete: string;
    close: string;
    clearAll: string;
    copyOriginal: string;
    addToDictionary: string;
    sendUnmasked: string;
    maskAndSend: string;
    send: string;
    off: string;
    secUnit: string;
  };
  banner: {
    selectedPrefix: string;
    maskedHeader: string;
    ignoreValueTitle: string;
    cancelMaskTitle: string;
    sendUnmaskedTitle: string;
    showDraftTooltip: string;
    maskDraftTooltip: string;
  };
  notices: {
    maskedBatch: string;
    hiddenAs: string;
    hiddenAsAddedToDict: string;
    restoredToken: string;
    restoredCount: string;
    noSensitiveData: string;
    excludedFromMasking: string;
    cancelledAndAddedToExclusions: string;
    originalCopied: string;
    copied: string;
    copyFailed: string;
    noActiveInput: string;
    inputEmpty: string;
    chatSecretsShown: string;
    chatSecretsHidden: string;
    termMinLength: string;
    instructionCopied: string;
    sendCancelled: string;
    sendBlocked: string;
    storageWriteFailed: string;
  };
  confirm: {
    sendUnmasked: string;
    clearVault: string;
  };
  vault: {
    searchPlaceholder: string;
    empty: string;
    restorePlaceholder: string;
    scopesLabel: string;
    tokensLabel: string;
    storageLabel: string;
    nearLimitWarning: string;
    scopeSelectLabel: string;
  };
  terms: {
    title: string;
    description: string;
    termPlaceholder: string;
    empty: string;
    deleteAria: string;
    deleteTitle: string;
    exclusionsTitle: string;
    exclusionsDescription: string;
    exclusionsPlaceholder: string;
    exclusionsEmpty: string;
    removeExclusionTitle: string;
  };
  extension: {
    tabTerms: string;
    tabVault: string;
    tabSettings: string;
    tabAbout: string;
    settingsSubGeneral: string;
    settingsSubCategories: string;
    settingsSubSites: string;
    settingsGroupProtection: string;
    settingsGroupPrivacy: string;
    settingsGroupInterface: string;
    aboutSummary: string;
    aboutLocalData: string;
    aboutDisclaimer: string;
    aboutSourceLabel: string;
    aboutControlsTitle: string;
    aboutActionDoubleClick: string;
    aboutActionSingleClick: string;
    aboutControlToggle: string;
    aboutControlMenu: string;
    aboutControlMinimize: string;
    aboutIndicatorsTitle: string;
    aboutIndicatorState: string;
    aboutIndicatorScope: string;
    footerLocalNotice: string;
    statusPaused: string;
    statusBlock: string;
    statusConfirm: string;
    statusAutoMask: string;
    statusHighlightOnly: string;
    statusGlobalScope: string;
    hideInChat: string;
    showInChat: string;
    showTokensInReplies: string;
    showOriginalsInReplies: string;
    openPanelTitle: string;
    openPanelOffTitle: string;
    openPanelGlobalTitle: string;
    powerPausedTitle: string;
    powerOffTitle: string;
    powerPauseForTitle: string;
    powerDisableTitle: string;
    minimizeTitle: string;
    settingsLanguage: string;
    settingsActionLabel: string;
    settingsActionBlock: string;
    settingsActionConfirm: string;
    settingsActionAuto: string;
    settingsActionAllow: string;
    settingsPauseLabel: string;
    settingsPauseUnit: string;
    settingsPauseHint: string;
    settingsScopeLabel: string;
    settingsScopeDialog: string;
    settingsScopeSite: string;
    settingsScopeGlobal: string;
    settingsScopeHint: string;
    settingsStorageLabel: string;
    settingsStorageSession: string;
    settingsStorageLocal: string;
    settingsTokenLengthLabel: string;
    settingsTokenLengthUnit: string;
    toggleEnabled: string;
    toggleDirectDomUnmask: string;
    directDomUnmaskWarning: string;
    toggleUnmaskInSandboxes: string;
    unmaskInSandboxesWarning: string;
    securityNotice: string;
    toggleIgnoreLocalhost: string;
    customSitesTitle: string;
    customSitesPlaceholder: string;
    customSitesAdd: string;
    themeLabel: string;
    themeAuto: string;
    themeLight: string;
    themeDark: string;
    hotkeysHint: string;
    copyAiInstruction: string;
    copyAiInstructionTitle: string;
    floatingSettingsNote: string;
  };
}
