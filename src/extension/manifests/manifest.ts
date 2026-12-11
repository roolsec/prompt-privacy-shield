export const VALID_TARGETS = Object.freeze(["chrome", "firefox"] as const);

export type BuildTarget = (typeof VALID_TARGETS)[number];

export const EXTENSION_ARTIFACTS = Object.freeze({
  background: "background/index.js",
  contentIsolated: "content/isolated.js",
  uiPopupHtml: "ui/popup.html",
  uiPopupJs: "ui/popup.js",
  uiStylesCss: "ui/styles.css",
  icon16: "icons/icon-16.png",
  icon48: "icons/icon-48.png",
  icon128: "icons/icon-128.png",
  icon16Off: "icons/icon-16-off.png",
  icon48Off: "icons/icon-48-off.png",
  icon128Off: "icons/icon-128-off.png",
} as const);

export const REPOSITORY_URL =
  "https://github.com/roolsec/prompt-privacy-shield";

export const EXTENSION_PAGES_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

export const DEFAULT_HOST_PERMISSIONS: readonly string[] = Object.freeze([
  "https://chatgpt.com/*",
  "https://chat.openai.com/*",
  "https://claude.ai/*",
  "https://gemini.google.com/*",
  "https://aistudio.google.com/*",
  "https://perplexity.ai/*",
  "https://www.perplexity.ai/*",
  "https://duck.ai/*",
  "https://chat.deepseek.com/*",
  "https://grok.com/*",
  "https://chat.mistral.ai/*",
  "https://chat.qwen.ai/*",
  "https://chat.qwen.com/*",
  "https://copilot.microsoft.com/*",
  "https://poe.com/*",
  "https://notebooklm.google.com/*",
]);

export const OPTIONAL_HOST_PERMISSIONS: readonly string[] = Object.freeze([
  "https://*/*",
  "http://localhost/*",
  "http://127.0.0.1/*",
  "http://[::1]/*",
]);

export interface ContentScriptEntry {
  matches: string[];
  js: string[];
  run_at: "document_start";
  all_frames: true;
  match_origin_as_fallback: true;
}

export interface ExtensionIcons {
  "16": typeof EXTENSION_ARTIFACTS.icon16;
  "48": typeof EXTENSION_ARTIFACTS.icon48;
  "128": typeof EXTENSION_ARTIFACTS.icon128;
}

export interface BaseExtensionManifest {
  manifest_version: 3;
  name: string;
  version: string;
  description: string;
  homepage_url: string;
  icons: ExtensionIcons;
  host_permissions: string[];
  optional_host_permissions: string[];
  action: {
    default_title: string;
    default_popup: typeof EXTENSION_ARTIFACTS.uiPopupHtml;
    default_icon: ExtensionIcons;
  };
  content_security_policy: {
    extension_pages: string;
  };
  content_scripts: ContentScriptEntry[];
}

export type ChromePermission = "storage" | "scripting";
export type FirefoxPermission = "storage" | "scripting";

export interface ChromeExtensionManifest extends BaseExtensionManifest {
  permissions: ChromePermission[];
  background: {
    service_worker: typeof EXTENSION_ARTIFACTS.background;
    type: "module";
  };
}

export interface FirefoxExtensionManifest extends BaseExtensionManifest {
  permissions: FirefoxPermission[];
  background: {
    scripts: [typeof EXTENSION_ARTIFACTS.background];
    type: "module";
  };
  browser_specific_settings: {
    gecko: {
      id: string;
      strict_min_version: "140.0";
      data_collection_permissions: {
        required: ["none"];
      };
    };
  };
}

export type ExtensionManifest =
  | ChromeExtensionManifest
  | FirefoxExtensionManifest;

const VERSION_SEGMENT_RE =
  /^(?:0|[1-9]\d{0,4})\.(?:0|[1-9]\d{0,4})\.(?:0|[1-9]\d{0,4})$/;

export function isBuildTarget(value: unknown): value is BuildTarget {
  return (
    typeof value === "string" &&
    (VALID_TARGETS as readonly string[]).includes(value)
  );
}

export function isValidExtensionVersion(value: unknown): value is string {
  if (typeof value !== "string" || !VERSION_SEGMENT_RE.test(value)) {
    return false;
  }
  const parts = value.split(".").map(Number);
  return (
    parts.length === 3 &&
    parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 65535) &&
    parts.some((n) => n > 0)
  );
}

export function buildManifest(
  target: "chrome",
  version: string,
): ChromeExtensionManifest;
export function buildManifest(
  target: "firefox",
  version: string,
): FirefoxExtensionManifest;
export function buildManifest(
  target: BuildTarget,
  version: string,
): ExtensionManifest;
export function buildManifest(
  target: BuildTarget,
  version: string,
): ExtensionManifest {
  if (!isBuildTarget(target)) {
    throw new Error(`Unsupported build target: ${String(target)}`);
  }
  if (!isValidExtensionVersion(version)) {
    throw new Error(`Invalid extension version: ${String(version)}`);
  }

  const icons: ExtensionIcons = {
    "16": EXTENSION_ARTIFACTS.icon16,
    "48": EXTENSION_ARTIFACTS.icon48,
    "128": EXTENSION_ARTIFACTS.icon128,
  };

  const base: BaseExtensionManifest = {
    manifest_version: 3,
    name: "Prompt Privacy Shield",
    version,
    description:
      "Detects and masks credentials and personal data in prompts before they reach AI web services, and restores them locally.",
    homepage_url: REPOSITORY_URL,
    icons,
    host_permissions: [...DEFAULT_HOST_PERMISSIONS],
    optional_host_permissions: [...OPTIONAL_HOST_PERMISSIONS],
    action: {
      default_title: "Prompt Privacy Shield",
      default_popup: EXTENSION_ARTIFACTS.uiPopupHtml,
      default_icon: { ...icons },
    },
    content_security_policy: {
      extension_pages: EXTENSION_PAGES_CSP,
    },
    content_scripts: [
      {
        matches: [...DEFAULT_HOST_PERMISSIONS],
        js: [EXTENSION_ARTIFACTS.contentIsolated],
        run_at: "document_start",
        all_frames: true,
        match_origin_as_fallback: true,
      },
    ],
  };

  if (target === "chrome") {
    return {
      ...base,
      permissions: ["storage", "scripting"],
      background: {
        service_worker: EXTENSION_ARTIFACTS.background,
        type: "module",
      },
    };
  }

  return {
    ...base,
    permissions: ["storage", "scripting"],
    background: {
      scripts: [EXTENSION_ARTIFACTS.background],
      type: "module",
    },
    browser_specific_settings: {
      gecko: {
        id: "prompt-privacy-shield@roolsec",
        strict_min_version: "140.0",
        data_collection_permissions: {
          required: ["none"],
        },
      },
    },
  };
}

export function collectManifestFilePaths(
  manifest: ExtensionManifest,
): string[] {
  const paths = new Set<string>();
  if ("service_worker" in manifest.background) {
    paths.add(manifest.background.service_worker);
  } else {
    for (const script of manifest.background.scripts) {
      paths.add(script);
    }
  }
  for (const cs of manifest.content_scripts) {
    for (const file of cs.js) {
      paths.add(file);
    }
  }
  paths.add(manifest.action.default_popup);
  for (const iconPath of Object.values(manifest.icons)) {
    paths.add(iconPath);
  }
  for (const iconPath of Object.values(manifest.action.default_icon)) {
    paths.add(iconPath);
  }
  return Array.from(paths);
}
