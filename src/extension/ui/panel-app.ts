import { normalizeTokenLength } from "../../core/tokens.js";
import { type PrivacyCategory } from "../../core/types.js";
import {
  LOCALE_OPTIONS,
  getCategoryLabel,
  getMessages,
  type LocaleCode,
} from "../../i18n/index.js";
import {
  SETTINGS_STORAGE_KEY,
  type ExtensionSettings,
  type ScopeMode,
  type SendActionMode,
  type ThemeMode,
  type UnmaskTextResponse,
  type VaultRecord,
  type VaultScopeSummary,
  type VaultStorageMode,
  type VaultStorageStats,
} from "../background/protocol.js";
import { VAULT_STORAGE_KEY } from "../background/vault.js";
import { DEFAULT_HOST_PERMISSIONS, REPOSITORY_URL } from "../manifests/manifest.js";
import { createSvgIcon, type IconName } from "../content/isolated/icons.js";
import { parseCustomOriginPattern } from "./origin-pattern.js";
import {
  AI_INSTRUCTION_TEXT,
  applyTheme,
  clearChildren,
  copyToClipboard,
  createCategorySelect,
  createEl,
  requestSingleOriginAccess,
  revokeSingleOriginAccess,
  sendRuntimeMessage,
} from "./shared-ui.js";

const DEFAULT_ORIGIN_PATTERNS = new Set(
  DEFAULT_HOST_PERMISSIONS.map((p) => p.toLowerCase())
);

function compareOriginPatterns(a: string, b: string): number {
  return a
    .replace(/\/\*+$/, "")
    .toLowerCase()
    .localeCompare(b.replace(/\/\*+$/, "").toLowerCase());
}

function normalizeOriginWithoutPort(origin: string): string {
  const lower = origin.toLowerCase();
  try {
    const parsed = new URL(lower);
    if (parsed.port) {
      return `${parsed.protocol}//${parsed.hostname}`;
    }
  } catch {
    // Ignore malformed origin.
  }
  return lower;
}

type PanelTab = "vault" | "terms" | "settings" | "about";
type SettingsSubTab = "general" | "categories" | "sites";

