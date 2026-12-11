import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseCustomOriginPattern } from "../../src/extension/ui/origin-pattern.js";
import {
  buildOriginScriptIds,
  requestSingleOriginAccess,
  revokeSingleOriginAccess,
} from "../../src/extension/ui/shared-ui.js";
import { installDomEnv } from "../helpers/dom-env.js";

describe("custom optional origin parser", () => {
  it("normalizes HTTPS and localhost HTTP origins to single-origin match patterns", () => {
    assert.deepEqual(parseCustomOriginPattern("https://chat.example.com/c/123"), {
      origin: "https://chat.example.com",
      pattern: "https://chat.example.com/*",
    });

    assert.deepEqual(parseCustomOriginPattern("chat.example.com"), {
      origin: "https://chat.example.com",
      pattern: "https://chat.example.com/*",
    });

    assert.deepEqual(parseCustomOriginPattern("http://localhost:11434/api/chat"), {
      origin: "http://localhost:11434",
      pattern: "http://localhost/*",
    });

    assert.deepEqual(parseCustomOriginPattern("localhost:11434"), {
      origin: "http://localhost:11434",
      pattern: "http://localhost/*",
    });

    assert.deepEqual(parseCustomOriginPattern("http://127.0.0.1:8080"), {
      origin: "http://127.0.0.1:8080",
      pattern: "http://127.0.0.1/*",
    });

    assert.deepEqual(parseCustomOriginPattern("http://[::1]:3000/chat"), {
      origin: "http://[::1]:3000",
      pattern: "http://[::1]/*",
    });

    assert.deepEqual(parseCustomOriginPattern("https://192.168.1.10:8443/chat"), {
      origin: "https://192.168.1.10:8443",
      pattern: "https://192.168.1.10/*",
    });
  });

  it("rejects non-localhost HTTP, wildcards, invalid hostnames, and non-web schemes", () => {
    assert.throws(() => parseCustomOriginPattern(""));
    assert.throws(() => parseCustomOriginPattern("not-a-url"));
    assert.throws(() => parseCustomOriginPattern("http://example.com"));
    assert.throws(() => parseCustomOriginPattern("file:///etc/passwd"));
    assert.throws(() => parseCustomOriginPattern("javascript:alert(1)"));
    assert.throws(() => parseCustomOriginPattern("*.com"), /Wildcards/);
    assert.throws(() => parseCustomOriginPattern("https://*.com"), /Wildcards/);
    assert.throws(() => parseCustomOriginPattern("https://*.example.com"), /Wildcards/);
    assert.throws(() => parseCustomOriginPattern("*.*.com"), /Wildcards/);
    assert.throws(() => parseCustomOriginPattern("https://*.*.com"), /Wildcards/);
    assert.throws(() => parseCustomOriginPattern("https://-bad.example.com"));
    assert.throws(() => parseCustomOriginPattern("https://bad-.example.com"));
    assert.throws(() => parseCustomOriginPattern("https://foo..example.com"));
    assert.throws(() => parseCustomOriginPattern("https://bad_host.example.com"));
    assert.throws(() => parseCustomOriginPattern("https://example.123"));
  });

  it("generates distinct deterministic script IDs for long origins sharing a 60-char prefix", () => {
    const sharedPrefix = "https://very-long-subdomain-prefix-for-testing-origin-collision";
    const originA = `${sharedPrefix}-alpha.example.com`;
    const originB = `${sharedPrefix}-beta.example.com`;
    assert.equal(originA.slice(0, 60), originB.slice(0, 60));

    const idsA = buildOriginScriptIds(originA);
    const idsB = buildOriginScriptIds(originB);
    assert.deepEqual(idsA, buildOriginScriptIds(originA));
    assert.notDeepEqual(idsA, idsB);
    assert.match(
      buildOriginScriptIds("https://chat.example.com")[0] ?? "",
      /^pps-iso-https___chat_example_com-[a-z0-9]+$/
    );
    assert.notDeepEqual(
      buildOriginScriptIds("https://a.b.example.com"),
      buildOriginScriptIds("https://a-b.example.com")
    );
  });

  it("uses port-less pattern origin for script IDs in both requestSingleOriginAccess and revokeSingleOriginAccess", async () => {
    const env = installDomEnv();
    const registeredIds: string[] = [];
    const unregisteredIds: string[] = [];
    env.chrome.permissionsRequest = async () => true;
    env.chrome.permissionsRemove = async () => true;
    env.chrome.scriptingRegister = async (scripts) => {
      for (const s of scripts) registeredIds.push(s.id);
    };
    env.chrome.scriptingUnregister = async (filter) => {
      for (const id of filter?.ids ?? []) unregisteredIds.push(id);
    };

    try {
      await requestSingleOriginAccess("https://chat.example.com:8443");
      await revokeSingleOriginAccess("https://chat.example.com/*");
      assert.deepEqual(registeredIds, buildOriginScriptIds("https://chat.example.com"));
      assert.deepEqual(unregisteredIds, [
        ...buildOriginScriptIds("https://chat.example.com"),
        ...buildOriginScriptIds("https://chat.example.com"),
      ]);
    } finally {
      env.teardown();
    }
  });
});
