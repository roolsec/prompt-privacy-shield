import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type {
  ExtensionSettings,
  VaultRecord,
  VaultScopeSummary,
} from "../../src/extension/background/protocol.js";
import { DEFAULT_EXTENSION_SETTINGS } from "../../src/extension/background/settings.js";
import { DEFAULT_HOST_PERMISSIONS } from "../../src/extension/manifests/manifest.js";
import { mountPrivacyPanel } from "../../src/extension/ui/panel-app.js";
import { getMessages } from "../../src/i18n/index.js";
import {
  installDomEnv,
  type DomEnv,
} from "../helpers/dom-env.js";

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function makeSettings(overrides: Partial<ExtensionSettings> = {}): ExtensionSettings {
  return {
    ...DEFAULT_EXTENSION_SETTINGS,
    unmaskInSandboxes: false,
    ...overrides,
  };
}

describe("ui/panel-app mountPrivacyPanel", () => {
  let env: DomEnv;
  let appRoot: HTMLElement;
  let currentSettings: ExtensionSettings;
  let currentScopes: VaultScopeSummary[];
  let currentEntries: VaultRecord[];
  let runtimeHandler: (msg: Record<string, unknown>) => Promise<unknown>;

  beforeEach(() => {
    env = installDomEnv();
    const rootEl = env.document.createElement("div");
    rootEl.id = "app";
    env.document.body.append(rootEl);
    appRoot = rootEl as unknown as HTMLElement;

    currentSettings = makeSettings();
    currentScopes = [
      {
        scopeKey: "dialog:https://chat.example.com:1",
        entryCount: 1,
        updatedAt: 1700000000000,
      },
    ];
    currentEntries = [
      {
        token: "MASK-EMAIL-K7M3Q5V2X4P6",
        original: "alice@example.org",
        category: "EMAIL",
        createdAt: 1700000000000,
      },
    ];

    runtimeHandler = async (msg) => {
      switch (msg["type"]) {
        case "SETTINGS_GET":
          return { ok: true, data: currentSettings };
        case "SETTINGS_UPDATE": {
          const patch = (msg["patch"] ?? {}) as Partial<ExtensionSettings>;
          currentSettings = { ...currentSettings, ...patch };
          return { ok: true, data: currentSettings };
        }
        case "VAULT_LIST_SCOPES":
          return { ok: true, data: currentScopes };
        case "VAULT_RESOLVE_SCOPE":
          return { ok: true, data: { scopeKey: currentScopes[0]?.scopeKey ?? "" } };
        case "VAULT_GET_SCOPE":
          return { ok: true, data: currentEntries };
        case "VAULT_UNMASK_TEXT": {
          const text = String(msg["text"] ?? "");
          return {
            ok: true,
            data: {
              unmaskedText: text.replace(
                "MASK-EMAIL-K7M3Q5V2X4P6",
                "alice@example.org"
              ),
              replacedCount: text.includes("MASK-EMAIL-K7M3Q5V2X4P6") ? 1 : 0,
            },
          };
        }
        case "VAULT_DELETE_ENTRY":
          currentEntries = currentEntries.filter((e) => e.token !== msg["token"]);
          return { ok: true, data: { deleted: true } };
        case "VAULT_CLEAR_SCOPE":
          currentEntries = [];
          return { ok: true, data: { cleared: true } };
        case "VAULT_CLEAR_ALL":
          currentEntries = [];
          currentScopes = [];
          return { ok: true, data: { cleared: true } };
        default:
          return { ok: true, data: {} };
      }
    };

    env.chrome.runtimeSendMessage = (raw: unknown) =>
      runtimeHandler(raw as Record<string, unknown>);
  });

  afterEach(() => {
    env.teardown();
  });

  function openSettingsSubTab(subId: "general" | "categories" | "sites"): void {
    const btn = appRoot.querySelector<HTMLButtonElement>(`button[data-subtab="${subId}"]`);
    assert.ok(btn, `expected settings subtab "${subId}"`);
    btn.click();
  }

  it("displays .pps-danger-box error (not blank #app) when initial SETTINGS_GET fails", async () => {
    runtimeHandler = async (msg) => {
      if (msg["type"] === "SETTINGS_GET") {
        return { ok: false, error: "Failed to load settings" };
      }
      return { ok: true, data: {} };
    };

    mountPrivacyPanel();
    await flushMicrotasks();

    const dangerBox = appRoot.querySelector(".pps-danger-box");
    assert.ok(dangerBox, "expected .pps-danger-box to be rendered");
    assert.equal(dangerBox.textContent, "Failed to load settings");
    assert.ok(appRoot.querySelector(".pps-header"));
  });

  it("renders and switches tabs, reveals/hides vault entries, and restores text via VAULT_UNMASK_TEXT", async () => {
    mountPrivacyPanel();
    await flushMicrotasks();

    const msg = getMessages("en");
    const tabButtons = Array.from(appRoot.querySelectorAll<HTMLButtonElement>(".pps-tabs button"));
    assert.equal(tabButtons.length, 4);
    assert.equal(tabButtons[0]?.textContent, msg.extension.tabTerms);
    assert.equal(tabButtons[1]?.textContent, msg.extension.tabVault);
    assert.equal(tabButtons[2]?.classList.contains("pps-tab-active"), true);
    const headerBadge = appRoot.querySelector<HTMLElement>(".pps-badge");
    assert.ok(headerBadge?.querySelector("svg"));
    assert.equal(headerBadge?.getAttribute("data-scope"), "dialog");
    assert.equal(headerBadge?.getAttribute("data-enabled"), "true");
    assert.equal(tabButtons[3]?.textContent, "i");
    assert.equal(tabButtons[3]?.getAttribute("aria-label"), msg.extension.tabAbout);

    // Switch to Vault tab (index 1)
    tabButtons[1]?.click();
    const activeTabButtons = Array.from(
      appRoot.querySelectorAll<HTMLButtonElement>(".pps-tabs button")
    );
    assert.equal(activeTabButtons[1]?.classList.contains("pps-tab-active"), true);

    const entryRow = appRoot.querySelector(".pps-entry");
    assert.ok(entryRow);
    assert.equal(entryRow.textContent?.includes("alice@example.org"), false);

    const entryButtons = Array.from(entryRow.querySelectorAll<HTMLButtonElement>("button"));
    const showBtn = entryButtons.find((b) => b.textContent === msg.common.show);
    assert.ok(showBtn);
    showBtn.click();

    const revealedEntry = appRoot.querySelector(".pps-entry");
    assert.ok(revealedEntry);
    assert.ok(revealedEntry.textContent?.includes("alice@example.org"));

    const hideBtn = Array.from(
      revealedEntry.querySelectorAll<HTMLButtonElement>("button")
    ).find((b) => b.textContent === msg.common.hide);
    assert.ok(hideBtn);
    hideBtn.click();
    assert.equal(
      appRoot.querySelector(".pps-entry")?.textContent?.includes("alice@example.org"),
      false
    );

    // Restore text via VAULT_UNMASK_TEXT
    const textareas = Array.from(appRoot.querySelectorAll<HTMLTextAreaElement>("textarea"));
    const inputBox = textareas[0];
    const outputBox = textareas[1];
    assert.ok(inputBox && outputBox);
    inputBox.value = "Send to MASK-EMAIL-K7M3Q5V2X4P6";
    inputBox.dispatchEvent(new Event("input", { bubbles: true }));

    const restoreBtn = Array.from(appRoot.querySelectorAll<HTMLButtonElement>("button")).find(
      (b) => b.textContent === msg.common.restore && b.classList.contains("pps-primary")
    );
    assert.ok(restoreBtn);
    restoreBtn.click();
    await flushMicrotasks();

    assert.equal(outputBox.value, "Send to alice@example.org");

    // Switch to Terms tab (index 0)
    const termsTabBtn = Array.from(
      appRoot.querySelectorAll<HTMLButtonElement>(".pps-tabs button")
    )[0];
    termsTabBtn?.click();
    assert.equal(
      Array.from(appRoot.querySelectorAll<HTMLButtonElement>(".pps-tabs button"))[0]?.classList.contains(
        "pps-tab-active"
      ),
      true
    );
  });

  it("catches async errors in updateSettings and vault actions into .pps-danger-box without unhandled rejections", async () => {
    let failAction = "";
    const baseHandler = runtimeHandler;
    runtimeHandler = async (msg) => {
      if (msg["type"] === failAction) {
        return { ok: false, error: `${failAction} failed` };
      }
      return baseHandler(msg);
    };

    mountPrivacyPanel();
    await flushMicrotasks();

    // 1. SETTINGS_UPDATE error
    failAction = "SETTINGS_UPDATE";
    const enabledToggle = appRoot.querySelector<HTMLInputElement>('input[type="checkbox"]');
    assert.ok(enabledToggle);
    enabledToggle.checked = false;
    enabledToggle.dispatchEvent(new Event("change", { bubbles: true }));
    await flushMicrotasks();
    assert.equal(appRoot.querySelector(".pps-danger-box")?.textContent, "SETTINGS_UPDATE failed");

    // Switch to Vault tab
    const vaultTabBtn = Array.from(
      appRoot.querySelectorAll<HTMLButtonElement>(".pps-tabs button")
    )[1];
    vaultTabBtn?.click();

    const msg = getMessages("en");

    // 2. VAULT_DELETE_ENTRY error
    failAction = "VAULT_DELETE_ENTRY";
    const entryDelBtn = Array.from(
      appRoot.querySelectorAll<HTMLButtonElement>(".pps-entry button.pps-danger")
    )[0];
    assert.ok(entryDelBtn);
    entryDelBtn.click();
    await flushMicrotasks();
    assert.equal(
      appRoot.querySelector(".pps-danger-box")?.textContent,
      "VAULT_DELETE_ENTRY failed"
    );

    // 3. VAULT_CLEAR_SCOPE error
    failAction = "VAULT_CLEAR_SCOPE";
    const clearScopeBtn = Array.from(
      appRoot.querySelectorAll<HTMLButtonElement>("button.pps-danger")
    ).find((b) => b.textContent === msg.common.delete);
    assert.ok(clearScopeBtn);
    clearScopeBtn.click();
    await flushMicrotasks();
    assert.equal(
      appRoot.querySelector(".pps-danger-box")?.textContent,
      "VAULT_CLEAR_SCOPE failed"
    );

    // 4. VAULT_CLEAR_ALL error (inline confirmation, avoiding window.confirm popup focus loss)
    failAction = "VAULT_CLEAR_ALL";
    const clearAllBtn = Array.from(
      appRoot.querySelectorAll<HTMLButtonElement>("button.pps-danger")
    ).find((b) => b.textContent === msg.common.clearAll);
    assert.ok(clearAllBtn);
    clearAllBtn.click();
    const confirmBox = appRoot.querySelector(".pps-warn-box");
    assert.ok(confirmBox, "expected inline clear-vault confirmation box");
    const confirmClearBtn = Array.from(
      confirmBox.querySelectorAll<HTMLButtonElement>("button.pps-danger")
    ).find((b) => b.textContent === msg.common.clearAll);
    assert.ok(confirmClearBtn, "expected inline confirm button");
    confirmClearBtn.click();
    await flushMicrotasks();
    assert.equal(
      appRoot.querySelector(".pps-danger-box")?.textContent,
      "VAULT_CLEAR_ALL failed"
    );

    // 5. VAULT_UNMASK_TEXT error
    failAction = "VAULT_UNMASK_TEXT";
    const restoreBtn = Array.from(appRoot.querySelectorAll<HTMLButtonElement>("button")).find(
      (b) => b.textContent === msg.common.restore && b.classList.contains("pps-primary")
    );
    assert.ok(restoreBtn);
    restoreBtn.click();
    await flushMicrotasks();
    assert.equal(
      appRoot.querySelector(".pps-danger-box")?.textContent,
      "VAULT_UNMASK_TEXT failed"
    );
  });

  it("updates status/error banners in-place via bannerHost without losing input element references or values", async () => {
    mountPrivacyPanel();
    await flushMicrotasks();
    openSettingsSubTab("sites");

    const msg = getMessages("en");

    // 1. Copy AI instruction in Settings tab preserves existing siteInput reference & value
    const siteInput = Array.from(
      appRoot.querySelectorAll<HTMLInputElement>('input[type="text"]')
    )[0];
    assert.ok(siteInput);
    siteInput.value = "https://local.llm";

    const copyInstrBtn = appRoot.querySelector<HTMLButtonElement>(".pps-btn-compact");
    assert.ok(copyInstrBtn);
    copyInstrBtn.click();
    await flushMicrotasks();

    const siteInputAfter = Array.from(
      appRoot.querySelectorAll<HTMLInputElement>('input[type="text"]')
    )[0];
    assert.equal(siteInputAfter, siteInput);
    assert.equal(siteInputAfter.value, "https://local.llm");
    assert.equal(appRoot.querySelector(".pps-status")?.textContent, msg.notices.instructionCopied);

    // 2. Submitting a < 2-char term in Dictionary updates bannerHost in-place without clearing input
    const termsTabBtn = Array.from(
      appRoot.querySelectorAll<HTMLButtonElement>(".pps-tabs button")
    )[0];
    termsTabBtn?.click();

    const dictInput = Array.from(
      appRoot.querySelectorAll<HTMLInputElement>('input[type="text"]')
    )[0];
    assert.ok(dictInput);
    dictInput.value = "x";

    const addBtn = Array.from(
      appRoot.querySelectorAll<HTMLButtonElement>("button.pps-primary")
    )[0];
    assert.ok(addBtn);
    addBtn.click();

    const dictInputAfter = Array.from(
      appRoot.querySelectorAll<HTMLInputElement>('input[type="text"]')
    )[0];
    assert.equal(dictInputAfter, dictInput);
    assert.equal(dictInputAfter.value, "x");
    assert.equal(appRoot.querySelector(".pps-danger-box")?.textContent, msg.notices.termMinLength);

    // 3. Copying original value in Vault tab updates bannerHost in-place without clearing restore textarea
    const vaultTabBtn = Array.from(
      appRoot.querySelectorAll<HTMLButtonElement>(".pps-tabs button")
    )[1];
    vaultTabBtn?.click();

    const restoreInput = Array.from(appRoot.querySelectorAll<HTMLTextAreaElement>("textarea"))[0];
    assert.ok(restoreInput);
    restoreInput.value = "draft in progress";

    const copyOrigBtn = Array.from(
      appRoot.querySelectorAll<HTMLButtonElement>(".pps-entry button")
    ).find((b) => b.textContent === msg.common.copyOriginal);
    assert.ok(copyOrigBtn);
    copyOrigBtn.click();
    await flushMicrotasks();

    const restoreInputAfter = Array.from(
      appRoot.querySelectorAll<HTMLTextAreaElement>("textarea")
    )[0];
    assert.equal(restoreInputAfter, restoreInput);
    assert.equal(restoreInputAfter.value, "draft in progress");
    assert.equal(appRoot.querySelector(".pps-status")?.textContent, msg.notices.originalCopied);
  });

  it("renders toggleUnmaskInSandboxes unchecked by default, updates via SETTINGS_UPDATE, and disables when directDomUnmask is off", async () => {
    mountPrivacyPanel();
    await flushMicrotasks();

    const msg = getMessages("en");
    const findCheckboxByLabel = (labelText: string): HTMLInputElement | undefined => {
      const rows = Array.from(appRoot.querySelectorAll(".pps-row"));
      for (const row of rows) {
        if (row.querySelector("label")?.textContent === labelText) {
          return row.querySelector<HTMLInputElement>('input[type="checkbox"]') ?? undefined;
        }
      }
      return undefined;
    };

    const sandboxCb = findCheckboxByLabel(msg.extension.toggleUnmaskInSandboxes);
    assert.ok(sandboxCb, "expected toggleUnmaskInSandboxes checkbox");
    assert.equal(sandboxCb.checked, false);
    assert.equal(sandboxCb.disabled, false);

    sandboxCb.checked = true;
    sandboxCb.dispatchEvent(new Event("change", { bubbles: true }));
    await flushMicrotasks();
    assert.equal(currentSettings.unmaskInSandboxes, true);

    const domCb = findCheckboxByLabel(msg.extension.toggleDirectDomUnmask);
    assert.ok(domCb, "expected toggleDirectDomUnmask checkbox");
    domCb.checked = false;
    domCb.dispatchEvent(new Event("change", { bubbles: true }));
    await flushMicrotasks();
    assert.equal(currentSettings.directDomUnmask, false);
    assert.equal(currentSettings.unmaskInSandboxes, false);

    const sandboxCbAfter = findCheckboxByLabel(msg.extension.toggleUnmaskInSandboxes);
    assert.ok(sandboxCbAfter);
    assert.equal(sandboxCbAfter.checked, false);
    assert.equal(sandboxCbAfter.disabled, true);
  });

  it("adds dictionary term with selected category via SETTINGS_UPDATE in Terms tab", async () => {
    mountPrivacyPanel();
    await flushMicrotasks();

    const termsTabBtn = Array.from(
      appRoot.querySelectorAll<HTMLButtonElement>(".pps-tabs button")
    )[0];
    termsTabBtn?.click();

    const dictInput = Array.from(
      appRoot.querySelectorAll<HTMLInputElement>('input[type="text"]')
    )[0];
    assert.ok(dictInput);
    dictInput.value = "Назар Вовк";

    const catSelect = appRoot.querySelector<HTMLSelectElement>("select.pps-select-compact");
    assert.ok(catSelect, "expected category select in Terms tab");
    assert.equal(catSelect.value, "OTHER");
    catSelect.value = "NAME";
    catSelect.dispatchEvent(new Event("change", { bubbles: true }));

    const addBtn = Array.from(
      appRoot.querySelectorAll<HTMLButtonElement>("button.pps-primary")
    )[0];
    assert.ok(addBtn);
    addBtn.click();
    await flushMicrotasks();

    assert.ok(
      currentSettings.customTerms.some(
        (t) => t.term === "Назар Вовк" && t.category === "NAME"
      )
    );

    const catSelectAfter = appRoot.querySelector<HTMLSelectElement>("select.pps-select-compact");
    assert.ok(catSelectAfter);
    assert.equal(catSelectAfter.value, "NAME");
  });

  it("moves disabled built-in origin to bottom with + button and re-enables without scripting registration", async () => {
    const builtInPattern = DEFAULT_HOST_PERMISSIONS[0]!;
    const builtInOrigin = builtInPattern.replace(/\/\*+$/, "");
    let removeCalls = 0;
    let requestCalls = 0;
    let registerCalls = 0;
    env.chrome.permissionsGetAll = async () => ({
      origins: [...DEFAULT_HOST_PERMISSIONS, "https://custom.example.com/*"],
    });
    env.chrome.permissionsRemove = async () => {
      removeCalls += 1;
      return true;
    };
    env.chrome.permissionsRequest = async () => {
      requestCalls += 1;
      return true;
    };
    env.chrome.scriptingRegister = async () => {
      registerCalls += 1;
    };

    mountPrivacyPanel();
    await flushMicrotasks();
    openSettingsSubTab("sites");

    const initialChips = Array.from(appRoot.querySelectorAll<HTMLElement>(".pps-chip"));
    assert.equal(initialChips.length, DEFAULT_HOST_PERMISSIONS.length + 1);
    const builtInChip = initialChips.find((el) =>
      el.textContent?.includes(builtInOrigin)
    );
    const builtInRmBtn = builtInChip?.querySelector("button");
    assert.equal(builtInRmBtn?.textContent, "×");
    builtInRmBtn?.click();
    await flushMicrotasks();

    assert.equal(removeCalls, 0);
    assert.deepEqual(currentSettings.disabledOrigins, [builtInOrigin.toLowerCase()]);
    const updatedChips = Array.from(appRoot.querySelectorAll<HTMLElement>(".pps-chip"));
    assert.equal(updatedChips.length, DEFAULT_HOST_PERMISSIONS.length + 1);
    const lastChip = updatedChips[updatedChips.length - 1];
    assert.equal(lastChip?.classList.contains("pps-chip-disabled"), true);
    assert.ok(lastChip?.textContent?.includes(builtInOrigin));

    const enableBtn = lastChip?.querySelector("button");
    assert.equal(enableBtn?.textContent, "+");
    enableBtn?.click();
    await flushMicrotasks();

    assert.deepEqual(currentSettings.disabledOrigins, []);
    assert.equal(requestCalls, 0);
    assert.equal(registerCalls, 0);
    assert.equal(appRoot.querySelectorAll(".pps-chip-disabled").length, 0);
  });

  it("shows built-in origin revoked in browser permissions as disabled and re-requests without duplicate script", async () => {
    const builtInPattern = DEFAULT_HOST_PERMISSIONS[0]!;
    const builtInOrigin = builtInPattern.replace(/\/\*+$/, "");
    let grantedOrigins = DEFAULT_HOST_PERMISSIONS.filter(
      (p) => p !== builtInPattern
    );
    let requestCalls = 0;
    let registerCalls = 0;
    env.chrome.permissionsGetAll = async () => ({ origins: grantedOrigins });
    env.chrome.permissionsRequest = async (perms) => {
      requestCalls += 1;
      grantedOrigins = [...grantedOrigins, ...(perms.origins ?? [])];
      return true;
    };
    env.chrome.scriptingRegister = async () => {
      registerCalls += 1;
    };

    mountPrivacyPanel();
    await flushMicrotasks();
    openSettingsSubTab("sites");

    const disabledChips = Array.from(appRoot.querySelectorAll<HTMLElement>(".pps-chip-disabled"));
    assert.equal(disabledChips.length, 1);
    assert.ok(disabledChips[0]?.textContent?.includes(builtInOrigin));

    disabledChips[0]?.querySelector("button")?.click();
    assert.equal(requestCalls, 1);
    await flushMicrotasks();

    assert.equal(registerCalls, 0);
    assert.equal(appRoot.querySelectorAll(".pps-chip-disabled").length, 0);
  });

  it("re-enables disabled built-in origin via Add input without duplicate script registration", async () => {
    const builtInOrigin = DEFAULT_HOST_PERMISSIONS[0]!.replace(/\/\*+$/, "");
    let requestCalls = 0;
    let registerCalls = 0;
    currentSettings = makeSettings({ disabledOrigins: [builtInOrigin.toLowerCase()] });
    env.chrome.permissionsGetAll = async () => ({
      origins: [...DEFAULT_HOST_PERMISSIONS],
    });
    env.chrome.permissionsRequest = async () => {
      requestCalls += 1;
      return true;
    };
    env.chrome.scriptingRegister = async () => {
      registerCalls += 1;
    };

    mountPrivacyPanel();
    await flushMicrotasks();
    openSettingsSubTab("sites");

    const msg = getMessages("en");
    const siteInput = Array.from(
      appRoot.querySelectorAll<HTMLInputElement>('input[type="text"]')
    ).find((el) => el.placeholder === msg.extension.customSitesPlaceholder);
    assert.ok(siteInput, "expected custom sites input");
    siteInput.value = builtInOrigin;

    const addSiteBtn = siteInput.parentElement?.querySelector<HTMLButtonElement>("button.pps-primary");
    assert.ok(addSiteBtn);
    addSiteBtn.click();
    await flushMicrotasks();

    assert.deepEqual(currentSettings.disabledOrigins, []);
    assert.equal(requestCalls, 0);
    assert.equal(registerCalls, 0);

    siteInput.value = "https://custom.example.com";
    addSiteBtn.click();
    await flushMicrotasks();

    assert.equal(requestCalls, 1);
    assert.equal(registerCalls, 1);
  });

  it("sorts active and disabled site chips alphabetically and submits on Enter", async () => {
    const builtInPatternA = DEFAULT_HOST_PERMISSIONS[0]!;
    const builtInPatternB = DEFAULT_HOST_PERMISSIONS[DEFAULT_HOST_PERMISSIONS.length - 1]!;
    const builtInOriginA = builtInPatternA.replace(/\/\*+$/, "");
    const builtInOriginB = builtInPatternB.replace(/\/\*+$/, "");
    let requestCalls = 0;
    currentSettings = makeSettings({
      disabledOrigins: [builtInOriginB.toLowerCase(), builtInOriginA.toLowerCase()],
    });
    env.chrome.permissionsGetAll = async () => ({
      origins: [
        "https://z.example.com/*",
        "https://m.example.org/*",
        "https://a.example.com/*",
      ],
    });
    env.chrome.permissionsRequest = async () => {
      requestCalls += 1;
      return true;
    };

    mountPrivacyPanel();
    await flushMicrotasks();
    openSettingsSubTab("sites");

    const activeTexts = Array.from(
      appRoot.querySelectorAll<HTMLElement>(".pps-chip:not(.pps-chip-disabled) .pps-mono")
    ).map((el) => el.textContent);
    assert.deepEqual(activeTexts, [
      "https://a.example.com",
      "https://m.example.org",
      "https://z.example.com",
    ]);

    const disabledTexts = Array.from(
      appRoot.querySelectorAll<HTMLElement>(".pps-chip-disabled .pps-mono")
    ).map((el) => el.textContent);
    const sortedDisabled = [...disabledTexts].sort((a, b) =>
      (a ?? "").localeCompare(b ?? "")
    );
    assert.deepEqual(disabledTexts, sortedDisabled);
    assert.ok(disabledTexts.includes(builtInOriginA));
    assert.ok(disabledTexts.includes(builtInOriginB));

    const msg = getMessages("en");
    const siteInput = Array.from(
      appRoot.querySelectorAll<HTMLInputElement>('input[type="text"]')
    ).find((el) => el.placeholder === msg.extension.customSitesPlaceholder);
    assert.ok(siteInput);
    siteInput.value = "https://enter.example.com";
    siteInput.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })
    );
    await flushMicrotasks();

    assert.equal(requestCalls, 1);
  });

  it("matches port-qualified disabledOrigins entries against host-level browser permissions", async () => {
    currentSettings = makeSettings({
      disabledOrigins: ["http://localhost:3000"],
    });
    env.chrome.permissionsGetAll = async () => ({
      origins: ["http://localhost/*", "https://chat.example.com/*"],
    });
    env.chrome.permissionsRequest = async () => true;

    mountPrivacyPanel();
    await flushMicrotasks();
    openSettingsSubTab("sites");

    const activeTexts = Array.from(
      appRoot.querySelectorAll<HTMLElement>(".pps-chip:not(.pps-chip-disabled) .pps-mono")
    ).map((el) => el.textContent);
    assert.deepEqual(activeTexts, ["https://chat.example.com"]);

    const msg = getMessages("en");
    const siteInput = Array.from(
      appRoot.querySelectorAll<HTMLInputElement>('input[type="text"]')
    ).find((el) => el.placeholder === msg.extension.customSitesPlaceholder);
    assert.ok(siteInput);
    siteInput.value = "http://localhost:8080";
    const addSiteBtn = siteInput.parentElement?.querySelector<HTMLButtonElement>("button.pps-primary");
    assert.ok(addSiteBtn);
    addSiteBtn.click();
    await flushMicrotasks();

    assert.deepEqual(currentSettings.disabledOrigins, []);
  });

  it("ignores stale overlapping loadState() completions via monotonic loadSeq", async () => {
    let settingsGetCalls = 0;
    let releaseFirstLoad!: () => void;
    const firstLoadGate = new Promise<void>((resolve) => {
      releaseFirstLoad = resolve;
    });

    const baseHandler = runtimeHandler;
    runtimeHandler = async (msg) => {
      if (msg["type"] === "SETTINGS_GET") {
        settingsGetCalls += 1;
        if (settingsGetCalls === 1) {
          await firstLoadGate;
          return { ok: true, data: makeSettings({ enabled: false }) };
        }
        return { ok: true, data: makeSettings({ enabled: true }) };
      }
      return baseHandler(msg);
    };

    mountPrivacyPanel();
    await flushMicrotasks();

    // Trigger a newer loadState() via storage.onChanged while initial loadState() is still pending.
    env.chrome.emitStorageChanged(
      { pps_settings_v1: { oldValue: null, newValue: {} } },
      "local"
    );
    await flushMicrotasks();

    // Now resolve the older initial loadState(); it must not overwrite the newer enabled: true state.
    releaseFirstLoad();
    await flushMicrotasks();

    const enabledToggle = appRoot.querySelector<HTMLInputElement>('input[type="checkbox"]');
    assert.ok(enabledToggle);
    assert.equal(enabledToggle.checked, true);
  });

  it("re-resolves selectedScope when scopeMode changes and clears stale scope on VAULT_CLEAR_ALL", async () => {
    const baseHandler = runtimeHandler;
    runtimeHandler = async (msg) => {
      if (msg["type"] === "VAULT_RESOLVE_SCOPE") {
        const key =
          currentSettings.scopeMode === "site"
            ? "origin:https://chat.example.com"
            : "dialog:https://chat.example.com:1";
        return { ok: true, data: { scopeKey: key } };
      }
      return baseHandler(msg);
    };
    env.chrome.tabsQuery = async () =>
      [{ id: 1, url: "https://chat.example.com/c/1" }] as chrome.tabs.Tab[];

    mountPrivacyPanel();
    await flushMicrotasks();

    // Switch to Vault tab (index 1) and verify initial dialog scope is selected.
    const msg = getMessages("en");
    const vaultTabBtn = appRoot.querySelectorAll<HTMLButtonElement>(".pps-tabs button")[1];
    assert.ok(vaultTabBtn);
    vaultTabBtn.click();
    await flushMicrotasks();

    const getScopeSelectValue = (): string =>
      appRoot.querySelector<HTMLSelectElement>("select")?.value ?? "";
    assert.equal(getScopeSelectValue(), "dialog:https://chat.example.com:1");

    // Clear all vault entries -> selectedScope is reset (re-resolved or empty when no HTTP tab).
    env.chrome.tabsQuery = async () =>
      [{ id: 1, url: "chrome://newtab" }] as chrome.tabs.Tab[];
    const clearAllBtn = Array.from(appRoot.querySelectorAll<HTMLButtonElement>("button")).find(
      (b) => b.textContent === msg.common.clearAll
    );
    assert.ok(clearAllBtn);
    clearAllBtn.click();
    const confirmClearBtn = Array.from(
      appRoot.querySelectorAll<HTMLButtonElement>(".pps-warn-box button.pps-danger")
    ).find((b) => b.textContent === msg.common.clearAll);
    assert.ok(confirmClearBtn);
    confirmClearBtn.click();
    await flushMicrotasks();
    assert.equal(getScopeSelectValue(), "");

    // Restore HTTP tab, switch to Settings (index 2), change scopeMode to "site", and check Vault tab.
    env.chrome.tabsQuery = async () =>
      [{ id: 1, url: "https://chat.example.com/c/1" }] as chrome.tabs.Tab[];
    const settingsTabBtn = appRoot.querySelectorAll<HTMLButtonElement>(".pps-tabs button")[2];
    assert.ok(settingsTabBtn);
    settingsTabBtn.click();
    await flushMicrotasks();

    const scopeSelect = Array.from(appRoot.querySelectorAll<HTMLSelectElement>("select")).find(
      (s) => Array.from(s.querySelectorAll<HTMLOptionElement>("option")).some((o) => o.value === "site")
    );
    assert.ok(scopeSelect);
    scopeSelect.value = "site";
    scopeSelect.dispatchEvent(new Event("change", { bubbles: true }));
    await flushMicrotasks();

    const vaultTabBtn2 = appRoot.querySelectorAll<HTMLButtonElement>(".pps-tabs button")[1];
    assert.ok(vaultTabBtn2);
    vaultTabBtn2.click();
    await flushMicrotasks();
    assert.equal(getScopeSelectValue(), "origin:https://chat.example.com");
  });

  it("renders the About tab with local-only info, disclaimer, license, and GitHub link", async () => {
    mountPrivacyPanel();
    await flushMicrotasks();

    const msg = getMessages("en");
    const aboutBtn = appRoot.querySelectorAll<HTMLButtonElement>(".pps-tabs button")[3];
    assert.ok(aboutBtn);
    aboutBtn.click();
    await flushMicrotasks();

    const activeAboutBtn = appRoot.querySelectorAll<HTMLButtonElement>(".pps-tabs button")[3];
    assert.equal(activeAboutBtn?.classList.contains("pps-tab-active"), true);

    const text = appRoot.textContent ?? "";
    assert.ok(text.includes("Apache-2.0"));
    assert.ok(text.includes("roolsec"));
    assert.ok(text.includes(msg.extension.aboutSummary));
    assert.ok(text.includes(msg.extension.aboutLocalData));
    assert.ok(text.includes(msg.extension.aboutControlsTitle));
    assert.ok(text.includes(msg.extension.aboutControlToggle));
    assert.ok(text.includes(msg.extension.aboutControlMenu));
    assert.ok(text.includes(msg.extension.aboutControlMinimize));
    assert.ok(text.includes(msg.extension.aboutIndicatorsTitle));
    assert.ok(text.includes(msg.extension.aboutIndicatorState));
    assert.ok(text.includes(msg.extension.aboutIndicatorScope));
    assert.ok(text.includes(msg.extension.hotkeysHint));
    assert.ok(text.includes(msg.extension.aboutDisclaimer));
    assert.equal(appRoot.querySelectorAll(".pps-inline-icon svg").length, 4);

    const link = appRoot.querySelector<HTMLAnchorElement>("a.pps-link");
    assert.ok(link);
    assert.equal(link.href, "https://github.com/roolsec/prompt-privacy-shield");
    assert.equal(link.target, "_blank");
    assert.equal(link.rel, "noopener noreferrer");
  });

  it("switches Settings sub-tabs between General, Categories, and Sites with grouped General cards", async () => {
    mountPrivacyPanel();
    await flushMicrotasks();

    const msg = getMessages("en");
    const sectionTitles = Array.from(
      appRoot.querySelectorAll<HTMLElement>(".pps-section-title")
    ).map((el) => el.textContent);
    assert.deepEqual(sectionTitles, [
      msg.extension.settingsGroupProtection,
      msg.extension.settingsGroupPrivacy,
      msg.extension.settingsGroupInterface,
    ]);

    openSettingsSubTab("categories");
    assert.ok(appRoot.textContent?.includes(msg.extension.toggleIgnoreLocalhost));
    assert.equal(appRoot.querySelectorAll(".pps-section-title").length, 0);

    openSettingsSubTab("sites");
    assert.ok(appRoot.textContent?.includes(msg.extension.customSitesTitle));
    assert.ok(appRoot.textContent?.includes(msg.extension.securityNotice));

    openSettingsSubTab("general");
    const actionSelect = Array.from(appRoot.querySelectorAll<HTMLSelectElement>("select")).find(
      (s) => Array.from(s.querySelectorAll<HTMLOptionElement>("option")).some((o) => o.value === "allow")
    );
    assert.ok(actionSelect);
    actionSelect.value = "allow";
    actionSelect.dispatchEvent(new Event("change", { bubbles: true }));
    await flushMicrotasks();
    assert.equal(
      appRoot.querySelector<HTMLElement>(".pps-badge")?.getAttribute("data-enabled"),
      "false"
    );
  });
});