export function mountPrivacyPanel(): void {
  document.body.classList.add("pps-popup");

  const root = document.getElementById("app");
  let activeTab: PanelTab = "settings";
  let activeSettingsSubTab: SettingsSubTab = "general";
  let settings: ExtensionSettings | null = null;
  let scopes: VaultScopeSummary[] = [];
  let vaultStats: VaultStorageStats | null = null;
  let selectedScope = "";
  let entries: VaultRecord[] = [];
  let searchQuery = "";
  const revealedTokens = new Set<string>();
  let unmaskInput = "";
  let unmaskOutput = "";
  let statusMessage = "";
  let errorMessage = "";
  let grantedOptionalOrigins: string[] = [];
  let disabledBuiltInOrigins: string[] = [];
  let ungrantedBuiltInOrigins = new Set<string>();
  let bannerHost: HTMLDivElement | null = null;
  let dictCategory: PrivacyCategory = "OTHER";
  let loadSeq = 0;

  function updateBanners(): void {
    if (!bannerHost) {
      render();
      return;
    }
    clearChildren(bannerHost);
    if (errorMessage) {
      bannerHost.append(createEl("div", "pps-danger-box", errorMessage));
    }
    if (statusMessage) {
      bannerHost.append(createEl("div", "pps-status", statusMessage));
    }
  }

  function runPanelAction(task: Promise<unknown>): void {
    void task.catch((err: unknown) => {
      errorMessage = err instanceof Error ? err.message : String(err);
      updateBanners();
    });
  }

  function copyWithStatus(text: string, okMessage: string, failMessage: string): void {
    runPanelAction(
      copyToClipboard(text).then((ok) => {
        if (ok) {
          errorMessage = "";
          statusMessage = okMessage;
        } else {
          errorMessage = failMessage;
          statusMessage = "";
        }
        updateBanners();
      })
    );
  }

  async function loadState(): Promise<void> {
    const seq = ++loadSeq;
    try {
      const nextSettings = await sendRuntimeMessage<ExtensionSettings>({ type: "SETTINGS_GET" });
      if (seq !== loadSeq) return;
      const nextScopes = await sendRuntimeMessage<VaultScopeSummary[]>({
        type: "VAULT_LIST_SCOPES",
      });
      if (seq !== loadSeq) return;
      let nextVaultStats: VaultStorageStats;
      try {
        nextVaultStats = await sendRuntimeMessage<VaultStorageStats>({
          type: "VAULT_GET_STATS",
        });
      } catch {
        nextVaultStats = {
          scopeCount: nextScopes.length,
          entryCount: nextScopes.reduce((sum, s) => sum + s.entryCount, 0),
          usedBytes: -1,
          quotaBytes: 10 * 1024 * 1024,
        };
      }
      if (seq !== loadSeq) return;

      const scopeModeChanged = settings !== null && nextSettings.scopeMode !== settings.scopeMode;
      let nextSelectedScope = scopeModeChanged ? "" : selectedScope;
      if (!nextSelectedScope) {
        const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
        if (seq !== loadSeq) return;
        const tab = tabs[0];
        if (tab?.url && (tab.url.startsWith("https://") || tab.url.startsWith("http://"))) {
          try {
            const res = await sendRuntimeMessage<{ scopeKey: string }>({
              type: "VAULT_RESOLVE_SCOPE",
              url: tab.url,
              ...(tab.id !== undefined ? { tabId: tab.id } : {}),
            });
            nextSelectedScope = res.scopeKey;
          } catch {
            nextSelectedScope = nextScopes[0]?.scopeKey ?? "";
          }
        } else {
          nextSelectedScope = nextScopes[0]?.scopeKey ?? "";
        }
        if (seq !== loadSeq) return;
      }

      const nextEntries = nextSelectedScope
        ? await sendRuntimeMessage<VaultRecord[]>({
            type: "VAULT_GET_SCOPE",
            scopeKey: nextSelectedScope,
          })
        : [];
      if (seq !== loadSeq) return;

      const disabledSet = new Set<string>();
      for (const entry of nextSettings.disabledOrigins) {
        disabledSet.add(entry.toLowerCase());
        disabledSet.add(normalizeOriginWithoutPort(entry));
      }
      let nextGrantedOptionalOrigins: string[] = [];
      let grantedSet: Set<string> | null = null;
      try {
        const perms = await chrome.permissions.getAll();
        nextGrantedOptionalOrigins = (perms.origins ?? [])
          .filter((pat) => !disabledSet.has(pat.replace(/\/\*+$/, "").toLowerCase()))
          .sort(compareOriginPatterns);
        grantedSet = new Set((perms.origins ?? []).map((p) => p.toLowerCase()));
      } catch {
        nextGrantedOptionalOrigins = [];
      }
      if (seq !== loadSeq) return;

      const nextDisabledBuiltInOrigins = DEFAULT_HOST_PERMISSIONS.filter(
        (pat) =>
          disabledSet.has(pat.replace(/\/\*+$/, "").toLowerCase()) ||
          (grantedSet !== null && !grantedSet.has(pat.toLowerCase()))
      ).sort(compareOriginPatterns);
      const nextUngrantedBuiltInOrigins = new Set(
        grantedSet === null
          ? []
          : DEFAULT_HOST_PERMISSIONS.filter((pat) => !grantedSet.has(pat.toLowerCase())).map((pat) =>
              pat.toLowerCase()
            )
      );

      settings = nextSettings;
      scopes = nextScopes;
      vaultStats = nextVaultStats;
      selectedScope = nextSelectedScope;
      entries = nextEntries;
      grantedOptionalOrigins = nextGrantedOptionalOrigins;
      disabledBuiltInOrigins = nextDisabledBuiltInOrigins;
      ungrantedBuiltInOrigins = nextUngrantedBuiltInOrigins;

      render();
    } catch (err: unknown) {
      if (seq !== loadSeq) return;
      errorMessage = err instanceof Error ? err.message : String(err);
      if (settings && bannerHost) updateBanners();
      else render();
    }
  }

  async function updateSettings(patch: Partial<ExtensionSettings>): Promise<void> {
    try {
      errorMessage = "";
      const prevScopeMode = settings?.scopeMode;
      settings = await sendRuntimeMessage<ExtensionSettings>({
        type: "SETTINGS_UPDATE",
        patch,
      });
      if (prevScopeMode !== undefined && settings.scopeMode !== prevScopeMode) {
        selectedScope = "";
      }
      await loadState();
    } catch (err: unknown) {
      errorMessage = err instanceof Error ? err.message : String(err);
      updateBanners();
    }
  }

  function renderEntriesList(listEl: HTMLElement): void {
    if (!settings) return;
    const msg = getMessages(settings.locale);
    clearChildren(listEl);

    const q = searchQuery.trim().toLowerCase();
    const filtered = entries.filter((item) => {
      if (!q) return true;
      return (
        item.token.toLowerCase().includes(q) ||
        item.original.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });

    if (filtered.length === 0) {
      listEl.append(createEl("div", "pps-muted", msg.vault.empty));
      return;
    }

    for (const item of filtered) {
      const row = createEl("div", "pps-entry");
      const top = createEl("div", "pps-row");
      const catLabel = getCategoryLabel(settings.locale, item.category) ?? item.category;
      top.append(createEl("span", "pps-muted", catLabel));
      top.append(createEl("span", "pps-mono", item.token));
      row.append(top);

      const isRevealed = revealedTokens.has(item.token);
      row.append(
        createEl(
          "div",
          "pps-mono",
          isRevealed ? item.original : "•".repeat(Math.min(16, item.original.length))
        )
      );

      const btns = createEl("div", "pps-row");
      const toggleBtn = createEl(
        "button",
        undefined,
        isRevealed ? msg.common.hide : msg.common.show
      );
      toggleBtn.type = "button";
      toggleBtn.addEventListener("click", () => {
        if (isRevealed) revealedTokens.delete(item.token);
        else revealedTokens.add(item.token);
        renderEntriesList(listEl);
      });

      const copyBtn = createEl("button", undefined, msg.common.copyOriginal);
      copyBtn.type = "button";
      copyBtn.addEventListener("click", () => {
        copyWithStatus(item.original, msg.notices.originalCopied, msg.notices.copyFailed);
      });

      const delBtn = createEl("button", "pps-danger", msg.common.delete);
      delBtn.type = "button";
      delBtn.addEventListener("click", () => {
        runPanelAction(
          sendRuntimeMessage({
            type: "VAULT_DELETE_ENTRY",
            scopeKey: selectedScope,
            token: item.token,
          }).then(() => {
            selectedScope = "";
            errorMessage = "";
            return loadState();
          })
        );
      });

      btns.append(toggleBtn, copyBtn, delBtn);
      row.append(btns);
      listEl.append(row);
    }
  }

  function renderVaultTab(container: HTMLElement): void {
    if (!settings) return;
    const msg = getMessages(settings.locale);

    const scopeCard = createEl("div", "pps-card");
    const stats = vaultStats ?? {
      scopeCount: scopes.length,
      entryCount: scopes.reduce((sum, s) => sum + s.entryCount, 0),
      usedBytes: -1,
      quotaBytes: 10 * 1024 * 1024,
    };
    const formatSize = (bytes: number): string =>
      bytes >= 1024 * 1024
        ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
        : `${Math.max(1, Math.round(bytes / 1024))} KB`;
    const sizePart =
      stats.usedBytes >= 0
        ? ` · ${msg.vault.storageLabel}: ${stats.usedBytes === 0 ? "0 KB" : formatSize(stats.usedBytes)} / ${formatSize(stats.quotaBytes)}`
        : "";
    scopeCard.append(
      createEl(
        "div",
        "pps-muted",
        `${msg.vault.scopesLabel}: ${stats.scopeCount} · ${msg.vault.tokensLabel}: ${stats.entryCount}${sizePart}`
      )
    );
    if (stats.usedBytes >= stats.quotaBytes * 0.8) {
      scopeCard.append(createEl("div", "pps-warn-box", msg.vault.nearLimitWarning));
    }
    scopeCard.append(createEl("label", undefined, msg.vault.scopeSelectLabel));

    const scopeSelect = createEl("select");
    const scopeOptions = new Set<string>(scopes.map((s) => s.scopeKey));
    if (selectedScope) scopeOptions.add(selectedScope);

    for (const sk of scopeOptions) {
      const count = scopes.find((s) => s.scopeKey === sk)?.entryCount ?? 0;
      const opt = createEl("option", undefined, `${sk} (${count})`);
      opt.value = sk;
      opt.selected = sk === selectedScope;
      scopeSelect.append(opt);
    }
    scopeSelect.addEventListener("change", () => {
      selectedScope = scopeSelect.value;
      void loadState();
    });
    scopeCard.append(scopeSelect);

    const searchInput = createEl("input");
    searchInput.type = "text";
    searchInput.placeholder = msg.vault.searchPlaceholder;
    searchInput.value = searchQuery;
    searchInput.addEventListener("input", () => {
      searchQuery = searchInput.value;
      renderEntriesList(listEl);
    });
    scopeCard.append(searchInput);

    const btnRow = createEl("div", "pps-row");
    const clearScopeBtn = createEl("button", "pps-danger", msg.common.delete);
    clearScopeBtn.type = "button";
    clearScopeBtn.disabled = !selectedScope;
    clearScopeBtn.addEventListener("click", () => {
      if (!selectedScope) return;
      runPanelAction(
        sendRuntimeMessage({
          type: "VAULT_CLEAR_SCOPE",
          scopeKey: selectedScope,
        }).then(() => {
          selectedScope = "";
          errorMessage = "";
          return loadState();
        })
      );
    });

    let confirmBox: HTMLDivElement | null = null;
    const clearAllBtn = createEl("button", "pps-danger", msg.common.clearAll);
    clearAllBtn.type = "button";
    clearAllBtn.addEventListener("click", () => {
      if (confirmBox) return;
      const box = createEl("div", "pps-warn-box pps-col");
      box.append(createEl("div", undefined, msg.confirm.clearVault));
      const confirmRow = createEl("div", "pps-row");
      const confirmClearBtn = createEl("button", "pps-danger", msg.common.clearAll);
      confirmClearBtn.type = "button";
      confirmClearBtn.addEventListener("click", () => {
        box.remove();
        confirmBox = null;
        runPanelAction(
          sendRuntimeMessage({ type: "VAULT_CLEAR_ALL" }).then(() => {
            selectedScope = "";
            errorMessage = "";
            return loadState();
          })
        );
      });
      const cancelClearBtn = createEl("button", undefined, msg.common.close);
      cancelClearBtn.type = "button";
      cancelClearBtn.addEventListener("click", () => {
        box.remove();
        confirmBox = null;
      });
      confirmRow.append(cancelClearBtn, confirmClearBtn);
      box.append(confirmRow);
      confirmBox = box;
      scopeCard.append(box);
    });
    btnRow.append(clearScopeBtn, clearAllBtn);
    scopeCard.append(btnRow);
    container.append(scopeCard);

    const listEl = createEl("div", "pps-list");
    renderEntriesList(listEl);
    container.append(listEl);

    const restoreCard = createEl("div", "pps-card");
    restoreCard.append(createEl("label", undefined, msg.common.restore));
    const inputBox = createEl("textarea");
    inputBox.value = unmaskInput;
    inputBox.placeholder = msg.vault.restorePlaceholder;
    inputBox.addEventListener("input", () => {
      unmaskInput = inputBox.value;
    });

    const outputBox = createEl("textarea");
    outputBox.readOnly = true;
    outputBox.value = unmaskOutput;

    const restoreActions = createEl("div", "pps-row");
    const restoreBtn = createEl("button", "pps-primary", msg.common.restore);
    restoreBtn.type = "button";
    restoreBtn.disabled = !selectedScope;
    restoreBtn.addEventListener("click", () => {
      if (!selectedScope) return;
      runPanelAction(
        sendRuntimeMessage<UnmaskTextResponse>({
          type: "VAULT_UNMASK_TEXT",
          scopeKey: selectedScope,
          text: unmaskInput,
        }).then((res) => {
          errorMessage = "";
          unmaskOutput = res.unmaskedText;
          outputBox.value = unmaskOutput;
          updateBanners();
        })
      );
    });

    const copyBtn = createEl("button", undefined, msg.common.copyOriginal);
    copyBtn.type = "button";
    copyBtn.addEventListener("click", () => {
      copyWithStatus(unmaskOutput, msg.notices.copied, msg.notices.copyFailed);
    });
    restoreActions.append(restoreBtn, copyBtn);
    restoreCard.append(inputBox, restoreActions, outputBox);
    container.append(restoreCard);
  }

  function renderListEditor(
    container: HTMLElement,
    title: string,
    description: string,
    placeholder: string,
    emptyText: string,
    items: readonly string[],
    onSave: (next: string[]) => Promise<void>
  ): void {
    if (!settings) return;
    const msg = getMessages(settings.locale);

    const card = createEl("div", "pps-card");
    card.append(createEl("label", undefined, title));
    card.append(createEl("div", "pps-muted", description));

    const addRow = createEl("div", "pps-row");
    const input = createEl("input");
    input.type = "text";
    input.placeholder = placeholder;
    const addBtn = createEl("button", "pps-primary", msg.common.add);
    addBtn.type = "button";
    const submit = (): void => {
      const val = input.value.trim();
      if (val.length < 2) {
        errorMessage = msg.notices.termMinLength;
        statusMessage = "";
        updateBanners();
        return;
      }
      if (!items.includes(val)) {
        void onSave([...items, val]);
      }
    };
    addBtn.addEventListener("click", submit);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        submit();
      }
    });
    addRow.append(input, addBtn);
    card.append(addRow);

    if (items.length === 0) {
      card.append(createEl("div", "pps-muted", emptyText));
    } else {
      const chips = createEl("div", "pps-chip-list");
      for (const term of items) {
        const chip = createEl("span", "pps-chip");
        chip.append(createEl("span", undefined, term));
        const rm = createEl("button", undefined, "×");
        rm.type = "button";
        rm.setAttribute("aria-label", `${msg.terms.deleteAria}: ${term}`);
        rm.addEventListener("click", () => {
          void onSave(items.filter((x) => x !== term));
        });
        chip.append(rm);
        chips.append(chip);
      }
      card.append(chips);
    }

    container.append(card);
  }

  function renderTermsTab(container: HTMLElement): void {
    if (!settings) return;
    const current = settings;
    const msg = getMessages(current.locale);

    const dictCard = createEl("div", "pps-card");
    dictCard.append(
      createEl(
        "div",
        "pps-muted",
        `${msg.extension.tabTerms}: ${current.customTerms.length} · ${msg.terms.exclusionsTitle}: ${current.excludedValues.length}`
      )
    );
    dictCard.append(createEl("label", undefined, msg.terms.title));
    dictCard.append(createEl("div", "pps-muted", msg.terms.description));

    const addRow = createEl("div", "pps-row");
    const input = createEl("input");
    input.type = "text";
    input.placeholder = msg.terms.termPlaceholder;
    const catSelect = createCategorySelect(current.locale, dictCategory, "pps-select-compact");
    catSelect.addEventListener("change", () => {
      dictCategory = catSelect.value as PrivacyCategory;
    });
    const addBtn = createEl("button", "pps-primary", msg.common.add);
    addBtn.type = "button";
    const submitTerm = (): void => {
      const val = input.value.trim();
      if (val.length < 2) {
        errorMessage = msg.notices.termMinLength;
        statusMessage = "";
        updateBanners();
        return;
      }
      const lower = val.toLowerCase();
      const nextTerms = [
        ...current.customTerms.filter((x) => x.term.toLowerCase() !== lower),
        { term: val, category: catSelect.value as PrivacyCategory },
      ];
      void updateSettings({ customTerms: nextTerms });
    };
    addBtn.addEventListener("click", submitTerm);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        submitTerm();
      }
    });
    addRow.append(input, catSelect, addBtn);
    dictCard.append(addRow);

    if (current.customTerms.length === 0) {
      dictCard.append(createEl("div", "pps-muted", msg.terms.empty));
    } else {
      const chips = createEl("div", "pps-chip-list");
      for (const item of current.customTerms) {
        const chip = createEl("span", "pps-chip");
        chip.append(createEl("span", undefined, item.term));
        chip.append(
          createEl(
            "span",
            "pps-muted",
            getCategoryLabel(current.locale, item.category) ?? item.category
          )
        );
        const rm = createEl("button", undefined, "×");
        rm.type = "button";
        rm.setAttribute("aria-label", `${msg.terms.deleteAria}: ${item.term}`);
        rm.addEventListener("click", () => {
          void updateSettings({
            customTerms: current.customTerms.filter((x) => x.term !== item.term),
          });
        });
        chip.append(rm);
        chips.append(chip);
      }
      dictCard.append(chips);
    }

    container.append(dictCard);

    renderListEditor(
      container,
      msg.terms.exclusionsTitle,
      msg.terms.exclusionsDescription,
      msg.terms.exclusionsPlaceholder,
      msg.terms.exclusionsEmpty,
      current.excludedValues,
      (excludedValues) => updateSettings({ excludedValues })
    );
  }

  function renderSettingsTab(container: HTMLElement): void {
    if (!settings) return;
    const current = settings;
    const msg = getMessages(current.locale);

    const subTabs = createEl("div", "pps-seg-group pps-subtabs");
    for (const [subId, label] of [
      ["general", msg.extension.settingsSubGeneral],
      ["categories", msg.extension.settingsSubCategories],
      ["sites", msg.extension.settingsSubSites],
    ] as const) {
      const subBtn = createEl(
        "button",
        `pps-seg-btn ${activeSettingsSubTab === subId ? "pps-seg-btn-active" : ""}`,
        label
      );
      subBtn.type = "button";
      subBtn.setAttribute("data-subtab", subId);
      subBtn.addEventListener("click", () => {
        activeSettingsSubTab = subId;
        render();
      });
      subTabs.append(subBtn);
    }
    container.append(subTabs);

    if (activeSettingsSubTab === "general") {
      const protectionCard = createEl("div", "pps-card");
      protectionCard.append(
        createEl("div", "pps-section-title", msg.extension.settingsGroupProtection)
      );

      const enabledRow = createEl("div", "pps-row");
      enabledRow.append(createEl("label", undefined, msg.extension.toggleEnabled));
      const enabledToggle = createEl("input");
      enabledToggle.type = "checkbox";
      enabledToggle.checked = current.enabled;
      enabledToggle.addEventListener("change", () => {
        void updateSettings({ enabled: enabledToggle.checked });
      });
      enabledRow.append(enabledToggle);
      protectionCard.append(enabledRow);

      const actionCol = createEl("div", "pps-col");
      actionCol.append(createEl("label", undefined, msg.extension.settingsActionLabel));
      const actionSelect = createEl("select");
      for (const [val, label] of [
        ["block", msg.extension.settingsActionBlock],
        ["confirm", msg.extension.settingsActionConfirm],
        ["auto", msg.extension.settingsActionAuto],
        ["allow", msg.extension.settingsActionAllow],
      ] as const) {
        const opt = createEl("option", undefined, label);
        opt.value = val;
        opt.selected = current.sendAction === val;
        actionSelect.append(opt);
      }
      actionSelect.addEventListener("change", () => {
        void updateSettings({ sendAction: actionSelect.value as SendActionMode });
      });
      actionCol.append(actionSelect);
      protectionCard.append(actionCol);

      const pauseCol = createEl("div", "pps-col");
      pauseCol.append(createEl("label", undefined, msg.extension.settingsPauseLabel));
      const pauseRow = createEl("div", "pps-row");
      const pauseInput = createEl("input");
      pauseInput.type = "number";
      pauseInput.min = "0";
      pauseInput.max = "3600";
      pauseInput.value = String(current.pauseSeconds);
      pauseInput.addEventListener("change", () => {
        void updateSettings({ pauseSeconds: Number(pauseInput.value) });
      });
      pauseRow.append(pauseInput, createEl("span", "pps-muted", msg.extension.settingsPauseUnit));
      pauseCol.append(pauseRow);
      pauseCol.append(createEl("div", "pps-muted", msg.extension.settingsPauseHint));
      protectionCard.append(pauseCol);

      const scopeCol = createEl("div", "pps-col");
      scopeCol.append(createEl("label", undefined, msg.extension.settingsScopeLabel));
      const scopeSelect = createEl("select");
      for (const [val, label] of [
        ["dialog", msg.extension.settingsScopeDialog],
        ["site", msg.extension.settingsScopeSite],
        ["global", msg.extension.settingsScopeGlobal],
      ] as const) {
        const opt = createEl("option", undefined, label);
        opt.value = val;
        opt.selected = current.scopeMode === val;
        scopeSelect.append(opt);
      }
      scopeSelect.addEventListener("change", () => {
        void updateSettings({ scopeMode: scopeSelect.value as ScopeMode });
      });
      scopeCol.append(scopeSelect);
      scopeCol.append(
        createEl("div", "pps-muted pps-preline", msg.extension.settingsScopeHint)
      );
      protectionCard.append(scopeCol);
      container.append(protectionCard);

      const privacyCard = createEl("div", "pps-card");
      privacyCard.append(
        createEl("div", "pps-section-title", msg.extension.settingsGroupPrivacy)
      );

      const storageCol = createEl("div", "pps-col");
      storageCol.append(createEl("label", undefined, msg.extension.settingsStorageLabel));
      const storageSelect = createEl("select");
      for (const [val, label] of [
        ["session", msg.extension.settingsStorageSession],
        ["local", msg.extension.settingsStorageLocal],
      ] as const) {
        const opt = createEl("option", undefined, label);
        opt.value = val;
        opt.selected = current.vaultStorageMode === val;
        storageSelect.append(opt);
      }
      storageSelect.addEventListener("change", () => {
        void updateSettings({ vaultStorageMode: storageSelect.value as VaultStorageMode });
      });
      storageCol.append(storageSelect);
      privacyCard.append(storageCol);

      const tokenCol = createEl("div", "pps-col");
      tokenCol.append(createEl("label", undefined, msg.extension.settingsTokenLengthLabel));
      const tokenRow = createEl("div", "pps-row");
      const tokenInput = createEl("input");
      tokenInput.type = "number";
      tokenInput.min = "6";
      tokenInput.max = "20";
      tokenInput.value = String(current.tokenLength);
      tokenInput.addEventListener("change", () => {
        void updateSettings({ tokenLength: normalizeTokenLength(Number(tokenInput.value)) });
      });
      tokenRow.append(
        tokenInput,
        createEl("span", "pps-muted", msg.extension.settingsTokenLengthUnit)
      );
      tokenCol.append(tokenRow);
      privacyCard.append(tokenCol);

      const domRow = createEl("div", "pps-row");
      domRow.append(createEl("label", undefined, msg.extension.toggleDirectDomUnmask));
      const domToggle = createEl("input");
      domToggle.type = "checkbox";
      domToggle.checked = current.directDomUnmask;
      domToggle.addEventListener("change", () => {
        void updateSettings(
          domToggle.checked
            ? { directDomUnmask: true }
            : { directDomUnmask: false, unmaskInSandboxes: false }
        );
      });
      domRow.append(domToggle);
      privacyCard.append(domRow);
      privacyCard.append(createEl("div", "pps-warn-box", msg.extension.directDomUnmaskWarning));

      const sandboxRow = createEl("div", "pps-row");
      sandboxRow.append(createEl("label", undefined, msg.extension.toggleUnmaskInSandboxes));
      const sandboxToggle = createEl("input");
      sandboxToggle.type = "checkbox";
      sandboxToggle.checked = current.unmaskInSandboxes;
      sandboxToggle.disabled = !current.directDomUnmask;
      sandboxToggle.addEventListener("change", () => {
        void updateSettings({ unmaskInSandboxes: sandboxToggle.checked });
      });
      sandboxRow.append(sandboxToggle);
      privacyCard.append(sandboxRow);
      privacyCard.append(createEl("div", "pps-warn-box", msg.extension.unmaskInSandboxesWarning));
      container.append(privacyCard);

      const interfaceCard = createEl("div", "pps-card");
      interfaceCard.append(
        createEl("div", "pps-section-title", msg.extension.settingsGroupInterface)
      );

      const langCol = createEl("div", "pps-col");
      langCol.append(createEl("label", undefined, msg.extension.settingsLanguage));
      const langSelect = createEl("select");
      for (const item of LOCALE_OPTIONS) {
        const opt = createEl("option", undefined, item.label);
        opt.value = item.value;
        opt.selected = current.locale === item.value;
        langSelect.append(opt);
      }
      langSelect.addEventListener("change", () => {
        void updateSettings({ locale: langSelect.value as LocaleCode });
      });
      langCol.append(langSelect);
      interfaceCard.append(langCol);

      const themeRow = createEl("div", "pps-row");
      themeRow.append(createEl("label", undefined, msg.extension.themeLabel));
      const segGroup = createEl("div", "pps-seg-group");
      for (const [val, label] of [
        ["auto", msg.extension.themeAuto],
        ["light", msg.extension.themeLight],
        ["dark", msg.extension.themeDark],
      ] as const) {
        const segBtn = createEl(
          "button",
          `pps-seg-btn ${current.theme === val ? "pps-seg-btn-active" : ""}`,
          label
        );
        segBtn.type = "button";
        segBtn.addEventListener("click", () => {
          void updateSettings({ theme: val as ThemeMode });
        });
        segGroup.append(segBtn);
      }
      themeRow.append(segGroup);
      interfaceCard.append(themeRow);
      container.append(interfaceCard);
      return;
    }

    if (activeSettingsSubTab === "categories") {

    const catCard = createEl("div", "pps-card");
    const ipEnabled =
      !current.disabledCategories.includes("IPV4") ||
      !current.disabledCategories.includes("IPV6");
    const categoryGroups: readonly (readonly PrivacyCategory[])[] = [
      ["KEY", "PASS", "PRIVKEY"],
      ["NAME", "EMAIL", "PHONE", "ADDRESS", "CARD", "WALLET"],
      ["URL", "DOMAIN", "IPV4", "IPV6", "MAC", "ASN"],
      ["OTHER"],
    ];

    categoryGroups.forEach((group, groupIdx) => {
      if (groupIdx > 0) {
        catCard.append(createEl("div", "pps-divider"));
      }
      for (const cat of group) {
        const row = createEl("div", "pps-row");
        row.append(
          createEl("label", undefined, getCategoryLabel(current.locale, cat) ?? cat)
        );
        const cb = createEl("input");
        cb.type = "checkbox";
        cb.checked = !current.disabledCategories.includes(cat);
        cb.addEventListener("change", () => {
          const nextDisabled: PrivacyCategory[] = cb.checked
            ? current.disabledCategories.filter((c) => c !== cat)
            : [...current.disabledCategories, cat];
          void updateSettings({ disabledCategories: nextDisabled });
        });
        row.append(cb);
        catCard.append(row);
      }
    });

    catCard.append(createEl("div", "pps-divider"));
    const localRow = createEl("div", "pps-row");
    localRow.append(createEl("label", undefined, msg.extension.toggleIgnoreLocalhost));
    const localToggle = createEl("input");
    localToggle.type = "checkbox";
    localToggle.checked = current.ignoreLocalhostIps;
    localToggle.disabled = !ipEnabled;
    localToggle.addEventListener("change", () => {
      void updateSettings({ ignoreLocalhostIps: localToggle.checked });
    });
    localRow.append(localToggle);
    catCard.append(localRow);
    container.append(catCard);
    return;
    }

    const sitesCard = createEl("div", "pps-card");
    sitesCard.append(createEl("label", undefined, msg.extension.customSitesTitle));
    const siteRow = createEl("div", "pps-row");
    const siteInput = createEl("input");
    siteInput.type = "text";
    siteInput.placeholder = msg.extension.customSitesPlaceholder;
    const siteBtn = createEl("button", "pps-primary", msg.extension.customSitesAdd);
    siteBtn.type = "button";
    const enableOriginInSettings = async (
      origin: string,
      pattern?: string
    ): Promise<void> => {
      if (!settings) return;
      const originLower = origin.toLowerCase();
      const patternOrigin = pattern
        ? pattern.replace(/\/\*+$/, "").toLowerCase()
        : originLower;
      const isMatchingEntry = (entry: string): boolean => {
        const entryLower = entry.toLowerCase();
        return (
          entryLower === originLower ||
          entryLower === patternOrigin ||
          normalizeOriginWithoutPort(entryLower) === patternOrigin
        );
      };
      if (settings.disabledOrigins.some(isMatchingEntry)) {
        await sendRuntimeMessage<ExtensionSettings>({
          type: "SETTINGS_UPDATE",
          patch: {
            disabledOrigins: settings.disabledOrigins.filter((o) => !isMatchingEntry(o)),
          },
        });
      }
    };

    const requestBuiltInPermissionIfMissing = (
      origin: string,
      pattern: string
    ): Promise<boolean> | null => {
      // Must be invoked synchronously inside the click handler before any await,
      // otherwise Firefox drops the user-input activation for permissions.request.
      if (!ungrantedBuiltInOrigins.has(pattern.toLowerCase())) {
        return null;
      }
      return chrome.permissions.request({ origins: [pattern] }).then((granted) => {
        if (!granted) {
          throw new Error(`Permission denied for ${origin}`);
        }
        return true;
      });
    };

    const submitSiteInput = (): void => {
      let parsed: { origin: string; pattern: string };
      try {
        parsed = parseCustomOriginPattern(siteInput.value);
      } catch (err: unknown) {
        errorMessage = err instanceof Error ? err.message : String(err);
        updateBanners();
        return;
      }
      const { origin, pattern } = parsed;
      const isDefault = DEFAULT_ORIGIN_PATTERNS.has(pattern.toLowerCase());
      const permPromise = isDefault
        ? requestBuiltInPermissionIfMissing(origin, pattern)
        : requestSingleOriginAccess(siteInput.value);

      runPanelAction(
        (permPromise ?? Promise.resolve(true))
          .then(() => enableOriginInSettings(origin, pattern))
          .then(() => {
            statusMessage = `${origin} ${isDefault ? "enabled" : "granted"}`;
            errorMessage = "";
            return loadState();
          })
      );
    };

    siteBtn.addEventListener("click", submitSiteInput);
    siteInput.addEventListener("keydown", (e: KeyboardEvent) => {
      if (e.key === "Enter") {
        e.preventDefault();
        submitSiteInput();
      }
    });
    siteRow.append(siteInput, siteBtn);
    sitesCard.append(siteRow);
    if (grantedOptionalOrigins.length > 0 || disabledBuiltInOrigins.length > 0) {
      const chips = createEl("div", "pps-chip-list");
      for (const originPattern of grantedOptionalOrigins) {
        const displayOrigin = originPattern.replace(/\/\*+$/, "");
        const chip = createEl("span", "pps-chip");
        chip.append(createEl("span", "pps-mono", displayOrigin));
        const rmBtn = createEl("button", undefined, "×");
        rmBtn.type = "button";
        rmBtn.addEventListener("click", () => {
          const disableInSettings = async (): Promise<void> => {
            const originLower = displayOrigin.toLowerCase();
            if (settings && !settings.disabledOrigins.includes(originLower)) {
              await sendRuntimeMessage<ExtensionSettings>({
                type: "SETTINGS_UPDATE",
                patch: {
                  disabledOrigins: [...settings.disabledOrigins, originLower],
                },
              });
            }
          };
          if (DEFAULT_ORIGIN_PATTERNS.has(originPattern.toLowerCase())) {
            runPanelAction(
              disableInSettings().then(() => {
                statusMessage = `${displayOrigin} removed`;
                errorMessage = "";
                return loadState();
              })
            );
            return;
          }
          void revokeSingleOriginAccess(originPattern)
            .then(async ({ origin, removed }) => {
              if (!removed) {
                await disableInSettings();
              }
              statusMessage = `${origin} removed`;
              errorMessage = "";
              return loadState();
            })
            .catch(async () => {
              try {
                await disableInSettings();
                statusMessage = `${displayOrigin} removed`;
                errorMessage = "";
                await loadState();
              } catch (err: unknown) {
                errorMessage = err instanceof Error ? err.message : String(err);
                updateBanners();
              }
            });
        });
        chip.append(rmBtn);
        chips.append(chip);
      }
      for (const originPattern of disabledBuiltInOrigins) {
        const displayOrigin = originPattern.replace(/\/\*+$/, "");
        const chip = createEl("span", "pps-chip pps-chip-disabled");
        chip.append(createEl("span", "pps-mono", displayOrigin));
        const enableBtn = createEl("button", undefined, "+");
        enableBtn.type = "button";
        enableBtn.addEventListener("click", () => {
          const permPromise = requestBuiltInPermissionIfMissing(displayOrigin, originPattern);
          runPanelAction(
            (permPromise ?? Promise.resolve(true))
              .then(() => enableOriginInSettings(displayOrigin, originPattern))
              .then(() => {
                statusMessage = `${displayOrigin} enabled`;
                errorMessage = "";
                return loadState();
              })
          );
        });
        chip.append(enableBtn);
        chips.append(chip);
      }
      sitesCard.append(chips);
    }
    sitesCard.append(createEl("div", "pps-warn-box", msg.extension.securityNotice));
    container.append(sitesCard);
  }

  function renderAboutTab(container: HTMLElement): void {
    const msg = getMessages(settings?.locale ?? "en");
    const manifestVersion =
      typeof chrome.runtime.getManifest === "function"
        ? chrome.runtime.getManifest().version
        : undefined;

    const infoCard = createEl("div", "pps-card pps-col");
    const titleRow = createEl("div", "pps-row");
    titleRow.append(createEl("strong", undefined, msg.extension.tabAbout));
    if (manifestVersion !== undefined) {
      titleRow.append(createEl("span", "pps-muted", `v${manifestVersion}`));
    }
    infoCard.append(
      titleRow,
      createEl("div", "pps-muted", msg.extension.aboutSummary),
      createEl("div", "pps-muted", msg.extension.aboutLocalData)
    );

    const makeControlRow = (...parts: Array<string | IconName>): HTMLElement => {
      const row = createEl("div", "pps-muted pps-control-line");
      for (const part of parts) {
        if (part === "shieldCheck" || part === "power" || part === "minimize") {
          const badge = createEl("span", "pps-inline-icon");
          badge.append(createSvgIcon(part, 12));
          row.append(badge);
        } else {
          row.append(document.createTextNode(part));
        }
      }
      return row;
    };

    const controlsCard = createEl("div", "pps-card pps-col");
    controlsCard.append(
      createEl("div", "pps-section-title", msg.extension.aboutControlsTitle),
      makeControlRow(
        `${msg.extension.aboutControlToggle}: ${msg.extension.aboutActionDoubleClick} `,
        "shieldCheck",
        `; ${msg.extension.aboutActionSingleClick} `,
        "power"
      ),
      makeControlRow(
        `${msg.extension.aboutControlMenu}: ${msg.extension.aboutActionSingleClick} `,
        "shieldCheck"
      ),
      makeControlRow(
        `${msg.extension.aboutControlMinimize}: ${msg.extension.aboutActionSingleClick} `,
        "minimize"
      ),
      createEl("div", "pps-muted", msg.extension.hotkeysHint)
    );

    const indicatorsCard = createEl("div", "pps-card pps-col");
    indicatorsCard.append(
      createEl("div", "pps-section-title", msg.extension.aboutIndicatorsTitle),
      createEl("div", "pps-muted", msg.extension.aboutIndicatorState),
      createEl("div", "pps-muted", msg.extension.aboutIndicatorScope)
    );

    const disclaimerBox = createEl(
      "div",
      "pps-warn-box",
      msg.extension.aboutDisclaimer
    );

    const linkCard = createEl("div", "pps-card pps-col");
    const linkRow = createEl("div", "pps-row");
    const link = createEl(
      "a",
      "pps-link",
      REPOSITORY_URL.replace(/^https:\/\//, "")
    );
    link.href = REPOSITORY_URL;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    linkRow.append(createEl("span", undefined, msg.extension.aboutSourceLabel), link);
    linkCard.append(linkRow, createEl("div", "pps-muted", "roolsec · Apache-2.0"));

    container.append(
      infoCard,
      controlsCard,
      indicatorsCard,
      disclaimerBox,
      linkCard
    );
  }

  function render(): void {
    if (!root) return;
    if (!settings) {
      clearChildren(root);
      const header = createEl("div", "pps-header");
      header.append(createEl("h1", "pps-title", "Prompt Privacy Shield"));
      root.append(header);
      bannerHost = createEl("div");
      root.append(bannerHost);
      updateBanners();
      return;
    }
    const msg = getMessages(settings.locale);
    applyTheme(settings.theme);
    clearChildren(root);

    const header = createEl("div", "pps-header");
    const headerLeft = createEl("div", "pps-row");
    const isProtected = settings.enabled && settings.sendAction !== "allow";
    const scopeLabel =
      settings.scopeMode === "global"
        ? msg.extension.settingsScopeGlobal
        : settings.scopeMode === "site"
          ? msg.extension.settingsScopeSite
          : msg.extension.settingsScopeDialog;
    const stateLabel = !settings.enabled
      ? msg.common.off
      : settings.sendAction === "allow"
        ? msg.extension.statusHighlightOnly
        : "";
    const badge = createEl("span", "pps-badge");
    badge.setAttribute("data-scope", settings.scopeMode);
    badge.setAttribute("data-enabled", String(isProtected));
    badge.title = stateLabel ? `${stateLabel} · ${scopeLabel}` : scopeLabel;
    badge.append(createSvgIcon(settings.enabled ? "shieldCheck" : "shield", 15));
    headerLeft.append(badge, createEl("h1", "pps-title", "Prompt Privacy Shield"));

    const copyInstrBtn = createEl(
      "button",
      "pps-btn-compact",
      msg.extension.copyAiInstruction
    );
    copyInstrBtn.type = "button";
    copyInstrBtn.title = msg.extension.copyAiInstructionTitle;
    copyInstrBtn.addEventListener("click", () => {
      copyWithStatus(
        AI_INSTRUCTION_TEXT,
        msg.notices.instructionCopied,
        msg.notices.copyFailed
      );
    });
    header.append(headerLeft, copyInstrBtn);
    root.append(header);

    const tabs = createEl("div", "pps-tabs");
    for (const [tabId, label] of [
      ["terms", msg.extension.tabTerms],
      ["vault", msg.extension.tabVault],
      ["settings", msg.extension.tabSettings],
      ["about", "i"],
    ] as const) {
      const classes = [
        tabId === "about" ? "pps-tab-icon" : "",
        activeTab === tabId ? "pps-tab-active" : "",
      ]
        .filter(Boolean)
        .join(" ");
      const btn = createEl("button", classes || undefined, label);
      btn.type = "button";
      if (tabId === "about") {
        btn.title = msg.extension.tabAbout;
        btn.setAttribute("aria-label", msg.extension.tabAbout);
      }
      btn.addEventListener("click", () => {
        activeTab = tabId;
        render();
      });
      tabs.append(btn);
    }
    root.append(tabs);

    bannerHost = createEl("div");
    root.append(bannerHost);
    updateBanners();

    const body = createEl("div", "pps-col");
    if (activeTab === "vault") renderVaultTab(body);
    else if (activeTab === "terms") renderTermsTab(body);
    else if (activeTab === "about") renderAboutTab(body);
    else renderSettingsTab(body);
    root.append(body);
    root.append(createEl("div", "pps-footer", msg.extension.footerLocalNotice));
  }

  let pendingStorageReload = false;

  const isEditingInput = (): boolean => {
    if (!root) return false;
    const active = (root.ownerDocument ?? document).activeElement;
    return (
      active !== null &&
      root.contains(active) &&
      (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement)
    );
  };

  root?.addEventListener("focusout", () => {
    if (!pendingStorageReload) return;
    queueMicrotask(() => {
      if (pendingStorageReload && !isEditingInput()) {
        pendingStorageReload = false;
        void loadState();
      }
    });
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local" && areaName !== "session") return;
    const settingsChanged =
      areaName === "local" && Object.hasOwn(changes, SETTINGS_STORAGE_KEY);
    const vaultChanged = Object.hasOwn(changes, VAULT_STORAGE_KEY);
    if (!settingsChanged && !vaultChanged) return;
    if (isEditingInput()) {
      pendingStorageReload = true;
      return;
    }
    void loadState();
  });

  void loadState();

  if (typeof chrome.tabs?.sendMessage === "function") {
    void chrome.tabs
      .query({ active: true, currentWindow: true })
      .then((tabs) => {
        const tabId = tabs[0]?.id;
        if (tabId !== undefined) {
          return chrome.tabs.sendMessage(tabId, { type: "CLOSE_HUD_DRAWER" });
        }
        return undefined;
      })
      .catch(() => {});
  }
}
