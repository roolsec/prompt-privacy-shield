import type { ScopeMode } from "./protocol.js";

export interface TrustedSenderInfo {
  id?: string | undefined;
  frameId?: number | undefined;
  origin?: string | undefined;
  url?: string | undefined;
  tab?: {
    id?: number | undefined;
    url?: string | undefined;
  } | undefined;
}

const MAX_CHAT_PATH_LENGTH = 256;

function parseHttpOrigin(rawUrl: string | undefined): string | null {
  if (!rawUrl || rawUrl === "null") return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function normalizePathname(rawUrl: string | undefined, expectedOrigin: string): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.origin !== expectedOrigin) return null;
    let pathname = parsed.pathname;
    if (pathname.length > 1 && pathname.endsWith("/")) {
      pathname = pathname.slice(0, -1);
    }
    if (pathname.length > MAX_CHAT_PATH_LENGTH) {
      pathname = pathname.slice(0, MAX_CHAT_PATH_LENGTH);
    }
    return pathname || "/";
  } catch {
    return null;
  }
}

export function isTrustedExtensionUiSender(
  sender: TrustedSenderInfo,
  extensionId: string
): boolean {
  if (!extensionId || sender.id !== extensionId) return false;
  if (sender.tab !== undefined) return false;
  if (typeof sender.url !== "string") return false;
  return (
    sender.url.startsWith("chrome-extension://") ||
    sender.url.startsWith("moz-extension://")
  );
}

export function deriveTrustedOrigin(
  sender: TrustedSenderInfo,
  allowOpaqueOriginFallback = false
): string | null {
  if (sender.origin === "null" && !allowOpaqueOriginFallback) {
    return null;
  }
  return (
    parseHttpOrigin(sender.origin) ??
    parseHttpOrigin(sender.url) ??
    parseHttpOrigin(sender.tab?.url)
  );
}

export function buildVaultScopeKey(
  scopeMode: ScopeMode,
  sender: TrustedSenderInfo,
  requestedPageUrl?: string,
  allowOpaqueOriginFallback = false
): string | null {
  const origin = deriveTrustedOrigin(sender, allowOpaqueOriginFallback);
  if (!origin) {
    return null;
  }

  if (scopeMode === "global") {
    return "global";
  }

  if (scopeMode === "site") {
    return `site:${origin}`;
  }

  // In SPA chat apps, content scripts may pass location.href for route changes,
  // but we accept its pathname only if its origin strictly matches the trusted origin.
  const chatPath =
    normalizePathname(requestedPageUrl, origin) ??
    normalizePathname(sender.tab?.url, origin) ??
    normalizePathname(sender.url, origin);

  if (chatPath) {
    return `dialog:${origin}::${chatPath}`;
  }

  const tabId = sender.tab?.id;
  if (typeof tabId === "number" && Number.isInteger(tabId) && tabId >= 0) {
    return `dialog:${origin}::tab:${tabId}`;
  }

  return `dialog:${origin}::root`;
}
