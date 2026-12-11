import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ContentConfig } from "../../src/extension/background/protocol.js";
import { installDomEnv, MockElement } from "../helpers/dom-env.js";

function makeConfig(overrides: Partial<ContentConfig> = {}): ContentConfig {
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

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("isolated content script initial config race", () => {
  it("blocks Enter send while initial GET_CONTENT_CONFIG is pending and masks once resolved", async () => {
    const env = installDomEnv();
    const recordedMessages: Array<Record<string, unknown>> = [];
    let resolveInitialConfig!: (res: { ok: true; data: ContentConfig }) => void;

    let configCalls = 0;
    env.chrome.runtimeSendMessage = async (raw: unknown) => {
      const msg = raw as Record<string, unknown>;
      recordedMessages.push(msg);
      if (msg["type"] === "GET_CONTENT_CONFIG") {
        configCalls += 1;
        if (configCalls === 1) {
          return new Promise((resolve) => {
            resolveInitialConfig = resolve;
          });
        }
        return { ok: true, data: makeConfig({ vaultCount: 1 }) };
      }
      if (msg["type"] === "REDACT_TEXT") {
        return {
          ok: true,
          data: {
            maskedText: "Secret MASK-KEY-K7M3Q5V2X4P6",
            matchCount: 1,
            summary: { KEY: 1 },
          },
        };
      }
      return { ok: true, data: {} };
    };

    const editor = env.document.createElement("textarea") as unknown as HTMLTextAreaElement;
    editor.value = "Secret sk-test1234567890abcdef";

    const sendBtn = env.document.createElement("button");
    sendBtn.setAttribute("type", "button");
    sendBtn.setAttribute("data-testid", "send-button");

    let sendClicked = 0;
    sendBtn.addEventListener("click", () => {
      sendClicked += 1;
    });

    const composer = env.document.createElement("form");
    composer.append(editor as unknown as MockElement, sendBtn);
    env.document.body.append(composer);
    editor.focus();

    await import("../../src/extension/content/isolated.js");

    const ev = new KeyboardEvent("keydown", {
      key: "Enter",
      cancelable: true,
      bubbles: true,
    });
    (editor as unknown as MockElement).dispatchEvent(ev);

    assert.equal(ev.defaultPrevented, true);
    assert.equal(sendClicked, 0);
    assert.equal(
      recordedMessages.some((m) => m["type"] === "REDACT_TEXT"),
      false
    );

    resolveInitialConfig({ ok: true, data: makeConfig() });
    for (let i = 0; i < 50 && sendClicked === 0; i += 1) {
      await waitMs(10);
    }

    assert.equal(
      recordedMessages.some((m) => m["type"] === "REDACT_TEXT"),
      true
    );
    assert.equal(editor.value, "Secret MASK-KEY-K7M3Q5V2X4P6");
    assert.equal(sendClicked, 1);
  });
});
