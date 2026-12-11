import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_HOST_PERMISSIONS,
  EXTENSION_ARTIFACTS,
  OPTIONAL_HOST_PERMISSIONS,
  REPOSITORY_URL,
  VALID_TARGETS,
  buildManifest,
  collectManifestFilePaths,
  type BuildTarget,
} from "../src/extension/manifests/manifest.js";

const STRICT_ORIGIN_RE = /^https:\/\/(?:[a-z0-9-]+\.)+[a-z]{2,}\/\*$/;

describe("extension manifest security invariants", () => {
  for (const target of VALID_TARGETS) {
    it(`${target} manifest enforces strict CSP, allowlisted origins, and frame-complete content scripts`, () => {
      const manifest = buildManifest(target, "1.0.0");
      assert.equal(manifest.manifest_version, 3);
      assert.equal(manifest.version, "1.0.0");
      assert.equal(manifest.homepage_url, REPOSITORY_URL);

      assert.equal(
        manifest.content_security_policy.extension_pages,
        "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'",
      );

      assert.ok(manifest.host_permissions.length > 0);
      assert.equal(
        new Set(manifest.host_permissions).size,
        manifest.host_permissions.length,
      );
      for (const origin of manifest.host_permissions) {
        assert.match(origin, STRICT_ORIGIN_RE);
      }

      assert.deepEqual(manifest.optional_host_permissions, [
        "https://*/*",
        "http://localhost/*",
        "http://127.0.0.1/*",
        "http://[::1]/*",
      ]);

      assert.equal(manifest.content_scripts.length, 1);
      const isolatedScript = manifest.content_scripts.find((s) =>
        s.js.includes("content/isolated.js"),
      );
      assert.ok(isolatedScript);

      assert.equal(isolatedScript.run_at, "document_start");
      assert.equal(isolatedScript.all_frames, true);
      assert.equal(isolatedScript.match_origin_as_fallback, true);
      assert.equal("world" in isolatedScript, false);
      assert.deepEqual(isolatedScript.matches, manifest.host_permissions);
    });
  }

  it("configures chrome target permissions and structure strictly", () => {
    const manifest = buildManifest("chrome", "1.2.3");
    assert.deepEqual(manifest.permissions, ["storage", "scripting"]);
    assert.equal(manifest.background.service_worker, "background/index.js");
    assert.equal(manifest.background.type, "module");
    assert.equal(manifest.action.default_popup, "ui/popup.html");
    assert.equal("side_panel" in manifest, false);
    assert.equal("scripts" in manifest.background, false);
    assert.equal("sidebar_action" in manifest, false);
    assert.equal("browser_specific_settings" in manifest, false);
  });

  it("configures firefox target permissions, AMO data_collection_permissions, and structure strictly", () => {
    const manifest = buildManifest("firefox", "1.2.3");
    assert.deepEqual(manifest.permissions, ["storage", "scripting"]);
    assert.deepEqual(manifest.background.scripts, ["background/index.js"]);
    assert.equal(manifest.background.type, "module");
    assert.equal(manifest.action.default_popup, "ui/popup.html");
    assert.equal("sidebar_action" in manifest, false);
    assert.deepEqual(manifest.browser_specific_settings.gecko, {
      id: "prompt-privacy-shield@roolsec",
      strict_min_version: "140.0",
      data_collection_permissions: {
        required: ["none"],
      },
    });
    assert.equal("service_worker" in manifest.background, false);
    assert.equal("side_panel" in manifest, false);
  });

  it("fails closed on invalid build targets and out-of-range or malformed versions", () => {
    for (const badTarget of [
      "safari",
      "",
      "constructor",
      "__proto__",
      null,
      undefined,
      123,
      {},
    ]) {
      assert.throws(() =>
        buildManifest(badTarget as unknown as BuildTarget, "1.0.0"),
      );
    }

    for (const badVersion of [
      "",
      "0.0.0",
      "01.0.0",
      "1.02.0",
      "1.0.03",
      "65536.0.0",
      "0.99999.0",
      "1.0",
      "1.0.0.0",
      "1.0.0-beta",
      "1.0.0\n",
      "v1.0.0",
      "abc",
      null,
      undefined,
      123,
    ]) {
      assert.throws(() =>
        buildManifest("chrome", badVersion as unknown as string),
      );
    }

    for (const validVersion of ["0.0.1", "1.0.0", "65535.65535.65535"]) {
      assert.equal(buildManifest("chrome", validVersion).version, validVersion);
    }
  });

  it("freezes shared constants and isolates arrays across manifest builds", () => {
    assert.equal(Object.isFrozen(VALID_TARGETS), true);
    assert.equal(Object.isFrozen(DEFAULT_HOST_PERMISSIONS), true);
    assert.equal(Object.isFrozen(OPTIONAL_HOST_PERMISSIONS), true);
    assert.equal(Object.isFrozen(EXTENSION_ARTIFACTS), true);

    const first = buildManifest("chrome", "1.0.0");
    first.host_permissions.push("https://evil.example/*");
    first.optional_host_permissions.pop();
    const firstMainScript = first.content_scripts[0];
    assert.ok(firstMainScript);
    firstMainScript.matches.push("https://evil.example/*");

    const second = buildManifest("chrome", "1.0.0");
    assert.deepEqual(second.host_permissions, [...DEFAULT_HOST_PERMISSIONS]);
    assert.deepEqual(second.optional_host_permissions, [
      ...OPTIONAL_HOST_PERMISSIONS,
    ]);
    const secondMainScript = second.content_scripts[0];
    assert.ok(secondMainScript);
    assert.deepEqual(secondMainScript.matches, [...DEFAULT_HOST_PERMISSIONS]);
  });

  it("collectManifestFilePaths lists every packaged file referenced by chrome and firefox manifests", () => {
    const expected = [
      "background/index.js",
      "content/isolated.js",
      "ui/popup.html",
      "icons/icon-16.png",
      "icons/icon-48.png",
      "icons/icon-128.png",
    ];
    assert.deepEqual(
      collectManifestFilePaths(buildManifest("chrome", "1.0.0")),
      expected,
    );
    assert.deepEqual(
      collectManifestFilePaths(buildManifest("firefox", "1.0.0")),
      expected,
    );
  });
});
