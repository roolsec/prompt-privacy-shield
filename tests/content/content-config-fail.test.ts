import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { installDomEnv, MockElement, type MockShadowRoot } from "../helpers/dom-env.js";

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("isolated content script config failure feedback", () => {
  it("blocks send fail-closed and renders a warning notice when GET_CONTENT_CONFIG fails", async () => {
    const env = installDomEnv();
    (globalThis as unknown as { chrome: { runtime: { id?: string } } }).chrome.runtime.id =
      "test-extension-id";
    const capturedShadows: MockShadowRoot[] = [];
    const origAttachShadow = MockElement.prototype.attachShadow;
    MockElement.prototype.attachShadow = function (
      this: MockElement,
      init: ShadowRootInit
    ): MockShadowRoot {
      const sr = origAttachShadow.call(this, init);
      capturedShadows.push(sr);
      return sr;
    };

    env.chrome.runtimeSendMessage = async () => {
      throw new Error("Service worker unavailable");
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
    await waitMs(20);

    const ev = new KeyboardEvent("keydown", {
      key: "Enter",
      cancelable: true,
      bubbles: true,
    });
    (editor as unknown as MockElement).dispatchEvent(ev);

    assert.equal(ev.defaultPrevented, true);
    await waitMs(30);
    assert.equal(sendClicked, 0);

    const shadow = capturedShadows[0];
    assert.ok(shadow, "expected fallback FloatingBar ShadowRoot to be mounted");
    const notice = shadow.querySelector(".ps-toast.ps-toast-warn");
    assert.ok(notice, "expected warning notice to be rendered");
    assert.match(notice.textContent ?? "", /background/i);
  });
});
