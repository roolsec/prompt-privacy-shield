import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import type { ContentConfig } from "../../src/extension/background/protocol.js";
import { SETTINGS_STORAGE_KEY } from "../../src/extension/background/settings.js";
import { VAULT_STORAGE_KEY } from "../../src/extension/background/vault.js";
import { FloatingBar } from "../../src/extension/content/isolated/floating-bar.js";
import { getMessages } from "../../src/i18n/index.js";
import {
  installDomEnv,
  MockElement,
  MockMouseEvent,
  MockShadowRoot,
  setMockRect,
  type DomEnv,
} from "../helpers/dom-env.js";

function makeContentConfig(overrides: Partial<ContentConfig> = {}): ContentConfig {
  return {
    enabled: true,
    sendAction: "auto",
    scopeMode: "dialog",
    theme: "light",
    locale: "en",
    directDomUnmask: true,
    unmaskInSandboxes: false,
    pauseSeconds: 60,
    ignoreLocalhostIps: true,
    disabledCategories: [],
    customTerms: [],
    excludedValues: [],
    vaultCount: 0,
    ...overrides,
  };
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function userClick(el: Element | null | undefined): void {
  assert.ok(el, "expected element to click as user");
  el.dispatchEvent(
    new MockMouseEvent("click", {
      bubbles: true,
      cancelable: true,
      button: 0,
      isTrusted: true,
    }) as unknown as Event
  );
}

describe("content editors, floating bar, and isolated send guard", () => {
  let env: DomEnv;
  let editorsMod: typeof import("../../src/extension/content/isolated/editors.js");
  let floatingBarMod: typeof import("../../src/extension/content/isolated/floating-bar.js");

  let activeConfig: ContentConfig = makeContentConfig();
  let recordedMessages: Array<Record<string, unknown>> = [];
  let redactHandler: ((msg: Record<string, unknown>) => unknown) | null = null;
  let unmaskTokensHandler: ((msg: Record<string, unknown>) => unknown) | null = null;
  let capturedShadows: MockShadowRoot[] = [];

  before(async () => {
    env = installDomEnv();

    const origAttachShadow = MockElement.prototype.attachShadow;
    MockElement.prototype.attachShadow = function (
      this: MockElement,
      init: ShadowRootInit
    ): MockShadowRoot {
      const sr = origAttachShadow.call(this, init);
      capturedShadows.push(sr);
      return sr;
    };

    env.chrome.runtimeSendMessage = async (raw: unknown) => {
      const msg = raw as Record<string, unknown>;
      recordedMessages.push(msg);
      const type = msg["type"];
      if (type === "GET_CONTENT_CONFIG") {
        return { ok: true, data: activeConfig };
      }
      if (type === "REDACT_TEXT") {
        if (redactHandler) {
          return redactHandler(msg);
        }
        return {
          ok: true,
          data: {
            maskedText: "Contact MASK-EMAIL-K7M3Q5V2X4P6",
            matchCount: 1,
            summary: { EMAIL: 1 },
          },
        };
      }
      if (type === "REDACT_SELECTION") {
        const cat = String(msg["category"] ?? "OTHER");
        return {
          ok: true,
          data: {
            maskedText: `MASK-${cat}-K7M3Q5V2X4P6`,
            scopeKey: "tab:1:https://chat.example.com",
            summary: { [cat]: 1 },
            matchCount: 1,
            tokenCount: 1,
          },
        };
      }
      if (type === "CONTENT_UNMASK_TOKENS") {
        if (unmaskTokensHandler) {
          return unmaskTokensHandler(msg);
        }
        return { ok: true, data: { values: {} } };
      }
      return { ok: true, data: {} };
    };

    editorsMod = await import("../../src/extension/content/isolated/editors.js");
    floatingBarMod = await import("../../src/extension/content/isolated/floating-bar.js");
    await import("../../src/extension/content/isolated.js");
    await flushMicrotasks();
  });

  after(() => {
    env.teardown();
  });

  beforeEach(() => {
    while (env.document.body.firstChild) {
      const child = env.document.body.firstChild;
      if (
        child instanceof MockElement &&
        child.getAttribute("data-pps-root") === "true"
      ) {
        break;
      }
      env.document.body.removeChild(child);
    }
    const children = [...env.document.body.childNodes];
    for (const child of children) {
      if (
        !(
          child instanceof MockElement &&
          child.getAttribute("data-pps-root") === "true"
        )
      ) {
        env.document.body.removeChild(child);
      }
    }
    env.document.activeElement = null;
    env.window.confirmImpl = () => true;
    activeConfig = makeContentConfig();
    recordedMessages = [];
    redactHandler = null;
    unmaskTokensHandler = null;
  });

  describe("editors.ts", () => {
    it("resolves editable roots and ignores disabled, readonly, CAPTCHA, aria-hidden, and ownHost elements", () => {
      const validTa = env.document.createElement("textarea");
      const disabledTa = env.document.createElement("textarea");
      disabledTa.setAttribute("disabled", "");
      const readonlyTa = env.document.createElement("textarea");
      readonlyTa.setAttribute("readonly", "");
      const captchaTa = env.document.createElement("textarea");
      captchaTa.setAttribute("name", "g-recaptcha-response");

      const hiddenWrap = env.document.createElement("div");
      hiddenWrap.setAttribute("aria-hidden", "true");
      const hiddenCe = env.document.createElement("div");
      hiddenCe.setAttribute("contenteditable", "true");
      hiddenWrap.append(hiddenCe);

      const ceRoot = env.document.createElement("div");
      ceRoot.setAttribute("contenteditable", "true");
      const innerP = env.document.createElement("p");
      const innerText = env.document.createTextNode("hello");
      innerP.append(innerText);
      ceRoot.append(innerP);

      const ownHost = env.document.createElement("div");
      const ownShadow = ownHost.attachShadow({ mode: "closed" });
      const ownTa = env.document.createElement("textarea");
      ownShadow.append(ownTa as unknown as MockElement);

      env.document.body.append(
        validTa,
        disabledTa,
        readonlyTa,
        captchaTa,
        hiddenWrap,
        ceRoot,
        ownHost
      );

      assert.equal(editorsMod.resolveEditableRoot(validTa as unknown as Node), validTa);
      assert.equal(editorsMod.resolveEditableRoot(disabledTa as unknown as Node), null);
      assert.equal(editorsMod.resolveEditableRoot(readonlyTa as unknown as Node), null);
      assert.equal(editorsMod.resolveEditableRoot(captchaTa as unknown as Node), null);
      assert.equal(editorsMod.resolveEditableRoot(hiddenCe as unknown as Node), null);
      assert.equal(editorsMod.resolveEditableRoot(innerText as unknown as Node), ceRoot);
      assert.equal(
        editorsMod.resolveEditableRoot(
          ownTa as unknown as Node,
          ownHost as unknown as Element
        ),
        null
      );
    });

    it("findVisibleEditor skips invisible, CAPTCHA, and ownHost editors", () => {
      const captchaTa = env.document.createElement("textarea");
      captchaTa.setAttribute("name", "cf-turnstile-response");
      const hiddenTa = env.document.createElement("textarea");
      setMockRect(hiddenTa, { width: 0, height: 0 });
      const visibleCe = env.document.createElement("div");
      visibleCe.setAttribute("role", "textbox");
      setMockRect(visibleCe, { width: 300, height: 60 });

      const ownHost = env.document.createElement("div");
      const ownShadow = ownHost.attachShadow({ mode: "closed" });
      const ownTa = env.document.createElement("textarea");
      ownShadow.append(ownTa as unknown as MockElement);

      env.document.body.append(captchaTa, hiddenTa, visibleCe, ownHost);

      assert.equal(
        editorsMod.findVisibleEditor(ownHost as unknown as Element),
        visibleCe
      );
    });

    it("reads and writes textarea and contenteditable editors with DOM events", () => {
      const ta = env.document.createElement("textarea") as unknown as HTMLTextAreaElement;
      const ce = env.document.createElement("div");
      ce.setAttribute("contenteditable", "true");
      env.document.body.append(ta as unknown as MockElement, ce);

      let taInputCount = 0;
      let taChangeCount = 0;
      ta.addEventListener("input", () => {
        taInputCount += 1;
      });
      ta.addEventListener("change", () => {
        taChangeCount += 1;
      });

      editorsMod.writeEditorText(ta, "updated secret");
      assert.equal(editorsMod.readEditorText(ta), "updated secret");
      assert.equal(taInputCount, 1);
      assert.equal(taChangeCount, 1);

      let ceInputCount = 0;
      ce.addEventListener("input", () => {
        ceInputCount += 1;
      });
      editorsMod.writeEditorText(ce as unknown as HTMLElement, "masked text");
      assert.equal(editorsMod.readEditorText(ce as unknown as HTMLElement), "masked text");
      assert.equal(ceInputCount, 1);
    });

    it("matches explicit send buttons while rejecting stop, attach, reset, and menu buttons", () => {
      const form = env.document.createElement("form");
      setMockRect(form, { left: 0, top: 0, width: 600, height: 120 });

      const editor = env.document.createElement("textarea");
      setMockRect(editor, { left: 0, top: 0, width: 500, height: 60 });

      const stopBtn = env.document.createElement("button");
      stopBtn.setAttribute("type", "button");
      stopBtn.setAttribute("aria-label", "Stop generating");
      setMockRect(stopBtn, { left: 400, top: 10, width: 32, height: 32 });

      const attachBtn = env.document.createElement("button");
      attachBtn.setAttribute("type", "button");
      attachBtn.setAttribute("aria-label", "Attach file");
      const fileInput = env.document.createElement("input");
      fileInput.setAttribute("type", "file");
      attachBtn.append(fileInput);
      setMockRect(attachBtn, { left: 440, top: 10, width: 32, height: 32 });

      const resetBtn = env.document.createElement("button");
      resetBtn.setAttribute("type", "reset");
      setMockRect(resetBtn, { left: 475, top: 10, width: 32, height: 32 });

      const menuBtn = env.document.createElement("button");
      menuBtn.setAttribute("type", "button");
      menuBtn.setAttribute("aria-haspopup", "menu");
      setMockRect(menuBtn, { left: 510, top: 10, width: 32, height: 32 });

      const sendBtn = env.document.createElement("button");
      sendBtn.setAttribute("type", "button");
      sendBtn.setAttribute("data-testid", "send-button");
      sendBtn.setAttribute("aria-label", "Send message");
      setMockRect(sendBtn, { left: 550, top: 10, width: 32, height: 32 });

      form.append(editor, stopBtn, attachBtn, resetBtn, menuBtn, sendBtn);
      env.document.body.append(form);

      const msg = getMessages("en");
      const resolved = editorsMod.findSendButtonForEditor(
        editor as unknown as HTMLElement,
        msg.sendButtonKeywords,
        msg.editSubmitKeywords
      );
      assert.equal(resolved, sendBtn);

      assert.equal(
        editorsMod.isSendButtonClick(
          sendBtn as unknown as EventTarget,
          editor as unknown as HTMLElement,
          msg.sendButtonKeywords,
          msg.editSubmitKeywords
        ),
        true
      );
      for (const nonSend of [stopBtn, attachBtn, resetBtn, menuBtn]) {
        assert.equal(
          editorsMod.isSendButtonClick(
            nonSend as unknown as EventTarget,
            editor as unknown as HTMLElement,
            msg.sendButtonKeywords,
            msg.editSubmitKeywords
          ),
          false
        );
      }
    });

    it("recognizes explicit edit-submit buttons with save/edit tokens while still rejecting non-send edit/cancel buttons", () => {
      const form = env.document.createElement("form");
      setMockRect(form, { left: 0, top: 0, width: 600, height: 120 });

      const editor = env.document.createElement("textarea");
      setMockRect(editor, { left: 10, top: 10, width: 400, height: 60 });

      const openEditBtn = env.document.createElement("button");
      openEditBtn.setAttribute("type", "button");
      openEditBtn.setAttribute("aria-label", "Edit message");
      setMockRect(openEditBtn, { left: 420, top: 10, width: 32, height: 32 });

      const cancelEditBtn = env.document.createElement("button");
      cancelEditBtn.setAttribute("type", "button");
      cancelEditBtn.textContent = "Cancel edit";
      setMockRect(cancelEditBtn, { left: 460, top: 10, width: 64, height: 32 });

      const saveEditBtn = env.document.createElement("button");
      saveEditBtn.setAttribute("type", "button");
      saveEditBtn.setAttribute("data-testid", "edit-submit");
      saveEditBtn.textContent = "Save edit";
      setMockRect(saveEditBtn, { left: 530, top: 10, width: 64, height: 32 });

      form.append(editor, openEditBtn, cancelEditBtn, saveEditBtn);
      env.document.body.append(form);

      const msg = getMessages("en");
      assert.equal(
        editorsMod.findSendButtonForEditor(
          editor as unknown as HTMLElement,
          msg.sendButtonKeywords,
          msg.editSubmitKeywords
        ),
        saveEditBtn
      );
      assert.equal(
        editorsMod.isSendButtonClick(
          saveEditBtn as unknown as EventTarget,
          editor as unknown as HTMLElement,
          msg.sendButtonKeywords,
          msg.editSubmitKeywords
        ),
        true
      );
      assert.equal(
        editorsMod.resolveClickedButton({
          target: saveEditBtn,
          composedPath: () => [saveEditBtn, form, env.document.body],
        } as unknown as Event),
        saveEditBtn
      );
      for (const nonSend of [openEditBtn, cancelEditBtn]) {
        assert.equal(
          editorsMod.isSendButtonClick(
            nonSend as unknown as EventTarget,
            editor as unknown as HTMLElement,
            msg.sendButtonKeywords,
            msg.editSubmitKeywords
          ),
          false
        );
      }
    });

    it("findEditorForButton returns null for unrelated buttons outside editor scope", () => {
      const chatBox = env.document.createElement("div");
      const editor = env.document.createElement("textarea");
      setMockRect(editor, { left: 10, top: 10, width: 400, height: 60 });
      chatBox.append(editor);

      // Simulate an unrelated button (e.g. CAPTCHA tile) separated from editor by >10 wrappers.
      let outer = env.document.createElement("div");
      const captchaRoot = outer;
      for (let i = 0; i < 12; i += 1) {
        const inner = env.document.createElement("div");
        outer.append(inner);
        outer = inner;
      }
      const unrelatedBtn = env.document.createElement("button");
      unrelatedBtn.setAttribute("type", "button");
      outer.append(unrelatedBtn);

      env.document.body.append(chatBox, captchaRoot);
      assert.equal(
        editorsMod.findEditorForButton(unrelatedBtn as unknown as HTMLElement),
        null
      );
    });

    it("triggerSend marks editor in programmaticSendEditors and dispatches click/Enter", async () => {
      const editor = env.document.createElement("textarea");
      const sendBtn = env.document.createElement("button");
      env.document.body.append(editor, sendBtn);

      let wasMarkedDuringClick = false;
      sendBtn.addEventListener("click", () => {
        wasMarkedDuringClick = editorsMod.programmaticSendEditors.has(
          editor as unknown as HTMLElement
        );
      });

      editorsMod.triggerSend(
        editor as unknown as HTMLElement,
        sendBtn as unknown as HTMLElement
      );
      assert.equal(wasMarkedDuringClick, true);

      await waitMs(120);
      assert.equal(
        editorsMod.programmaticSendEditors.has(editor as unknown as HTMLElement),
        false
      );
    });
  });

  describe("floating-bar.ts", () => {
    it("mounts closed Shadow DOM host, renders HUD & notices, and cleans up on destroy()", async () => {
      const baseResize = env.window.getListenerCount("resize");
      const basePointerUp = env.window.getListenerCount("pointerup");
      const basePointerCancel = env.window.getListenerCount("pointercancel");

      const beforeCount = capturedShadows.length;
      const bar = new floatingBarMod.FloatingBar({
        onMaskDraft: () => {},
        onMaskAndSend: () => {},
        onSendUnmasked: () => {},
        onUnmaskDraft: () => {},
        onUnmaskSingleToken: () => {},
        onCancelMaskedToken: () => {},
        onToggleChatReveal: () => {},
        onIgnoreValue: () => {},
        onMaskSingleValue: () => {},
        onMaskSelection: () => {},
        onAddSelectionToDict: () => {},
        onToggleSkipOnce: () => {},
        onIgnoreSelection: () => {},
        onDismissSelection: () => {},
        onTogglePause: () => {},
        onUpdateSettings: () => {},
        onCopyAiInstruction: () => {},
      });

      assert.equal(bar.host.getAttribute("data-pps-root"), "true");
      assert.equal(bar.host.shadowRoot, null);
      assert.equal(bar.host.isConnected, true);

      const shadow = capturedShadows[beforeCount];
      assert.ok(shadow, "expected closed ShadowRoot to be captured");

      assert.equal(env.window.getListenerCount("resize"), baseResize + 1);
      assert.equal(env.window.getListenerCount("pointerup"), basePointerUp + 1);
      assert.equal(env.window.getListenerCount("pointercancel"), basePointerCancel + 1);

      bar.render({
        hasEditor: true,
        active: true,
        enabled: true,
        sendAction: "auto",
        scopeMode: "dialog",
        theme: "light",
        locale: "en",
        pauseSeconds: 60,
        pauseRemainingSec: 0,
        vaultCount: 1,
        unmaskedCount: 1,
        maskedCount: 0,
        unmaskedChips: [{ value: "alice@example.org", category: "EMAIL", preview: "alice@example.org" }],
        maskedChips: [],
        selectionPreview: null,
        selectionKind: null,
        selectionValue: null,
        selectionCategory: null,
        chatShowingOriginals: false,
        customTerms: [],
        excludedValues: [],
        messages: getMessages("en"),
      });

      assert.ok(shadow.querySelector(".ps-banner"));
      assert.equal(shadow.querySelector(".ps-banner-details"), null);

      const toggleBtn = shadow.querySelector<HTMLButtonElement>(".ps-banner-toggle");
      assert.ok(toggleBtn);
      assert.equal(toggleBtn.getAttribute("aria-expanded"), "false");
      assert.ok(toggleBtn.textContent?.includes("Hidden (0/1)"));

      // Render with 1 masked token + 2 unmasked emails => Hidden (1/3)
      bar.render({
        hasEditor: true,
        active: true,
        enabled: true,
        sendAction: "auto",
        scopeMode: "dialog",
        theme: "light",
        locale: "en",
        pauseSeconds: 60,
        pauseRemainingSec: 0,
        vaultCount: 1,
        unmaskedCount: 2,
        maskedCount: 1,
        unmaskedChips: [
          { value: "alice@example.org", category: "EMAIL", preview: "alice@example.org" },
          { value: "bob@example.org", category: "EMAIL", preview: "bob@example.org" },
        ],
        maskedChips: [
          { token: "MASK-EMAIL-K7M3Q5V2X4P6", category: "EMAIL", preview: "carol@example.org" },
        ],
        selectionPreview: null,
        selectionKind: null,
        selectionValue: null,
        selectionCategory: null,
        chatShowingOriginals: false,
        customTerms: [],
        excludedValues: [],
        messages: getMessages("en"),
      });

      const toggleCollapsed = shadow.querySelector<HTMLButtonElement>(".ps-banner-toggle");
      assert.ok(toggleCollapsed);
      assert.equal(toggleCollapsed.getAttribute("aria-expanded"), "false");
      assert.ok(toggleCollapsed.textContent?.includes("Hidden (1/3)"));
      assert.equal(shadow.querySelector(".ps-banner-details"), null);

      // Click to expand
      userClick(toggleCollapsed);
      const detailsExpanded = shadow.querySelector(".ps-banner-details");
      assert.ok(detailsExpanded);
      assert.equal(
        shadow.querySelector(".ps-banner-toggle")?.getAttribute("aria-expanded"),
        "true"
      );
      assert.equal(detailsExpanded.querySelectorAll(".ps-chip-group").length, 3);

      // Click again to collapse
      userClick(shadow.querySelector<HTMLButtonElement>(".ps-banner-toggle"));
      assert.equal(shadow.querySelector(".ps-banner-details"), null);
      assert.equal(
        shadow.querySelector(".ps-banner-toggle")?.getAttribute("aria-expanded"),
        "false"
      );

      // Expand, then clear editor (unmaskedCount=0, maskedCount=0), then re-populate => collapsed
      userClick(shadow.querySelector<HTMLButtonElement>(".ps-banner-toggle"));
      assert.ok(shadow.querySelector(".ps-banner-details"));
      bar.render({
        hasEditor: true,
        active: true,
        enabled: true,
        sendAction: "auto",
        scopeMode: "dialog",
        theme: "light",
        locale: "en",
        pauseSeconds: 60,
        pauseRemainingSec: 0,
        vaultCount: 1,
        unmaskedCount: 0,
        maskedCount: 0,
        unmaskedChips: [],
        maskedChips: [],
        selectionPreview: null,
        selectionKind: null,
        selectionValue: null,
        selectionCategory: null,
        chatShowingOriginals: false,
        customTerms: [],
        excludedValues: [],
        messages: getMessages("en"),
      });
      assert.equal(shadow.querySelector(".ps-banner"), null);

      bar.render({
        hasEditor: true,
        active: true,
        enabled: true,
        sendAction: "auto",
        scopeMode: "dialog",
        theme: "light",
        locale: "en",
        pauseSeconds: 60,
        pauseRemainingSec: 0,
        vaultCount: 1,
        unmaskedCount: 2,
        maskedCount: 1,
        unmaskedChips: [
          { value: "alice@example.org", category: "EMAIL", preview: "alice@example.org" },
          { value: "bob@example.org", category: "EMAIL", preview: "bob@example.org" },
        ],
        maskedChips: [
          { token: "MASK-EMAIL-K7M3Q5V2X4P6", category: "EMAIL", preview: "carol@example.org" },
        ],
        selectionPreview: null,
        selectionKind: null,
        selectionValue: null,
        selectionCategory: null,
        chatShowingOriginals: false,
        customTerms: [],
        excludedValues: [],
        messages: getMessages("en"),
      });
      assert.equal(shadow.querySelector(".ps-banner-details"), null);
      assert.equal(
        shadow.querySelector(".ps-banner-toggle")?.getAttribute("aria-expanded"),
        "false"
      );

      bar.showNotice("Blocked send", "warn", 40);
      const toast = shadow.querySelector(".ps-toast-warn");
      assert.ok(toast);
      assert.equal(toast.textContent, "Blocked send");

      bar.destroy();
      assert.equal(bar.host.isConnected, false);
      assert.equal(env.window.getListenerCount("resize"), baseResize);
      assert.equal(env.window.getListenerCount("pointerup"), basePointerUp);
      assert.equal(env.window.getListenerCount("pointercancel"), basePointerCancel);

      // Ensure cleared notice timer does not mutate after destroy
      await waitMs(60);
      assert.equal(bar.host.isConnected, false);
    });

    it("preserves drawer input DOM and draft across unrelated HUD updates", async () => {
      const beforeCount = capturedShadows.length;
      const bar = new floatingBarMod.FloatingBar({
        onMaskDraft: () => {},
        onMaskAndSend: () => {},
        onSendUnmasked: () => {},
        onUnmaskDraft: () => {},
        onUnmaskSingleToken: () => {},
        onCancelMaskedToken: () => {},
        onToggleChatReveal: () => {},
        onIgnoreValue: () => {},
        onMaskSingleValue: () => {},
        onMaskSelection: () => {},
        onAddSelectionToDict: () => {},
        onToggleSkipOnce: () => {},
        onIgnoreSelection: () => {},
        onDismissSelection: () => {},
        onTogglePause: () => {},
        onUpdateSettings: () => {},
        onCopyAiInstruction: () => {},
      });

      const baseState = {
        hasEditor: true,
        active: true,
        enabled: true,
        sendAction: "auto" as const,
        scopeMode: "dialog" as const,
        theme: "light" as const,
        locale: "en" as const,
        directDomUnmask: true,
        pauseSeconds: 60,
        pauseRemainingSec: 50,
        vaultCount: 0,
        unmaskedCount: 0,
        maskedCount: 0,
        unmaskedChips: [],
        maskedChips: [],
        selectionPreview: null,
        selectionKind: null,
        selectionValue: null,
        selectionCategory: null,
        chatShowingOriginals: false,
        customTerms: [],
        excludedValues: [],
        messages: getMessages("en"),
      };

      bar.render(baseState);
      const shadow = capturedShadows[beforeCount];
      assert.ok(shadow);

      // Open drawer via single click on shield/panel button (260ms double-click disambiguation)
      const settingsBtn = Array.from(shadow.querySelectorAll("button")).find(
        (b) => b.getAttribute("title") === baseState.messages.extension.openPanelTitle
      );
      assert.ok(settingsBtn);
      const powerBtn = Array.from(shadow.querySelectorAll("button")).find(
        (b) => b.textContent === "50"
      );
      assert.ok(powerBtn, "expected restored power button with countdown");
      userClick(settingsBtn);
      await new Promise((resolve) => setTimeout(resolve, 280));

      const termInput = shadow.querySelector<HTMLInputElement>(".ps-drawer input.ps-input");
      assert.ok(termInput);
      termInput.value = "unsaved-term";
      termInput.dispatchEvent(new Event("input", { bubbles: true }));

      // Tick pauseRemainingSec: drawer input element and value must remain intact.
      bar.render({ ...baseState, pauseRemainingSec: 49 });
      const sameTermInput = shadow.querySelector<HTMLInputElement>(".ps-drawer input.ps-input");
      assert.equal(sameTermInput, termInput);
      assert.equal(sameTermInput?.value, "unsaved-term");

      bar.destroy();
    });
  });

  describe("isolated.ts", () => {
    async function switchConfig(next: ContentConfig): Promise<void> {
      activeConfig = next;
      env.chrome.emitStorageChanged(
        { [SETTINGS_STORAGE_KEY]: { oldValue: null, newValue: next } },
        "local"
      );
      await flushMicrotasks();
    }

    it("auto mode masks draft via REDACT_TEXT then triggers send", async () => {
      await switchConfig(makeContentConfig({ sendAction: "auto" }));
      recordedMessages = [];

      const form = env.document.createElement("form");
      const editor = env.document.createElement("textarea") as unknown as HTMLTextAreaElement;
      editor.value = "Email me at alice@example.org";
      const sendBtn = env.document.createElement("button");
      sendBtn.setAttribute("type", "button");
      sendBtn.setAttribute("data-testid", "send-button");
      form.append(editor as unknown as MockElement, sendBtn);
      env.document.body.append(form);
      editor.focus();

      let sendClicks = 0;
      sendBtn.addEventListener("click", () => {
        sendClicks += 1;
      });

      const enterEv = new KeyboardEvent("keydown", {
        key: "Enter",
        code: "Enter",
        keyCode: 13,
        bubbles: true,
        cancelable: true,
      });
      editor.dispatchEvent(enterEv);
      assert.equal(enterEv.defaultPrevented, true);

      await waitMs(150);

      assert.equal(
        recordedMessages.some((m) => m["type"] === "REDACT_TEXT"),
        true
      );
      assert.equal(editor.value, "Contact MASK-EMAIL-K7M3Q5V2X4P6");
      assert.equal(sendClicks, 1);
    });

    it("block mode blocks send with warning notice and zero REDACT_TEXT calls", async () => {
      await switchConfig(makeContentConfig({ sendAction: "block" }));
      recordedMessages = [];

      const form = env.document.createElement("form");
      const editor = env.document.createElement("textarea") as unknown as HTMLTextAreaElement;
      editor.value = "Email me at alice@example.org";
      const sendBtn = env.document.createElement("button");
      sendBtn.setAttribute("type", "button");
      sendBtn.setAttribute("data-testid", "send-button");
      form.append(editor as unknown as MockElement, sendBtn);
      env.document.body.append(form);
      editor.focus();

      let sendClicks = 0;
      sendBtn.addEventListener("click", () => {
        sendClicks += 1;
      });

      const enterEv = new KeyboardEvent("keydown", {
        key: "Enter",
        code: "Enter",
        keyCode: 13,
        bubbles: true,
        cancelable: true,
      });
      editor.dispatchEvent(enterEv);
      await flushMicrotasks();

      assert.equal(enterEv.defaultPrevented, true);
      assert.equal(sendClicks, 0);
      assert.equal(
        recordedMessages.some((m) => m["type"] === "REDACT_TEXT"),
        false
      );

      const isolatedShadow = capturedShadows[0];
      assert.ok(isolatedShadow?.querySelector(".ps-toast-warn"));
    });

    it("confirm mode cancels or allows send based on window.confirm with zero REDACT_TEXT calls", async () => {
      await switchConfig(makeContentConfig({ sendAction: "confirm" }));
      recordedMessages = [];

      const form = env.document.createElement("form");
      const editor = env.document.createElement("textarea") as unknown as HTMLTextAreaElement;
      editor.value = "Email me at alice@example.org";
      const sendBtn = env.document.createElement("button");
      sendBtn.setAttribute("type", "button");
      sendBtn.setAttribute("data-testid", "send-button");
      form.append(editor as unknown as MockElement, sendBtn);
      env.document.body.append(form);
      editor.focus();

      let sendClicks = 0;
      sendBtn.addEventListener("click", () => {
        sendClicks += 1;
      });

      env.window.confirmImpl = () => false;
      editor.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          code: "Enter",
          keyCode: 13,
          bubbles: true,
          cancelable: true,
        })
      );
      await flushMicrotasks();
      assert.equal(sendClicks, 0);
      assert.equal(
        recordedMessages.some((m) => m["type"] === "REDACT_TEXT"),
        false
      );

      env.window.confirmImpl = () => true;
      editor.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          code: "Enter",
          keyCode: 13,
          bubbles: true,
          cancelable: true,
        })
      );
      await waitMs(120);
      assert.equal(sendClicks, 1);
      assert.equal(
        recordedMessages.some((m) => m["type"] === "REDACT_TEXT"),
        false
      );
    });

    it("auto mode fails closed with warning notice when background REDACT_TEXT fails", async () => {
      await switchConfig(makeContentConfig({ sendAction: "auto" }));
      redactHandler = () => ({ ok: false, error: "Background worker unavailable" });

      const form = env.document.createElement("form");
      const editor = env.document.createElement("textarea") as unknown as HTMLTextAreaElement;
      editor.value = "Email me at alice@example.org";
      const sendBtn = env.document.createElement("button");
      sendBtn.setAttribute("type", "button");
      sendBtn.setAttribute("data-testid", "send-button");
      form.append(editor as unknown as MockElement, sendBtn);
      env.document.body.append(form);
      editor.focus();

      let sendClicks = 0;
      sendBtn.addEventListener("click", () => {
        sendClicks += 1;
      });

      editor.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          code: "Enter",
          keyCode: 13,
          bubbles: true,
          cancelable: true,
        })
      );
      await waitMs(50);

      assert.equal(sendClicks, 0);
      const isolatedShadow = capturedShadows[0];
      const warnToast = isolatedShadow?.querySelector(".ps-toast-warn");
      assert.ok(warnToast);
      assert.equal(warnToast.textContent, "Background worker unavailable");
    });

    it("unmasks multi-line secrets in chat DOM via CONTENT_UNMASK_TOKENS", async () => {
      const msgP = env.document.createElement("p");
      msgP.textContent = "Key: MASK-KEY-K7M3Q5V2X4P6";
      env.document.body.append(msgP);

      const multilineSecret = "-----BEGIN TEST-----\nline-one\nline-two";
      unmaskTokensHandler = () => ({
        ok: true,
        data: {
          values: {
            "MASK-KEY-K7M3Q5V2X4P6": multilineSecret,
          },
        },
      });

      await switchConfig(makeContentConfig({ directDomUnmask: true }));
      await flushMicrotasks();

      assert.equal(msgP.textContent, `Key: ${multilineSecret}`);
    });

    it("does not unmask tokens inside contenteditable='plaintext-only' or inherited editable elements", async () => {
      const plaintextEditor = env.document.createElement("div");
      plaintextEditor.setAttribute("contenteditable", "plaintext-only");
      const innerP = env.document.createElement("p");
      innerP.textContent = "Draft MASK-EMAIL-K7M3Q5V2X4P6";
      plaintextEditor.append(innerP);

      const inheritedEditable = env.document.createElement("div");
      Object.defineProperty(inheritedEditable, "isContentEditable", {
        value: true,
        configurable: true,
      });
      inheritedEditable.textContent = "Nested MASK-EMAIL-K7M3Q5V2X4P6";

      const chatMsg = env.document.createElement("p");
      chatMsg.textContent = "Chat MASK-EMAIL-K7M3Q5V2X4P6";

      env.document.body.append(plaintextEditor, inheritedEditable, chatMsg);

      unmaskTokensHandler = () => ({
        ok: true,
        data: {
          values: {
            "MASK-EMAIL-K7M3Q5V2X4P6": "alice@example.com",
          },
        },
      });

      await switchConfig(makeContentConfig({ directDomUnmask: true }));
      await flushMicrotasks();

      assert.equal(innerP.textContent, "Draft MASK-EMAIL-K7M3Q5V2X4P6");
      assert.equal(inheritedEditable.textContent, "Nested MASK-EMAIL-K7M3Q5V2X4P6");
      assert.equal(chatMsg.textContent, "Chat alice@example.com");
    });

    it("invalidates vault token cache and restores revealed chat nodes on VAULT_STORAGE_KEY change", async () => {
      await switchConfig(makeContentConfig({ directDomUnmask: true }));
      unmaskTokensHandler = () => ({
        ok: true,
        data: { values: { "MASK-EMAIL-K7M3Q5V2X4P6": "alice@example.com" } },
      });

      const chatMsg = env.document.createElement("div");
      chatMsg.setAttribute("data-message-author-role", "assistant");
      chatMsg.textContent = "Deleted secret MASK-EMAIL-K7M3Q5V2X4P6";
      env.document.body.append(chatMsg);

      env.chrome.emitStorageChanged(
        { [SETTINGS_STORAGE_KEY]: { oldValue: null, newValue: activeConfig } },
        "local"
      );
      await waitMs(40);
      assert.equal(chatMsg.textContent, "Deleted secret alice@example.com");

      // Simulate vault entry deletion in background, then emit storage change.
      unmaskTokensHandler = () => ({ ok: true, data: { values: {} } });
      recordedMessages = [];

      // SETTINGS_STORAGE_KEY in "session" is still ignored.
      env.chrome.emitStorageChanged(
        { [SETTINGS_STORAGE_KEY]: { oldValue: null, newValue: activeConfig } },
        "session"
      );
      await flushMicrotasks();
      assert.equal(
        recordedMessages.some((m) => m["type"] === "GET_CONTENT_CONFIG"),
        false
      );
      assert.equal(chatMsg.textContent, "Deleted secret alice@example.com");

      // VAULT_STORAGE_KEY change restores revealed DOM nodes, clears cache, and refreshes config.
      env.chrome.emitStorageChanged(
        { [VAULT_STORAGE_KEY]: { oldValue: { "MASK-EMAIL-K7M3Q5V2X4P6": {} }, newValue: {} } },
        "local"
      );
      await waitMs(40);
      assert.equal(
        recordedMessages.some((m) => m["type"] === "GET_CONTENT_CONFIG"),
        true
      );
      assert.equal(chatMsg.textContent, "Deleted secret MASK-EMAIL-K7M3Q5V2X4P6");

      unmaskTokensHandler = null;
      chatMsg.remove();
    });

    it("defaults selection category to OTHER and + To dictionary masks immediately with selected category", async () => {
      await switchConfig(makeContentConfig({ sendAction: "auto" }));
      recordedMessages = [];

      const editor = env.document.createElement("textarea") as unknown as HTMLTextAreaElement;
      editor.value = "Hello Альфа Бета!";
      env.document.body.append(editor as unknown as MockElement);
      editor.focus();
      editor.setSelectionRange(6, 16);
      env.document.dispatchEvent(new Event("selectionchange"));
      await waitMs(120);

      const isoShadow = capturedShadows[0];
      assert.ok(isoShadow, "expected isolated content script ShadowRoot");
      const selBar = isoShadow.querySelector(".ps-sel-bar");
      assert.ok(selBar, "expected selection bar to be rendered");

      const catSelect = selBar.querySelector<HTMLSelectElement>("select.ps-select");
      assert.ok(catSelect, "expected category select in selection bar");
      assert.equal(catSelect.value, "OTHER");

      catSelect.value = "NAME";
      catSelect.dispatchEvent(new Event("change", { bubbles: true }));

      const msg = getMessages("en");
      const dictBtn = Array.from(selBar.querySelectorAll<HTMLButtonElement>("button")).find(
        (b) => b.textContent === msg.common.addToDictionary
      );
      assert.ok(dictBtn, "expected + To dictionary button");
      userClick(dictBtn);
      await flushMicrotasks();

      const redactSelReq = recordedMessages.find((m) => m["type"] === "REDACT_SELECTION");
      assert.ok(redactSelReq, "expected REDACT_SELECTION message");
      assert.equal(redactSelReq["category"], "NAME");
      assert.equal(redactSelReq["addToDictionary"], true);
      assert.equal(editor.value, "Hello MASK-NAME-K7M3Q5V2X4P6!");

      // A new plain selection resets the selection bar category dropdown back to OTHER.
      editor.value = "Project Orion";
      editor.focus();
      editor.setSelectionRange(0, 13);
      env.document.dispatchEvent(new Event("selectionchange"));
      await waitMs(120);

      const nextSelBar = isoShadow.querySelector(".ps-sel-bar");
      assert.ok(nextSelBar);
      const nextCatSelect = nextSelBar.querySelector<HTMLSelectElement>("select.ps-select");
      assert.ok(nextCatSelect);
      assert.equal(nextCatSelect.value, "OTHER");
    });

    it("renders human-readable scrubbed previews, token hover titles, and 1-click toggle on banner chips", async () => {
      await switchConfig(makeContentConfig({ sendAction: "auto" }));
      const prevSendMessage = env.chrome.runtimeSendMessage;
      unmaskTokensHandler = (msg) => {
        const tokens = (msg["tokens"] as string[]) ?? [];
        const values: Record<string, string> = {};
        for (const tok of tokens) {
          if (tok === "MASK-EMAIL-K7M3Q5V2X4P6") values[tok] = "alice@example.org";
          if (tok === "MASK-KEY-A2B3C4D5E6F7") values[tok] = "sk-proj-TestSyntheticKey000000000001";
        }
        return { ok: true, data: { values } };
      };
      env.chrome.runtimeSendMessage = async (raw: unknown) => {
        const msg = raw as Record<string, unknown>;
        recordedMessages.push(msg);
        if (msg["type"] === "CONTENT_UNMASK_TEXT") {
          return { ok: true, data: { unmaskedText: "alice@example.org", scopeKey: "tab:1" } };
        }
        if (msg["type"] === "REDACT_SELECTION") {
          const cat = String(msg["category"] ?? "OTHER");
          return {
            ok: true,
            data: {
              maskedText: `MASK-${cat}-B3C5D7E2F4G6`,
              scopeKey: "tab:1",
              summary: { [cat]: 1 },
              matchCount: 1,
              tokenCount: 1,
            },
          };
        }
        return prevSendMessage(raw);
      };

      try {
        const editor = env.document.createElement("textarea") as unknown as HTMLTextAreaElement;
        editor.value =
          "Draft: MASK-EMAIL-K7M3Q5V2X4P6 and bob@example.org and sk-proj-TestSyntheticKey000000000001";
        env.document.body.append(editor as unknown as MockElement);
        editor.focus();
        editor.setSelectionRange(0, 0);
        editor.dispatchEvent(new Event("input", { bubbles: true }));
        await waitMs(160);

        const isoShadow = capturedShadows[0];
        assert.ok(isoShadow);
        const toggleBtn = isoShadow.querySelector<HTMLButtonElement>(".ps-banner-toggle");
        assert.ok(toggleBtn);
        assert.ok(toggleBtn.textContent?.includes("Hidden (1/3)"));

        userClick(toggleBtn);
        const details = isoShadow.querySelector(".ps-banner-details");
        assert.ok(details);

        const maskedChipBtn = details.querySelector<HTMLButtonElement>(".ps-chip-masked .ps-chip-btn");
        assert.ok(maskedChipBtn);
        assert.equal(maskedChipBtn.textContent, "alice@example.org");
        assert.equal(maskedChipBtn.title, "Email · MASK-EMAIL-K7M3Q5V2X4P6");

        const unmaskedChipBtns = Array.from(
          details.querySelectorAll<HTMLButtonElement>(".ps-chip-unmasked .ps-chip-btn")
        );
        assert.equal(unmaskedChipBtns.length, 2);
        assert.equal(unmaskedChipBtns[0]?.textContent, "bob@example.org");
        assert.equal(unmaskedChipBtns[0]?.title, "Email");
        assert.equal(unmaskedChipBtns[1]?.textContent, "sk-p…001");
        assert.equal(unmaskedChipBtns[1]?.title, "API key / token");

        // Click unmasked chip ("bob@example.org") => masks it to MASK-EMAIL-B3C5D7E2F4G6 (1/3 -> 2/3)
        userClick(unmaskedChipBtns[0]);
        await flushMicrotasks();
        assert.ok(editor.value.includes("MASK-EMAIL-B3C5D7E2F4G6"));
        assert.ok(
          isoShadow.querySelector(".ps-banner-toggle")?.textContent?.includes("Hidden (2/3)")
        );

        // Click masked chip ("alice@example.org") => restores original (2/3 -> 1/3)
        userClick(isoShadow.querySelector<HTMLButtonElement>(".ps-chip-masked .ps-chip-btn"));
        await flushMicrotasks();
        assert.ok(editor.value.includes("alice@example.org"));
        assert.ok(
          isoShadow.querySelector(".ps-banner-toggle")?.textContent?.includes("Hidden (1/3)")
        );
      } finally {
        unmaskTokensHandler = null;
        env.chrome.runtimeSendMessage = prevSendMessage;
      }
    });

    it("is completely inert when enabled is false and reverts revealed chat nodes on disable", async () => {
      const prevConfig = activeConfig;
      const prevUnmaskTokens = unmaskTokensHandler;
      const prevSend = env.chrome.runtimeSendMessage;
      try {
        activeConfig = { ...prevConfig, enabled: false };
        env.document.body.textContent = "";
        capturedShadows.length = 0;

        // Notify content script of disabled config via storage change (no host should exist).
        env.chrome.emitStorageChanged(
          { pps_settings_v1: { newValue: { enabled: false } } },
          "local"
        );
        await flushMicrotasks();
        assert.equal(env.document.body.querySelectorAll("*").length, 0);

        const editor = env.document.createElement("textarea") as unknown as HTMLTextAreaElement;
        editor.value = "Secret alice@example.com and MASK-EMAIL-K7M3Q5V2X4P6";
        env.document.body.append(editor as unknown as MockElement);
        editor.focus();
        recordedMessages.length = 0;

        const enterEv = new KeyboardEvent("keydown", { key: "Enter", cancelable: true });
        editor.dispatchEvent(enterEv);
        const altMEv = new KeyboardEvent("keydown", {
          code: "KeyM",
          altKey: true,
          shiftKey: true,
          cancelable: true,
        });
        window.dispatchEvent(altMEv);
        const altUEv = new KeyboardEvent("keydown", {
          code: "KeyU",
          altKey: true,
          shiftKey: true,
          cancelable: true,
        });
        window.dispatchEvent(altUEv);
        await waitMs(150);

        assert.equal(enterEv.defaultPrevented, false);
        assert.equal(altMEv.defaultPrevented, false);
        assert.equal(altUEv.defaultPrevented, false);
        assert.equal(
          recordedMessages.some(
            (m) => m["type"] === "REDACT_TEXT" || m["type"] === "CONTENT_UNMASK_TOKENS"
          ),
          false
        );

        // Enable, reveal a chat token, then disable => host removed and chat token restored.
        activeConfig = { ...prevConfig, enabled: true, directDomUnmask: true };
        unmaskTokensHandler = async () => ({
          ok: true,
          data: {
            values: { "MASK-EMAIL-K7M3Q5V2X4P6": "alice@example.com" },
            scopeKey: "dialog:test",
          },
        });
        const chatP = env.document.createElement("p");
        chatP.textContent = "Reply MASK-EMAIL-K7M3Q5V2X4P6";
        env.document.body.append(chatP as unknown as MockElement);

        env.chrome.emitStorageChanged(
          { pps_settings_v1: { newValue: { enabled: true } } },
          "local"
        );
        await flushMicrotasks();
        assert.equal(chatP.textContent, "Reply alice@example.com");

        activeConfig = { ...prevConfig, enabled: false };
        env.chrome.emitStorageChanged(
          { pps_settings_v1: { newValue: { enabled: false } } },
          "local"
        );
        await flushMicrotasks();
        assert.equal(chatP.textContent, "Reply MASK-EMAIL-K7M3Q5V2X4P6");
        assert.equal(env.document.querySelector('[data-pps-root="true"]'), null);
      } finally {
        activeConfig = prevConfig;
        unmaskTokensHandler = prevUnmaskTokens;
        env.chrome.runtimeSendMessage = prevSend;
        env.chrome.emitStorageChanged(
          { pps_settings_v1: { newValue: { enabled: prevConfig.enabled } } },
          "local"
        );
        await flushMicrotasks();
      }
    });

    it("intercepts Ctrl+Enter and Cmd+Enter identically to Enter", async () => {
      env.document.body.textContent = "";
      recordedMessages.length = 0;

      const editor = env.document.createElement("textarea") as unknown as HTMLTextAreaElement;
      editor.value = "Contact alice@example.com";
      env.document.body.append(editor as unknown as MockElement);
      editor.focus();

      const syntheticEnters: Array<{ ctrlKey: boolean; metaKey: boolean }> = [];
      editor.addEventListener("keydown", (ev: KeyboardEvent) => {
        if (!ev.defaultPrevented && ev.key === "Enter") {
          syntheticEnters.push({ ctrlKey: ev.ctrlKey, metaKey: ev.metaKey });
        }
      });

      const ctrlEnter = new KeyboardEvent("keydown", {
        key: "Enter",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      editor.dispatchEvent(ctrlEnter);
      assert.equal(ctrlEnter.defaultPrevented, true);
      await waitMs(160);
      assert.ok(recordedMessages.some((m) => m["type"] === "REDACT_TEXT"));
      assert.equal(editor.value, "Contact MASK-EMAIL-K7M3Q5V2X4P6");
      assert.deepEqual(syntheticEnters[0], { ctrlKey: true, metaKey: false });

      recordedMessages.length = 0;
      editor.value = "Contact alice@example.com";
      const metaEnter = new KeyboardEvent("keydown", {
        key: "Enter",
        metaKey: true,
        bubbles: true,
        cancelable: true,
      });
      editor.dispatchEvent(metaEnter);
      assert.equal(metaEnter.defaultPrevented, true);
      await waitMs(160);
      assert.ok(recordedMessages.some((m) => m["type"] === "REDACT_TEXT"));
      assert.equal(editor.value, "Contact MASK-EMAIL-K7M3Q5V2X4P6");
      assert.deepEqual(syntheticEnters[1], { ctrlKey: false, metaKey: true });
    });

    it("removes orphaned [data-pps-root='true'] elements when mounting FloatingBar", () => {
      const staleHost = env.document.createElement("div");
      staleHost.setAttribute("data-pps-root", "true");
      env.document.body.append(staleHost);

      const noop = (): void => {};
      const bar = new FloatingBar({
        onMaskDraft: noop,
        onMaskAndSend: noop,
        onSendUnmasked: noop,
        onUnmaskDraft: noop,
        onUnmaskSingleToken: noop,
        onCancelMaskedToken: noop,
        onToggleChatReveal: noop,
        onIgnoreValue: noop,
        onMaskSingleValue: noop,
        onMaskSelection: noop,
        onAddSelectionToDict: noop,
        onToggleSkipOnce: noop,
        onIgnoreSelection: noop,
        onDismissSelection: noop,
        onTogglePause: noop,
        onUpdateSettings: noop,
        onCopyAiInstruction: noop,
      });

      try {
        assert.equal(staleHost.isConnected, false);
        assert.equal(bar.host.isConnected, true);
        assert.equal(env.document.querySelectorAll('[data-pps-root="true"]').length, 1);
      } finally {
        bar.destroy();
      }
    });

    it("aligns CSS highlights accurately across multi-paragraph contenteditable innerText newlines", async () => {
      const highlightMap = new Map<string, { ranges: Range[] }>();
      class MockHighlight {
        ranges: Range[];
        constructor(...ranges: Range[]) {
          this.ranges = ranges;
        }
      }
      const g = globalThis as unknown as Record<string, unknown>;
      const prevCss = g["CSS"];
      const prevHighlight = g["Highlight"];
      g["CSS"] = { highlights: highlightMap };
      g["Highlight"] = MockHighlight;

      try {
        env.document.body.textContent = "";
        const editor = env.document.createElement("div");
        editor.setAttribute("contenteditable", "true");
        setMockRect(editor, { left: 10, top: 10, width: 400, height: 100 });

        const p1 = env.document.createElement("p");
        p1.append(env.document.createTextNode("line one"));
        const p2 = env.document.createElement("p");
        p2.append(env.document.createTextNode("line two"));
        const p3 = env.document.createElement("p");
        const secretNode = env.document.createTextNode("prefix alice@example.org suffix");
        p3.append(secretNode);
        editor.append(p1, p2, p3);

        Object.defineProperty(editor, "innerText", {
          configurable: true,
          get: () => "line one\n\nline two\n\nprefix alice@example.org suffix",
        });

        env.document.body.append(editor);
        editor.focus();
        editor.dispatchEvent(new Event("input", { bubbles: true }));
        await waitMs(120);

        const sens = highlightMap.get("pps-input-sensitive");
        assert.ok(sens && sens.ranges.length === 1);
        const range = sens.ranges[0];
        assert.ok(range);
        assert.equal(range.startContainer, secretNode as unknown as Node);
        assert.equal(range.endContainer, secretNode as unknown as Node);
        assert.equal(range.startOffset, "prefix ".length);
        assert.equal(range.endOffset, "prefix alice@example.org".length);
      } finally {
        if (prevCss === undefined) delete g["CSS"];
        else g["CSS"] = prevCss;
        if (prevHighlight === undefined) delete g["Highlight"];
        else g["Highlight"] = prevHighlight;
      }
    });

    it("caches missing MASK-* chat tokens and avoids double-substitution in processChatMessages", async () => {
      const prevUnmaskTokens = unmaskTokensHandler;
      try {
        let tokenRequests = 0;
        const chatP = env.document.createElement("p");
        chatP.textContent = "Unknown MASK-KEY-A2B3C4D5E6F7 and known MASK-KEY-K7M3Q5V2X4P6";
        env.document.body.append(chatP);

        unmaskTokensHandler = () => {
          tokenRequests += 1;
          return {
            ok: true,
            data: {
              values: {
                "MASK-KEY-K7M3Q5V2X4P6": "literal-MASK-KEY-A2B3C4D5E6F7",
                "MASK-KEY-A2B3C4D5E6F7": "should-not-double-replace",
              },
            },
          };
        };

        // First test single-pass unmaskText when one node has both tokens, and missing token in another node.
        const unknownOnlyP = env.document.createElement("p");
        unknownOnlyP.textContent = "Example MASK-EMAIL-B3C5D7E2F4G6";
        env.document.body.append(unknownOnlyP);

        await switchConfig(makeContentConfig({ directDomUnmask: true }));
        await flushMicrotasks();

        assert.equal(
          chatP.textContent,
          "Unknown should-not-double-replace and known literal-MASK-KEY-A2B3C4D5E6F7"
        );
        assert.equal(unknownOnlyP.textContent, "Example MASK-EMAIL-B3C5D7E2F4G6");
        assert.equal(tokenRequests, 1);

        // Trigger another HUD/chat refresh cycle via focusin; missing token must not re-query background.
        env.document.dispatchEvent(new Event("focusin", { bubbles: true }));
        await waitMs(150);
        assert.equal(tokenRequests, 1);
      } finally {
        unmaskTokensHandler = prevUnmaskTokens;
      }
    });

    it("does not starve chat nodes past 200 when earlier nodes only contain missing MASK-* tokens", async () => {
      const prevUnmaskTokens = unmaskTokensHandler;
      try {
        for (let i = 0; i < 205; i += 1) {
          const unknownP = env.document.createElement("p");
          unknownP.textContent = `Unknown ${i} MASK-EMAIL-B3C5D7E2F4G6`;
          env.document.body.append(unknownP);
        }
        const targetP = env.document.createElement("p");
        targetP.textContent = "Target MASK-EMAIL-K7M3Q5V2X4P6";
        env.document.body.append(targetP);

        unmaskTokensHandler = () => ({
          ok: true,
          data: {
            values: {
              "MASK-EMAIL-K7M3Q5V2X4P6": "alice@example.com",
            },
          },
        });

        await switchConfig(makeContentConfig({ directDomUnmask: true }));
        await flushMicrotasks();

        // Trigger a second pass; the first 200 unchanged nodes are skipped, reaching node 206.
        env.document.dispatchEvent(new Event("focusin", { bubbles: true }));
        await waitMs(150);
        assert.equal(targetP.textContent, "Target alice@example.com");

        // Updating an already-checked node's text (e.g. streaming) must re-evaluate it.
        const firstP = env.document.querySelector("p");
        assert.ok(firstP?.firstChild);
        (firstP.firstChild as Text).data = "Updated MASK-EMAIL-K7M3Q5V2X4P6";
        env.document.dispatchEvent(new Event("focusin", { bubbles: true }));
        await waitMs(150);
        assert.equal(firstP.textContent, "Updated alice@example.com");
      } finally {
        unmaskTokensHandler = prevUnmaskTokens;
      }
    });

    it("does not suppress subsequent pointerup or mouseup events after guarded send click", async () => {
      await switchConfig(makeContentConfig({ sendAction: "block" }));

      const form = env.document.createElement("form");
      const editor = env.document.createElement("textarea") as unknown as HTMLTextAreaElement;
      editor.value = "Email alice@example.org";
      const sendBtn = env.document.createElement("button");
      sendBtn.setAttribute("type", "button");
      sendBtn.setAttribute("data-testid", "send-button");
      form.append(editor as unknown as MockElement, sendBtn);
      env.document.body.append(form);
      editor.focus();

      const clickEv = new MouseEvent("click", {
        button: 0,
        bubbles: true,
        cancelable: true,
        isTrusted: true,
      } as MouseEventInit);
      sendBtn.dispatchEvent(clickEv);
      assert.equal(clickEv.defaultPrevented, true);

      let pointerUpReached = false;
      const onPointerUp = (): void => {
        pointerUpReached = true;
      };
      env.window.addEventListener("pointerup", onPointerUp);
      try {
        const upEv = new Event("pointerup", { bubbles: true, cancelable: true });
        env.window.dispatchEvent(upEv);
        assert.equal(upEv.defaultPrevented, false);
        assert.equal(pointerUpReached, true);
      } finally {
        env.window.removeEventListener("pointerup", onPointerUp);
      }
    });

    it("does not show restored notice in unmaskEditorDraft when no tokens are restored", async () => {
      const prevSend = env.chrome.runtimeSendMessage;
      const prevUnmaskTokens = unmaskTokensHandler;
      try {
        const editor = env.document.createElement("textarea") as unknown as HTMLTextAreaElement;
        editor.value = "Token MASK-KEY-A2B3C4D5E6F7";
        env.document.body.append(editor as unknown as MockElement);
        editor.focus();

        unmaskTokensHandler = () => ({
          ok: true,
          data: { values: { "MASK-KEY-A2B3C4D5E6F7": "secret-val" } },
        });
        env.chrome.runtimeSendMessage = async (rawMsg: unknown) => {
          const msg = rawMsg as Record<string, unknown>;
          if (msg["type"] === "CONTENT_UNMASK_TEXT") {
            return { ok: true, data: { unmaskedText: String(msg["text"] ?? "") } };
          }
          return prevSend(rawMsg);
        };

        await switchConfig(makeContentConfig({ directDomUnmask: true }));
        await flushMicrotasks();

        const shadow = capturedShadows[0];
        const unmaskBtn = Array.from(
          shadow?.querySelectorAll(".ps-banner-actions button") ?? []
        ).find((b) => b.textContent?.includes("Show"));
        assert.ok(unmaskBtn);
        unmaskBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        await flushMicrotasks();

        const okToast = shadow?.querySelector(".ps-toast-ok");
        assert.equal(okToast, null);
        assert.equal(editor.value, "Token MASK-KEY-A2B3C4D5E6F7");
      } finally {
        env.chrome.runtimeSendMessage = prevSend;
        unmaskTokensHandler = prevUnmaskTokens;
      }
    });

    it("targets last focused inline edit box instead of bottom composer when clicking banner Hide/Show", async () => {
      const inlineEditor = env.document.createElement("textarea") as unknown as HTMLTextAreaElement;
      inlineEditor.value = "Contact alice@example.com";
      const bottomComposer = env.document.createElement("textarea") as unknown as HTMLTextAreaElement;
      bottomComposer.value = "";
      env.document.body.append(
        inlineEditor as unknown as MockElement,
        bottomComposer as unknown as MockElement
      );

      inlineEditor.focus();
      inlineEditor.dispatchEvent(new Event("focusin", { bubbles: true }));
      await waitMs(140);

      // Simulate focus leaving the inline editor (e.g. clicking into banner)
      (env.document.body as unknown as HTMLElement).focus();

      const shadow = capturedShadows[0];
      const hideBtn = Array.from(
        shadow?.querySelectorAll(".ps-banner-actions button") ?? []
      ).find((b) => b.textContent?.includes("Hide"));
      assert.ok(hideBtn);

      // Verify mousedown prevents focus loss via preserveSelection
      const md = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
      hideBtn.dispatchEvent(md);
      assert.equal(md.defaultPrevented, true);

      hideBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await flushMicrotasks();

      assert.equal(inlineEditor.value, "Contact MASK-EMAIL-K7M3Q5V2X4P6");
      assert.equal(bottomComposer.value, "");
    });

    it("ignores programmatic .click() (isTrusted: false) on send button without calling REDACT_TEXT", async () => {
      env.document.body.textContent = "";
      recordedMessages.length = 0;

      const form = env.document.createElement("form");
      const editor = env.document.createElement("textarea") as unknown as HTMLTextAreaElement;
      editor.value = "Contact alice@example.com";
      const sendBtn = env.document.createElement("button") as unknown as HTMLButtonElement;
      sendBtn.type = "submit";
      sendBtn.setAttribute("aria-label", "Send");
      form.append(editor as unknown as MockElement, sendBtn as unknown as MockElement);
      env.document.body.append(form as unknown as MockElement);
      editor.focus();

      let clickDefaultPrevented = false;
      sendBtn.addEventListener("click", (ev: MouseEvent) => {
        clickDefaultPrevented = ev.defaultPrevented;
      });

      sendBtn.click();
      await flushMicrotasks();

      assert.equal(clickDefaultPrevented, false);
      assert.equal(
        recordedMessages.filter((m) => m["type"] === "REDACT_TEXT").length,
        0
      );
      assert.equal(editor.value, "Contact alice@example.com");
    });

    it("deduplicates concurrent handleGuardedSend calls for the same editor while REDACT_TEXT is pending", async () => {
      await switchConfig(makeContentConfig({ sendAction: "auto" }));
      env.document.body.textContent = "";
      recordedMessages.length = 0;

      let resolveRedact!: (res: unknown) => void;
      redactHandler = () =>
        new Promise((resolve) => {
          resolveRedact = resolve;
        });

      const form = env.document.createElement("form");
      const editor = env.document.createElement("textarea") as unknown as HTMLTextAreaElement;
      editor.value = "Contact alice@example.com";
      const sendBtn = env.document.createElement("button") as unknown as HTMLButtonElement;
      sendBtn.type = "submit";
      sendBtn.setAttribute("aria-label", "Send");
      form.append(editor as unknown as MockElement, sendBtn as unknown as MockElement);
      env.document.body.append(form as unknown as MockElement);
      editor.focus();

      let sendClicks = 0;
      sendBtn.addEventListener("click", () => {
        sendClicks += 1;
      });

      const pressEnter = (): void => {
        (editor as unknown as MockElement).dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Enter",
            bubbles: true,
            cancelable: true,
          })
        );
      };

      pressEnter();
      pressEnter();
      await flushMicrotasks();

      assert.equal(
        recordedMessages.filter((m) => m["type"] === "REDACT_TEXT").length,
        1
      );
      assert.equal(sendClicks, 0);

      resolveRedact({
        ok: true,
        data: {
          maskedText: "Contact MASK-EMAIL-K7M3Q5V2X4P6",
          matchCount: 1,
          summary: { EMAIL: 1 },
        },
      });
      await waitMs(70);

      assert.equal(sendClicks, 1);
      assert.equal(
        recordedMessages.filter((m) => m["type"] === "REDACT_TEXT").length,
        1
      );

      // Subsequent send after completion is allowed again (wait for programmaticSendEditors 120ms window).
      await waitMs(140);
      redactHandler = null;
      editor.value = "Contact bob@example.com";
      pressEnter();
      await waitMs(70);
      assert.equal(sendClicks, 2);
      assert.equal(
        recordedMessages.filter((m) => m["type"] === "REDACT_TEXT").length,
        2
      );
    });

    it("resolves second occurrence offset in contenteditable when text repeats", async () => {
      await switchConfig(makeContentConfig({ sendAction: "auto" }));

      const editor = env.document.createElement("div");
      editor.setAttribute("contenteditable", "true");
      const firstSpan = env.document.createElement("span");
      firstSpan.textContent = "secret";
      const midText = env.document.createTextNode(" and ");
      const secondSpan = env.document.createElement("span");
      secondSpan.textContent = "secret";
      editor.append(firstSpan, midText, secondSpan);
      env.document.body.append(editor);
      editor.focus();
      editor.dispatchEvent(new Event("focusin", { bubbles: true }));

      const secondTextNode = secondSpan.firstChild as unknown as Text;
      const range = env.document.createRange();
      range.setStart(secondTextNode, 0);
      range.setEnd(secondTextNode, 6);
      (range as unknown as { commonAncestorContainer: Node }).commonAncestorContainer =
        editor as unknown as Node;

      const sel = env.window.getSelection();
      assert.ok(sel);
      sel.removeAllRanges();
      sel.addRange(range);
      (sel as unknown as { toString: () => string }).toString = () => "secret";

      env.document.dispatchEvent(new Event("selectionchange"));
      await waitMs(120);

      const shadow = capturedShadows.find((s) => s.querySelector(".ps-sel-bar") !== null);
      assert.ok(shadow);
      const selBar = shadow.querySelector(".ps-sel-bar");
      assert.ok(selBar);
      const maskSelBtn = selBar.querySelector<HTMLButtonElement>("button.ps-btn-primary");
      assert.ok(maskSelBtn);
      userClick(maskSelBtn);
      await waitMs(150);

      assert.equal(editor.textContent, "secret and MASK-OTHER-K7M3Q5V2X4P6");
    });

    it("uses matchedItem.value for Skip once and Ignore when a substring of a match is selected", async () => {
      await switchConfig(makeContentConfig({ sendAction: "auto" }));
      recordedMessages = [];

      const editor = env.document.createElement("textarea") as unknown as HTMLTextAreaElement;
      editor.value = "Contact alice@example.com";
      env.document.body.append(editor as unknown as MockElement);
      editor.focus();
      editor.dispatchEvent(new Event("focusin", { bubbles: true }));
      // Select only "alice" (8..13) inside "alice@example.com".
      editor.setSelectionRange(8, 13);
      env.document.dispatchEvent(new Event("selectionchange"));
      await waitMs(120);

      const shadow = capturedShadows.find((s) => s.querySelector(".ps-sel-bar") !== null);
      assert.ok(shadow);
      const selBar = shadow.querySelector(".ps-sel-bar");
      assert.ok(selBar);

      const msg = getMessages("en");
      const skipCheckbox = selBar.querySelector<HTMLInputElement>('input[type="checkbox"]');
      assert.ok(skipCheckbox?.parentElement);
      skipCheckbox.parentElement.dispatchEvent(
        new MouseEvent("mousedown", { bubbles: true, cancelable: true, isTrusted: true } as MouseEventInit)
      );
      await waitMs(50);

      const updatedSkipCb = shadow.querySelector<HTMLInputElement>('.ps-sel-bar input[type="checkbox"]');
      assert.equal(updatedSkipCb?.checked, true);

      // Send with Enter: full "alice@example.com" must be passed in skipValues.
      const enterEv = new KeyboardEvent("keydown", {
        key: "Enter",
        code: "Enter",
        keyCode: 13,
        bubbles: true,
        cancelable: true,
      });
      editor.dispatchEvent(enterEv);
      await waitMs(80);
      const redactReq = recordedMessages.find((m) => m["type"] === "REDACT_TEXT");
      assert.ok(redactReq);
      assert.deepEqual(redactReq["skipValues"], ["alice@example.com"]);

      // Now click "Do not mask" on the same substring selection -> must exclude "alice@example.com".
      editor.value = "Contact alice@example.com";
      editor.setSelectionRange(8, 13);
      env.document.dispatchEvent(new Event("selectionchange"));
      await waitMs(120);

      const selBarAfter = shadow.querySelector(".ps-sel-bar");
      assert.ok(selBarAfter);
      const ignoreBtn = Array.from(selBarAfter.querySelectorAll<HTMLButtonElement>("button")).find(
        (b) => b.textContent === msg.common.doNotMask
      );
      assert.ok(ignoreBtn);
      userClick(ignoreBtn);
      await waitMs(80);

      const exclMsg = recordedMessages.find((m) => m["type"] === "CONTENT_ADD_EXCLUSION");
      assert.ok(exclMsg);
      assert.equal(exclMsg["value"], "alice@example.com");
    });

    it("does not toggle chat reveal or show notice on Alt+Shift+U in opaque-origin sandbox when unmaskInSandboxes is false", async () => {
      const origDesc = Object.getOwnPropertyDescriptor(env.window, "origin");
      Object.defineProperty(env.window, "origin", { value: "null", configurable: true });
      try {
        await switchConfig(
          makeContentConfig({ directDomUnmask: true, unmaskInSandboxes: false })
        );
        const shadow = capturedShadows[capturedShadows.length - 1];
        assert.ok(shadow);

        const keyEv = new KeyboardEvent("keydown", {
          code: "KeyU",
          altKey: true,
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        });
        env.window.dispatchEvent(keyEv);
        await waitMs(80);

        const notice = shadow.querySelector(".pps-notice");
        assert.equal(notice?.textContent ?? "", "");
      } finally {
        if (origDesc) {
          Object.defineProperty(env.window, "origin", origDesc);
        }
      }
    });
  });
});
