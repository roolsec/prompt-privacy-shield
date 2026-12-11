import {
  type CustomTermEntry,
  type PrivacyCategory,
} from "../../../core/index.js";
import type { LocaleCode, LocaleMessages } from "../../../i18n/types.js";
import { getCategoryLabel } from "../../../i18n/index.js";
import type {
  ContentConfig,
  ScopeMode,
  SendActionMode,
  ThemeMode,
} from "../../background/protocol.js";
import { createCategorySelect, createEl } from "../../ui/shared-ui.js";
import { createSvgIcon, type IconName } from "./icons.js";

export interface UnmaskedChipItem {
  value: string;
  category: PrivacyCategory;
  preview: string;
}

export interface MaskedChipItem {
  token: string;
  category: PrivacyCategory;
  preview: string;
}

export interface FloatingHudState {
  hasEditor: boolean;
  active: boolean;
  enabled: boolean;
  sendAction: SendActionMode;
  scopeMode: ScopeMode;
  theme: ThemeMode;
  locale: LocaleCode;
  pauseSeconds: number;
  pauseRemainingSec: number;
  vaultCount: number;
  unmaskedCount: number;
  maskedCount: number;
  unmaskedChips: readonly UnmaskedChipItem[];
  maskedChips: readonly MaskedChipItem[];
  selectionPreview: string | null;
  selectionKind: "masked" | "sensitive" | "skipped" | "plain" | null;
  selectionValue: string | null;
  selectionCategory: PrivacyCategory | null;
  chatShowingOriginals: boolean;
  customTerms: readonly CustomTermEntry[];
  excludedValues: readonly string[];
  messages: LocaleMessages;
}

export interface FloatingBarCallbacks {
  onMaskDraft: () => void;
  onMaskAndSend: () => void;
  onSendUnmasked: () => void;
  onUnmaskDraft: () => void;
  onUnmaskSingleToken: (token: string) => void;
  onCancelMaskedToken: (token: string) => void;
  onToggleChatReveal: () => void;
  onIgnoreValue: (value: string) => void;
  onMaskSingleValue: (value: string, category: PrivacyCategory) => void;
  onMaskSelection: (category: PrivacyCategory) => void;
  onAddSelectionToDict: (category: PrivacyCategory) => void;
  onToggleSkipOnce: (skip: boolean) => void;
  onIgnoreSelection: () => void;
  onDismissSelection: () => void;
  onTogglePause: () => void;
  onUpdateSettings: (patch: Partial<ContentConfig>) => void;
  onCopyAiInstruction: () => void;
}

interface PanelPosition {
  left: number;
  top: number;
  right?: number;
  alignRight?: boolean;
}

const SHADOW_CSS = `
  :host {
    all: initial;
    position: fixed;
    right: 16px;
    bottom: 16px;
    z-index: 2147483647;
    pointer-events: none;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    color-scheme: light;
    --ps-bg: #ffffff;
    --ps-card: #f1f5f9;
    --ps-border: #cbd5e1;
    --ps-text: #0f172a;
    --ps-muted: #475569;
    --ps-accent: #e2e8f0;
    --ps-primary: #2563eb;
    --ps-primary-fg: #ffffff;
    --ps-danger: #dc2626;
    --ps-ok: #16a34a;
    --ps-warn: #ca8a04;
  }
  @media (prefers-color-scheme: dark) {
    :host(:not([data-ps-theme="light"])) {
      color-scheme: dark;
      --ps-bg: #1e293b;
      --ps-card: #334155;
      --ps-border: #475569;
      --ps-text: #f8fafc;
      --ps-muted: #94a3b8;
      --ps-accent: #475569;
      --ps-primary: #3b82f6;
      --ps-primary-fg: #ffffff;
      --ps-danger: #f87171;
      --ps-ok: #4ade80;
      --ps-warn: #facc15;
    }
  }
  :host([data-ps-theme="dark"]) {
    color-scheme: dark;
    --ps-bg: #1e293b;
    --ps-card: #334155;
    --ps-border: #475569;
    --ps-text: #f8fafc;
    --ps-muted: #94a3b8;
    --ps-accent: #475569;
    --ps-primary: #3b82f6;
    --ps-primary-fg: #ffffff;
    --ps-danger: #f87171;
    --ps-ok: #4ade80;
    --ps-warn: #facc15;
  }
  :host([data-ps-theme="light"]) {
    color-scheme: light;
    --ps-bg: #ffffff;
    --ps-card: #f1f5f9;
    --ps-border: #cbd5e1;
    --ps-text: #0f172a;
    --ps-muted: #475569;
    --ps-accent: #e2e8f0;
    --ps-primary: #2563eb;
    --ps-primary-fg: #ffffff;
    --ps-danger: #dc2626;
    --ps-ok: #16a34a;
    --ps-warn: #ca8a04;
  }
  *, *::before, *::after { box-sizing: border-box; }
  button { margin: 0; font-family: inherit; position: relative; z-index: 1; }
  input, select, textarea { margin: 0; font-family: inherit; color-scheme: inherit; }
  svg { pointer-events: none; flex-shrink: 0; }
  .ps-root {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 8px;
    pointer-events: none;
    color: var(--ps-text);
    font-size: 12px;
    line-height: 1.4;
  }
  .ps-root > * { pointer-events: auto; }
  .ps-bar-slot {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 8px;
  }
  .ps-toast {
    max-width: 440px;
    padding: 7px 11px;
    border-radius: 8px;
    border: 1px solid var(--ps-border);
    background: var(--ps-bg);
    box-shadow: 0 8px 24px rgba(0,0,0,0.18);
    font-size: 12px;
  }
  .ps-toast-warn { border-color: var(--ps-danger); color: var(--ps-danger); }
  .ps-toast-ok { border-color: var(--ps-ok); }
  .ps-banner {
    max-width: 560px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 7px 10px;
    border-radius: 10px;
    border: 1px solid var(--ps-border);
    background: var(--ps-bg);
    box-shadow: 0 8px 24px rgba(0,0,0,0.18);
  }
  .ps-sel-bar {
    max-width: 560px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 10px;
    border-radius: 10px;
    border: 1px solid var(--ps-border);
    background: var(--ps-bg);
    box-shadow: 0 8px 24px rgba(0,0,0,0.18);
  }
  .ps-banner-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    width: 100%;
  }
  .ps-banner-toggle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    background: transparent;
    border: none;
    padding: 3px 6px;
    margin: -3px -6px;
    border-radius: 6px;
    color: var(--ps-text);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
  }
  .ps-banner-toggle:hover { background: var(--ps-card); }
  .ps-banner-details {
    display: flex;
    flex-direction: column;
    gap: 6px;
    max-height: 160px;
    overflow-y: auto;
    padding-top: 6px;
    border-top: 1px solid var(--ps-border);
    width: 100%;
  }
  .ps-chip-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    background: transparent;
    border: none;
    color: var(--ps-text);
    padding: 3px 6px;
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
    max-width: 175px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ps-chip-btn:hover { background: var(--ps-accent); }
  .ps-chip-unmasked { border-color: color-mix(in srgb, var(--ps-warn) 55%, var(--ps-border)); }
  .ps-chip-masked { border-color: color-mix(in srgb, var(--ps-ok) 45%, var(--ps-border)); }
  .ps-chip-unmasked .ps-chip-btn svg { color: var(--ps-warn); }
  .ps-chip-masked .ps-chip-btn svg { color: var(--ps-ok); }
  .ps-banner-info {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .ps-banner-label { font-weight: 600; }
  .ps-icon-warn { color: var(--ps-danger); display: inline-flex; }
  .ps-icon-ok { color: var(--ps-primary); display: inline-flex; }
  .ps-chips { display: flex; flex-wrap: wrap; gap: 4px; }
  .ps-chip-group {
    display: inline-flex;
    align-items: center;
    border: 1px solid var(--ps-border);
    background: var(--ps-card);
    border-radius: 5px;
    overflow: hidden;
  }
  .ps-chip-label {
    padding: 2px 5px;
    font-size: 11px;
    color: var(--ps-text);
    max-width: 140px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ps-chip-main {
    background: transparent;
    border: none;
    color: var(--ps-text);
    padding: 2px 6px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
  }
  .ps-chip-x {
    background: transparent;
    border: none;
    border-left: 1px solid var(--ps-border);
    color: var(--ps-muted);
    padding: 4px 7px;
    display: inline-flex;
    align-items: center;
    cursor: pointer;
  }
  .ps-chip-x:hover { background: var(--ps-accent); color: var(--ps-danger); }
  .ps-banner-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .ps-sel-check {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 5px 9px;
    border-radius: 6px;
    border: 1px solid var(--ps-border);
    background: var(--ps-card);
    font-size: 12px;
    font-weight: 500;
    color: var(--ps-text);
    cursor: pointer;
    user-select: none;
  }
  .ps-sel-check:hover { background: var(--ps-accent); }
  .ps-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    border-radius: 6px;
    padding: 5px 9px;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    border: 1px solid transparent;
  }
  .ps-btn-primary { background: var(--ps-primary); color: var(--ps-primary-fg); }
  .ps-btn-primary:hover { opacity: 0.92; }
  .ps-btn-secondary {
    background: var(--ps-card);
    color: var(--ps-text);
    border-color: var(--ps-border);
  }
  .ps-btn-secondary:hover { background: var(--ps-accent); }
  .ps-btn-danger-outline {
    background: transparent;
    color: var(--ps-danger);
    border-color: color-mix(in srgb, var(--ps-danger) 55%, var(--ps-border));
  }
  .ps-btn-danger-outline:hover {
    background: color-mix(in srgb, var(--ps-danger) 10%, transparent);
  }
  .ps-pill-row {
    display: flex;
    gap: 6px;
    align-items: center;
    cursor: grab;
    touch-action: none;
    user-select: none;
  }
  .ps-pill-row:active { cursor: grabbing; }
  .ps-pill-btn {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 6px 10px;
    border-radius: 999px;
    border: 1px solid var(--ps-border);
    background: var(--ps-bg);
    color: var(--ps-text);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    box-shadow: 0 4px 14px rgba(0,0,0,0.14);
  }
  .ps-pill-btn:hover { background: var(--ps-accent); }
  .ps-pill-icon {
    width: 28px;
    height: 28px;
    padding: 0;
    justify-content: center;
    flex-shrink: 0;
  }
  .ps-pill-off { border-color: var(--ps-danger); color: var(--ps-danger); }
  .ps-pill-countdown {
    font-size: 11px;
    font-weight: 700;
    line-height: 1;
    font-variant-numeric: tabular-nums;
    border-color: color-mix(in srgb, var(--ps-warn) 65%, var(--ps-border));
    color: var(--ps-warn);
  }
  .ps-pill-countdown-sm {
    font-size: 9.5px;
    letter-spacing: -0.03em;
  }
  .ps-mini-btn {
    position: relative;
    width: 36px;
    height: 36px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 999px;
    border: 1px solid var(--ps-border);
    background: var(--ps-bg);
    color: var(--ps-text);
    cursor: grab;
    touch-action: none;
    box-shadow: 0 4px 14px rgba(0,0,0,0.18);
  }
  .ps-mini-btn:hover { background: var(--ps-accent); }
  .ps-mini-btn:active { cursor: grabbing; }
  .ps-pill-btn.ps-shield-on,
  .ps-mini-btn.ps-shield-on { color: var(--ps-ok); }
  .ps-pill-btn.ps-shield-off,
  .ps-mini-btn.ps-shield-off { color: var(--ps-danger); }
  .ps-pill-btn.ps-scope-dialog,
  .ps-mini-btn.ps-scope-dialog { border: 2px solid var(--ps-ok); }
  .ps-pill-btn.ps-scope-site,
  .ps-mini-btn.ps-scope-site { border: 2px solid var(--ps-warn); }
  .ps-pill-btn.ps-scope-global,
  .ps-mini-btn.ps-scope-global { border: 2px solid var(--ps-danger); }
  .ps-mini-badge {
    position: absolute;
    top: -4px;
    right: -4px;
    min-width: 16px;
    height: 16px;
    padding: 0 4px;
    border-radius: 999px;
    font-size: 10px;
    font-weight: 700;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: #ffffff;
  }
  .ps-mini-badge-warn { background: var(--ps-danger); }
  .ps-mini-badge-ok { background: var(--ps-primary); }
  .ps-drawer {
    width: min(400px, calc(100vw - 32px));
    max-height: min(500px, calc(100vh - 100px));
    display: flex;
    flex-direction: column;
    border-radius: 12px;
    border: 1px solid var(--ps-border);
    background: var(--ps-bg);
    box-shadow: 0 14px 36px rgba(0,0,0,0.24);
    overflow: hidden;
  }
  .ps-drawer-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 9px 12px;
    border-bottom: 1px solid var(--ps-border);
    font-weight: 600;
    font-size: 13px;
  }
  .ps-drawer-title { display: inline-flex; align-items: center; gap: 6px; }
  .ps-drawer-body {
    padding: 10px 12px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .ps-section-card {
    background: var(--ps-card);
    border: 1px solid var(--ps-border);
    border-radius: 8px;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .ps-drawer-bottom {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 12px;
    border-top: 1px solid var(--ps-border);
    background: var(--ps-bg);
  }
  .ps-drawer-bottom .ps-field-hint {
    flex: 1;
    min-width: 0;
  }
  .ps-drawer-bottom .ps-btn {
    flex-shrink: 0;
  }
  .ps-input, .ps-select {
    padding: 5px 8px;
    border-radius: 6px;
    border: 1px solid var(--ps-border);
    background: var(--ps-card);
    background-color: var(--ps-card);
    color: var(--ps-text);
    font-size: 12px;
    font-weight: 500;
    outline: none;
  }
  .ps-select { cursor: pointer; }
  .ps-select option { background-color: var(--ps-bg); color: var(--ps-text); }
  .ps-input:focus, .ps-select:focus { border-color: var(--ps-primary); }
  .ps-field-hint { font-size: 11px; color: var(--ps-muted); white-space: pre-line; }
  .ps-form { display: flex; gap: 6px; }
  .ps-form .ps-input { flex: 1; min-width: 0; }
  .ps-icon-btn {
    background: transparent;
    border: none;
    color: var(--ps-muted);
    padding: 4px;
    cursor: pointer;
    display: inline-flex;
    border-radius: 4px;
  }
  .ps-icon-btn:hover { background: var(--ps-accent); color: var(--ps-text); }
`;

function makeButton(
  label: string,
  opts: {
    className: string;
    icon?: IconName | undefined;
    title?: string | undefined;
    preserveSelection?: boolean | undefined;
    onClick: () => void;
  }
): HTMLButtonElement {
  const btn = createEl("button", opts.className);
  btn.type = "button";
  if (opts.title) btn.title = opts.title;
  if (opts.icon) btn.append(createSvgIcon(opts.icon, 14));
  if (label) btn.append(document.createTextNode(label));
  if (opts.preserveSelection) {
    btn.addEventListener("mousedown", (ev) => {
      if (!ev.isTrusted) return;
      ev.preventDefault();
    });
  }
  btn.addEventListener("click", (ev) => {
    if (!ev.isTrusted) return;
    ev.preventDefault();
    ev.stopPropagation();
    opts.onClick();
  });
  return btn;
}

export class FloatingBar {
  readonly host: HTMLDivElement;
  private readonly shadow: ShadowRoot;
  private readonly rootWrap: HTMLDivElement;
  private readonly drawerSlot: HTMLDivElement;
  private readonly barSlot: HTMLDivElement;
  private anchorBarEl: HTMLElement | null = null;
  private minimized = false;
  private drawerOpen = false;
  private bannerExpanded = false;
  private selectedCategory: PrivacyCategory = "OTHER";
  private lastPlainSelectionValue: string | null = null;
  private drawerDictCategory: PrivacyCategory = "OTHER";
  private panelPos: PanelPosition | null = null;
  private suppressDragClickUntil = 0;
  private lastShieldClickAt = 0;
  private shieldClickTimer: number | null = null;
  private noticeText = "";
  private noticeTone: "ok" | "warn" = "ok";
  private noticeTimer: number | null = null;
  private lastState: FloatingHudState | null = null;
  private lastRenderKey = "";
  private lastDrawerRenderKey = "";
  private drawerTermDraft = "";
  private drawerExDraft = "";
  private isPointerInteracting = false;
  private pendingState: FloatingHudState | null = null;
  private readonly onFinishInteraction: () => void;
  private readonly onWindowResize: () => void;
  private activeDragCleanup: (() => void) | null = null;
  private interactionFlushTimer: number | null = null;
  private destroyed = false;

  constructor(private readonly callbacks: FloatingBarCallbacks) {
    this.host = document.createElement("div");
    this.host.setAttribute("data-pps-root", "true");
    this.shadow = this.host.attachShadow({ mode: "closed" });

    const style = document.createElement("style");
    style.textContent = SHADOW_CSS;

    this.rootWrap = createEl("div", "ps-root");
    this.drawerSlot = createEl("div");
    this.barSlot = createEl("div", "ps-bar-slot");
    this.rootWrap.append(this.drawerSlot, this.barSlot);
    this.shadow.append(style, this.rootWrap);

    this.rootWrap.addEventListener("pointerdown", () => {
      this.isPointerInteracting = true;
    });
    this.onFinishInteraction = (): void => {
      if (!this.isPointerInteracting) return;
      this.isPointerInteracting = false;
      const queued = this.pendingState;
      if (queued) {
        this.pendingState = null;
        if (this.interactionFlushTimer !== null) {
          window.clearTimeout(this.interactionFlushTimer);
          this.interactionFlushTimer = null;
        }
        this.interactionFlushTimer = window.setTimeout(() => {
          this.interactionFlushTimer = null;
          if (!this.destroyed && !this.isPointerInteracting) {
            this.render(queued);
          }
        }, 0);
      }
    };
    this.onWindowResize = (): void => this.applyPanelPosition();
    window.addEventListener("pointerup", this.onFinishInteraction, true);
    window.addEventListener("pointercancel", this.onFinishInteraction, true);

    this.mount();
    window.addEventListener("resize", this.onWindowResize);
  }

  mount(): void {
    if (this.destroyed || this.host.isConnected) return;
    // Remove orphaned hosts left behind when the extension reloads in an open tab.
    for (const stale of document.querySelectorAll('[data-pps-root="true"]')) {
      if (stale !== this.host) stale.remove();
    }
    const target = document.body ?? document.documentElement;
    if (target) {
      target.append(this.host);
    }
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    window.removeEventListener("pointerup", this.onFinishInteraction, true);
    window.removeEventListener("pointercancel", this.onFinishInteraction, true);
    window.removeEventListener("resize", this.onWindowResize);
    this.activeDragCleanup?.();
    this.activeDragCleanup = null;
    if (this.noticeTimer !== null) {
      window.clearTimeout(this.noticeTimer);
      this.noticeTimer = null;
    }
    if (this.shieldClickTimer !== null) {
      window.clearTimeout(this.shieldClickTimer);
      this.shieldClickTimer = null;
    }
    if (this.interactionFlushTimer !== null) {
      window.clearTimeout(this.interactionFlushTimer);
      this.interactionFlushTimer = null;
    }
    this.pendingState = null;
    this.isPointerInteracting = false;
    this.host.remove();
  }

  showNotice(text: string, tone: "ok" | "warn" = "ok", durationMs = 3200): void {
    if (this.destroyed) return;
    this.noticeText = text;
    this.noticeTone = tone;
    if (this.noticeTimer !== null) {
      window.clearTimeout(this.noticeTimer);
      this.noticeTimer = null;
    }
    if (text) {
      this.noticeTimer = window.setTimeout(() => {
        this.noticeText = "";
        this.noticeTimer = null;
        if (this.lastState) this.render(this.lastState);
      }, durationMs);
    }
    if (this.lastState) this.render(this.lastState);
  }

  private handleShieldClick(onSingleClick: () => void): void {
    const now = Date.now();
    if (now - this.lastShieldClickAt <= 260) {
      this.lastShieldClickAt = 0;
      if (this.shieldClickTimer !== null) {
        window.clearTimeout(this.shieldClickTimer);
        this.shieldClickTimer = null;
      }
      this.callbacks.onTogglePause();
      return;
    }
    this.lastShieldClickAt = now;
    if (this.shieldClickTimer !== null) {
      window.clearTimeout(this.shieldClickTimer);
    }
    this.shieldClickTimer = window.setTimeout(() => {
      this.shieldClickTimer = null;
      this.lastShieldClickAt = 0;
      onSingleClick();
    }, 260);
  }

  closeDrawer(): void {
    if (!this.drawerOpen) return;
    this.drawerOpen = false;
    if (this.lastState) this.render(this.lastState);
  }

  render(state: FloatingHudState): void {
    if (this.destroyed) return;
    this.lastState = state;
    if (this.isPointerInteracting) {
      this.pendingState = state;
      return;
    }

    if (state.unmaskedCount === 0 && state.maskedCount === 0) {
      this.bannerExpanded = false;
    }

    const renderKey = JSON.stringify([
      state.hasEditor,
      state.active,
      state.enabled,
      state.sendAction,
      state.scopeMode,
      state.theme,
      state.pauseSeconds,
      state.pauseRemainingSec,
      state.vaultCount,
      state.unmaskedCount,
      state.maskedCount,
      state.unmaskedChips,
      state.maskedChips,
      state.selectionPreview,
      state.selectionKind,
      state.selectionValue,
      state.selectionCategory,
      state.locale,
      state.chatShowingOriginals,
      state.customTerms,
      state.excludedValues,
      state.messages.languageLabel,
      this.minimized,
      this.drawerOpen,
      this.bannerExpanded,
      this.noticeText,
      this.noticeTone,
    ]);
    if (renderKey === this.lastRenderKey && this.host.isConnected) {
      return;
    }
    this.lastRenderKey = renderKey;

    this.mount();
    this.host.setAttribute("data-ps-theme", state.theme);

    while (this.barSlot.firstChild) {
      this.barSlot.removeChild(this.barSlot.firstChild);
    }
    this.anchorBarEl = null;

    if (!state.enabled) {
      this.drawerOpen = false;
      this.noticeText = "";
      this.lastDrawerRenderKey = "";
      while (this.drawerSlot.firstChild) {
        this.drawerSlot.removeChild(this.drawerSlot.firstChild);
      }
      this.host.style.display = "none";
      return;
    }

    if (!state.hasEditor && !this.drawerOpen && !this.noticeText) {
      this.host.style.display = "none";
      return;
    }
    this.host.style.display = "";

    const msg = state.messages;
    const shieldIconClass =
      !state.active || state.sendAction === "allow" ? "ps-shield-off" : "ps-shield-on";
    const scopeClass =
      state.scopeMode === "global"
        ? "ps-scope-global"
        : state.scopeMode === "site"
          ? "ps-scope-site"
          : "ps-scope-dialog";
    const shieldToneClass = `${shieldIconClass} ${scopeClass}`;

    if (this.noticeText) {
      const toast = createEl(
        "div",
        `ps-toast ${this.noticeTone === "warn" ? "ps-toast-warn" : "ps-toast-ok"}`,
        this.noticeText
      );
      toast.setAttribute("role", "status");
      toast.setAttribute("aria-live", "polite");
      this.barSlot.append(toast);
    }

    if (state.selectionKind !== "plain" || !state.selectionPreview) {
      this.selectedCategory = "OTHER";
      this.lastPlainSelectionValue = null;
    } else if (state.selectionValue !== this.lastPlainSelectionValue) {
      this.selectedCategory = "OTHER";
      this.lastPlainSelectionValue = state.selectionValue;
    }

    if (state.selectionPreview) {
      const selBar = createEl("div", "ps-sel-bar");
      this.attachDragHandle(selBar, true);
      const selInfo = createEl("div", "ps-banner-info");
      const iconWrap = createEl("span", "ps-icon-ok");
      iconWrap.append(createSvgIcon("shield", 14));
      selInfo.append(
        iconWrap,
        createEl(
          "span",
          "ps-banner-label",
          `${msg.banner.selectedPrefix} «${state.selectionPreview}»:`
        )
      );
      selBar.append(selInfo);

      const selActions = createEl("div", "ps-banner-actions");
      if (state.selectionKind === "masked" && state.selectionValue) {
        const tok = state.selectionValue;
        selActions.append(
          makeButton(msg.common.show, {
            className: "ps-btn ps-btn-primary",
            icon: "eye",
            preserveSelection: true,
            onClick: () => this.callbacks.onUnmaskSingleToken(tok),
          })
        );
      } else if (state.selectionKind === "sensitive" || state.selectionKind === "skipped") {
        const cat = state.selectionCategory ?? "OTHER";
        const isSkipped = state.selectionKind === "skipped";
        const skipLabel = createEl("label", "ps-sel-check");
        const skipCb = document.createElement("input");
        skipCb.type = "checkbox";
        skipCb.checked = isSkipped;
        skipCb.tabIndex = -1;
        skipLabel.addEventListener("mousedown", (ev) => {
          if (!ev.isTrusted) return;
          ev.preventDefault();
          this.callbacks.onToggleSkipOnce(!isSkipped);
        });
        skipLabel.append(skipCb, createEl("span", undefined, msg.common.skipThisTime));

        selActions.append(
          makeButton(msg.common.hide, {
            className: "ps-btn ps-btn-primary",
            icon: "eyeOff",
            preserveSelection: true,
            onClick: () => this.callbacks.onMaskSelection(cat),
          }),
          skipLabel,
          makeButton(msg.common.doNotMask, {
            className: "ps-btn ps-btn-secondary",
            preserveSelection: true,
            onClick: this.callbacks.onIgnoreSelection,
          })
        );
      } else {
        const catSelect = createCategorySelect(state.locale, this.selectedCategory, "ps-select");
        catSelect.addEventListener("change", () => {
          this.selectedCategory = catSelect.value as PrivacyCategory;
        });

        selActions.append(
          catSelect,
          makeButton(msg.common.hide, {
            className: "ps-btn ps-btn-primary",
            icon: "shield",
            preserveSelection: true,
            onClick: () => this.callbacks.onMaskSelection(this.selectedCategory),
          }),
          makeButton(msg.common.addToDictionary, {
            className: "ps-btn ps-btn-secondary",
            icon: "plus",
            preserveSelection: true,
            onClick: () => this.callbacks.onAddSelectionToDict(this.selectedCategory),
          })
        );
      }
      selBar.append(selActions);
      this.barSlot.append(selBar);
    }

    if (this.minimized) {
      const miniBtn = createEl("button", `ps-mini-btn ${shieldToneClass}`);
      miniBtn.type = "button";
      const statusHint =
        state.pauseRemainingSec > 0
          ? `${msg.extension.statusPaused} ${state.pauseRemainingSec}${msg.common.secUnit}`
          : !state.enabled
            ? msg.common.off
            : state.scopeMode === "global"
              ? msg.extension.statusGlobalScope
              : state.sendAction === "auto"
                ? msg.extension.statusAutoMask
                : state.sendAction === "confirm"
                  ? msg.extension.statusConfirm
                  : state.sendAction === "allow"
                    ? msg.extension.statusHighlightOnly
                    : msg.extension.statusBlock;
      miniBtn.title = `Prompt Privacy Shield (${statusHint})`;
      miniBtn.append(
        createSvgIcon(
          state.unmaskedCount > 0
            ? "shieldAlert"
            : state.active
              ? "shieldCheck"
              : "shield",
          16
        )
      );

      if (state.pauseRemainingSec > 0) {
        miniBtn.append(
          createEl(
            "span",
            "ps-mini-badge ps-mini-badge-warn",
            `${state.pauseRemainingSec}${msg.common.secUnit}`
          )
        );
      } else if (state.unmaskedCount > 0) {
        miniBtn.append(
          createEl("span", "ps-mini-badge ps-mini-badge-warn", String(state.unmaskedCount))
        );
      } else if (state.maskedChips.length > 0) {
        miniBtn.append(
          createEl(
            "span",
            "ps-mini-badge ps-mini-badge-ok",
            String(state.maskedChips.length)
          )
        );
      }

      this.anchorBarEl = miniBtn;
      this.attachDragHandle(miniBtn);
      miniBtn.addEventListener("click", (ev) => {
        if (!ev.isTrusted || Date.now() < this.suppressDragClickUntil) return;
        ev.stopPropagation();
        this.handleShieldClick(() => {
          this.minimized = false;
          if (this.lastState) this.render(this.lastState);
        });
      });

      this.barSlot.append(miniBtn);
      this.applyPanelPosition();
      return;
    }

    if (!state.selectionPreview && (state.unmaskedCount > 0 || state.maskedCount > 0)) {
      const banner = createEl("div", "ps-banner");
      this.attachDragHandle(banner, true);

      const totalCount = state.maskedCount + state.unmaskedCount;
      const topRow = createEl("div", "ps-banner-top");

      const toggleBtn = createEl("button", "ps-banner-toggle");
      toggleBtn.type = "button";
      toggleBtn.setAttribute("aria-expanded", String(this.bannerExpanded));
      const statusIcon = createEl(
        "span",
        state.unmaskedCount > 0 ? "ps-icon-warn" : "ps-icon-ok"
      );
      statusIcon.append(
        createSvgIcon(state.unmaskedCount > 0 ? "shieldAlert" : "shieldCheck", 15)
      );
      toggleBtn.append(
        statusIcon,
        createEl("span", undefined, `${msg.banner.maskedHeader} (${state.maskedCount}/${totalCount})`),
        createSvgIcon(this.bannerExpanded ? "chevronUp" : "chevronDown", 14)
      );
      toggleBtn.addEventListener("click", (ev) => {
        if (!ev.isTrusted) return;
        this.bannerExpanded = !this.bannerExpanded;
        if (this.lastState) this.render(this.lastState);
      });
      topRow.append(toggleBtn);

      const actions = createEl("div", "ps-banner-actions");
      if (state.maskedChips.length > 0) {
        actions.append(
          makeButton(msg.common.show, {
            className: "ps-btn ps-btn-secondary",
            icon: "eye",
            title: msg.banner.showDraftTooltip,
            preserveSelection: true,
            onClick: this.callbacks.onUnmaskDraft,
          })
        );
      }
      if (state.unmaskedCount > 0) {
        actions.append(
          makeButton(msg.common.hide, {
            className: "ps-btn ps-btn-secondary",
            icon: "shield",
            title: msg.banner.maskDraftTooltip,
            preserveSelection: true,
            onClick: this.callbacks.onMaskDraft,
          })
        );
        if (state.sendAction === "confirm") {
          actions.append(
            makeButton(msg.common.sendUnmasked, {
              className: "ps-btn ps-btn-danger-outline",
              title: msg.banner.sendUnmaskedTitle,
              preserveSelection: true,
              onClick: this.callbacks.onSendUnmasked,
            })
          );
        }
        actions.append(
          makeButton(msg.common.maskAndSend, {
            className: "ps-btn ps-btn-primary",
            preserveSelection: true,
            onClick: this.callbacks.onMaskAndSend,
          })
        );
      } else if (state.maskedChips.length > 0) {
        actions.append(
          makeButton(msg.common.send, {
            className: "ps-btn ps-btn-primary",
            preserveSelection: true,
            onClick: this.callbacks.onSendUnmasked,
          })
        );
      }
      topRow.append(actions);
      banner.append(topRow);

      if (this.bannerExpanded) {
        const details = createEl("div", "ps-banner-details");
        if (state.unmaskedChips.length > 0) {
          const chips = createEl("div", "ps-chips");
          for (const item of state.unmaskedChips) {
            const chip = createEl("span", "ps-chip-group ps-chip-unmasked");
            const catLabel = getCategoryLabel(state.locale, item.category) ?? item.category;
            chip.append(
              makeButton(item.preview, {
                className: "ps-chip-btn",
                icon: "eye",
                title: catLabel,
                preserveSelection: true,
                onClick: () => this.callbacks.onMaskSingleValue(item.value, item.category),
              })
            );
            chip.append(
              makeButton("", {
                className: "ps-chip-x",
                icon: "x",
                title: `${msg.banner.ignoreValueTitle}: ${item.value}`,
                preserveSelection: true,
                onClick: () => this.callbacks.onIgnoreValue(item.value),
              })
            );
            chips.append(chip);
          }
          details.append(chips);
        }
        if (state.maskedChips.length > 0) {
          const chips = createEl("div", "ps-chips");
          for (const chipItem of state.maskedChips.slice(0, 200)) {
            const group = createEl("span", "ps-chip-group ps-chip-masked");
            const catLabel = getCategoryLabel(state.locale, chipItem.category) ?? chipItem.category;
            group.append(
              makeButton(chipItem.preview, {
                className: "ps-chip-btn",
                icon: "eyeOff",
                title: `${catLabel} · ${chipItem.token}`,
                preserveSelection: true,
                onClick: () => this.callbacks.onUnmaskSingleToken(chipItem.token),
              })
            );
            group.append(
              makeButton("", {
                className: "ps-chip-x",
                icon: "x",
                title: `${chipItem.token} — ${msg.banner.cancelMaskTitle}`,
                preserveSelection: true,
                onClick: () => this.callbacks.onCancelMaskedToken(chipItem.token),
              })
            );
            chips.append(group);
          }
          details.append(chips);
        }
        banner.append(details);
      }

      this.barSlot.append(banner);
    }

    const pillRow = createEl("div", "ps-pill-row");
    if (state.enabled && state.vaultCount > 0) {
      pillRow.append(
        makeButton(
          state.chatShowingOriginals ? msg.extension.hideInChat : msg.extension.showInChat,
          {
            className: "ps-pill-btn",
            icon: state.chatShowingOriginals ? "eyeOff" : "eye",
            title: state.chatShowingOriginals
              ? msg.extension.showTokensInReplies
              : msg.extension.showOriginalsInReplies,
            onClick: () => {
              if (Date.now() < this.suppressDragClickUntil) return;
              this.callbacks.onToggleChatReveal();
            },
          }
        )
      );
    }
    const hiddenInEditorCount = state.maskedChips.length;
    const shieldBtn = makeButton(
      hiddenInEditorCount > 0 ? String(hiddenInEditorCount) : "",
      {
        className: `ps-pill-btn ${hiddenInEditorCount === 0 ? "ps-pill-icon" : ""} ${shieldToneClass}`,
        icon: state.active ? "shieldCheck" : "shield",
        title: !state.active
          ? msg.extension.openPanelOffTitle
          : state.scopeMode === "global"
            ? msg.extension.openPanelGlobalTitle
            : msg.extension.openPanelTitle,
        onClick: () => {
          if (Date.now() < this.suppressDragClickUntil) return;
          this.handleShieldClick(() => {
            this.drawerOpen = !this.drawerOpen;
            if (this.lastState) this.render(this.lastState);
          });
        },
      }
    );
    pillRow.append(shieldBtn);

    const pauseRem = state.pauseRemainingSec;
    pillRow.append(
      makeButton(pauseRem > 0 ? String(pauseRem) : "", {
        className: `ps-pill-btn ps-pill-icon ${!state.active ? "ps-pill-off" : ""} ${
          pauseRem > 0
            ? `ps-pill-countdown${pauseRem >= 100 ? " ps-pill-countdown-sm" : ""}`
            : ""
        }`,
        icon: pauseRem > 0 ? undefined : "power",
        title:
          pauseRem > 0
            ? `${msg.extension.powerPausedTitle} (${pauseRem}${msg.common.secUnit})`
            : !state.enabled
              ? msg.extension.powerOffTitle
              : state.pauseSeconds > 0
                ? `${msg.extension.powerPauseForTitle} (${state.pauseSeconds}${msg.common.secUnit})`
                : msg.extension.powerDisableTitle,
        onClick: () => {
          if (Date.now() < this.suppressDragClickUntil) return;
          this.callbacks.onTogglePause();
        },
      })
    );

    pillRow.append(
      makeButton("", {
        className: "ps-pill-btn ps-pill-icon",
        icon: "minimize",
        title: msg.extension.minimizeTitle,
        onClick: () => {
          if (Date.now() < this.suppressDragClickUntil) return;
          this.callbacks.onDismissSelection();
          this.minimized = true;
          this.drawerOpen = false;
          if (this.lastState) this.render(this.lastState);
        },
      })
    );

    this.anchorBarEl = pillRow;
    this.attachDragHandle(pillRow);
    this.barSlot.append(pillRow);
    this.renderDrawer(state);
    this.applyPanelPosition();
  }

  private renderDrawer(state: FloatingHudState): void {
    const drawerRenderKey = JSON.stringify([
      this.drawerOpen,
      this.minimized,
      state.enabled,
      state.locale,
      state.customTerms,
      state.excludedValues,
      state.messages.languageLabel,
    ]);
    if (
      drawerRenderKey === this.lastDrawerRenderKey &&
      (!this.drawerOpen || this.minimized || this.drawerSlot.firstChild !== null)
    ) {
      return;
    }
    this.lastDrawerRenderKey = drawerRenderKey;

    while (this.drawerSlot.firstChild) {
      this.drawerSlot.removeChild(this.drawerSlot.firstChild);
    }
    if (!this.drawerOpen || this.minimized) return;

    const msg = state.messages;
    const panel = createEl("div", "ps-drawer");
    this.attachDragHandle(panel, true);

    const header = createEl("div", "ps-drawer-header");
    const titleWrap = createEl("div", "ps-drawer-title");
    titleWrap.append(createSvgIcon("shield", 16), createEl("span", undefined, "Prompt Privacy Shield"));
    const headerActions = createEl("div", "ps-banner-actions");
    headerActions.append(
      makeButton("", {
        className: "ps-icon-btn",
        icon: "x",
        title: msg.common.close,
        onClick: () => {
          this.drawerOpen = false;
          if (this.lastState) this.render(this.lastState);
        },
      })
    );
    header.append(titleWrap, headerActions);
    panel.append(header);

    const body = createEl("div", "ps-drawer-body");

    const dictCard = createEl("div", "ps-section-card");
    dictCard.append(
      createEl(
        "div",
        "ps-banner-label",
        `${msg.terms.title} (${state.customTerms.length})`
      )
    );
    const addForm = createEl("form", "ps-form");
    const termInput = createEl("input", "ps-input");
    termInput.type = "text";
    termInput.placeholder = msg.terms.termPlaceholder;
    termInput.value = this.drawerTermDraft;
    termInput.addEventListener("input", () => {
      this.drawerTermDraft = termInput.value;
    });
    const dictCatSelect = createCategorySelect(state.locale, this.drawerDictCategory, "ps-select");
    dictCatSelect.addEventListener("change", () => {
      this.drawerDictCategory = dictCatSelect.value as PrivacyCategory;
    });
    const addBtn = createEl("button", "ps-btn ps-btn-primary", msg.common.add);
    addBtn.type = "submit";
    addForm.append(termInput, dictCatSelect, addBtn);
    addForm.addEventListener("submit", (ev) => {
      ev.preventDefault();
      if (!ev.isTrusted) return;
      const val = termInput.value.trim();
      if (val.length < 2) {
        this.showNotice(msg.notices.termMinLength, "warn");
        return;
      }
      this.drawerTermDraft = "";
      const lower = val.toLowerCase();
      const nextTerms = [
        ...state.customTerms.filter((x) => x.term.toLowerCase() !== lower),
        { term: val, category: dictCatSelect.value as PrivacyCategory },
      ];
      this.callbacks.onUpdateSettings({ customTerms: nextTerms });
    });
    dictCard.append(addForm);

    if (state.customTerms.length > 0) {
      const chips = createEl("div", "ps-chips");
      for (const t of state.customTerms) {
        const g = createEl("span", "ps-chip-group");
        const catLabel = getCategoryLabel(state.locale, t.category) ?? t.category;
        g.append(createEl("span", "ps-chip-label", `${t.term} (${catLabel})`));
        g.append(
          makeButton("", {
            className: "ps-chip-x",
            icon: "x",
            title: msg.terms.deleteTitle,
            onClick: () =>
              this.callbacks.onUpdateSettings({
                customTerms: state.customTerms.filter((x) => x.term !== t.term),
              }),
          })
        );
        chips.append(g);
      }
      dictCard.append(chips);
    }
    body.append(dictCard);

    const exCard = createEl("div", "ps-section-card");
    exCard.append(
      createEl(
        "div",
        "ps-banner-label",
        `${msg.terms.exclusionsTitle} (${state.excludedValues.length})`
      )
    );
    const exForm = createEl("form", "ps-form");
    const exInput = createEl("input", "ps-input");
    exInput.type = "text";
    exInput.placeholder = msg.terms.exclusionsPlaceholder;
    exInput.value = this.drawerExDraft;
    exInput.addEventListener("input", () => {
      this.drawerExDraft = exInput.value;
    });
    const exBtn = createEl("button", "ps-btn ps-btn-secondary", msg.common.doNotMask);
    exBtn.type = "submit";
    exForm.append(exInput, exBtn);
    exForm.addEventListener("submit", (ev) => {
      ev.preventDefault();
      if (!ev.isTrusted) return;
      const val = exInput.value.trim();
      if (val.length < 2) {
        this.showNotice(msg.notices.termMinLength, "warn");
        return;
      }
      this.drawerExDraft = "";
      if (state.excludedValues.includes(val)) {
        exInput.value = "";
        return;
      }
      this.callbacks.onUpdateSettings({ excludedValues: [...state.excludedValues, val] });
    });
    exCard.append(exForm);

    if (state.excludedValues.length > 0) {
      const exChips = createEl("div", "ps-chips");
      for (const ex of state.excludedValues) {
        const g = createEl("span", "ps-chip-group");
        g.append(createEl("span", "ps-chip-label", ex));
        g.append(
          makeButton("", {
            className: "ps-chip-x",
            icon: "x",
            title: msg.terms.removeExclusionTitle,
            onClick: () =>
              this.callbacks.onUpdateSettings({
                excludedValues: state.excludedValues.filter((x) => x !== ex),
              }),
          })
        );
        exChips.append(g);
      }
      exCard.append(exChips);
    }
    body.append(exCard);

    const bottomRow = createEl("div", "ps-drawer-bottom");
    bottomRow.append(
      createEl("div", "ps-field-hint", msg.extension.floatingSettingsNote),
      makeButton(msg.extension.copyAiInstruction, {
        className: "ps-btn ps-btn-secondary",
        title: msg.extension.copyAiInstructionTitle,
        onClick: this.callbacks.onCopyAiInstruction,
      })
    );

    panel.append(body, bottomRow);
    this.drawerSlot.append(panel);
  }

  private attachDragHandle(handle: HTMLElement, ignoreControls = false): void {
    let startX = 0;
    let startY = 0;
    let startLeft = 0;
    let startTop = 0;
    let dragging = false;

    const onMove = (ev: PointerEvent): void => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!dragging && Math.hypot(dx, dy) < 5) return;
      dragging = true;
      const rect = (this.anchorBarEl ?? handle).getBoundingClientRect();
      const maxLeft = Math.max(8, window.innerWidth - rect.width - 8);
      const maxTop = Math.max(8, window.innerHeight - rect.height - 8);
      const left = Math.min(maxLeft, Math.max(8, startLeft + dx));
      const top = Math.min(maxTop, Math.max(8, startTop + dy));
      const alignRight = left + rect.width / 2 >= window.innerWidth / 2;
      this.panelPos = {
        left,
        top,
        alignRight,
        ...(alignRight
          ? { right: Math.max(8, window.innerWidth - (left + rect.width)) }
          : {}),
      };
      this.applyPanelPosition();
    };

    const cleanup = (): void => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      if (this.activeDragCleanup === cleanup) {
        this.activeDragCleanup = null;
      }
      dragging = false;
    };

    const onUp = (): void => {
      const wasDragging = dragging;
      cleanup();
      if (wasDragging) {
        this.suppressDragClickUntil = Date.now() + 180;
      }
    };

    handle.addEventListener("pointerdown", (ev) => {
      if (this.destroyed || !ev.isTrusted || ev.button !== 0) return;
      if (
        ignoreControls &&
        ev.target instanceof Element &&
        ev.target.closest("button, input, select, textarea, a, label")
      ) {
        return;
      }
      this.activeDragCleanup?.();
      const rect = (this.anchorBarEl ?? handle).getBoundingClientRect();
      startX = ev.clientX;
      startY = ev.clientY;
      startLeft = rect.left;
      startTop = rect.top;
      dragging = false;
      this.activeDragCleanup = cleanup;
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    });
  }

  private applyPanelPosition(): void {
    if (!this.panelPos) {
      this.host.style.left = "auto";
      this.host.style.top = "auto";
      this.host.style.right = "16px";
      this.host.style.bottom = "16px";
      this.rootWrap.style.flexDirection = "column";
      this.rootWrap.style.alignItems = "flex-end";
      this.barSlot.style.flexDirection = "column";
      this.barSlot.style.alignItems = "flex-end";
      return;
    }

    const anchorTarget =
      this.anchorBarEl && this.anchorBarEl.isConnected ? this.anchorBarEl : this.rootWrap;
    const rect = anchorTarget.getBoundingClientRect();
    const anchorW = rect.width > 0 ? rect.width : 120;
    const anchorH = rect.height > 0 ? rect.height : 34;

    const maxLeft = Math.max(8, window.innerWidth - anchorW - 8);
    const maxTop = Math.max(8, window.innerHeight - anchorH - 8);
    const anchorLeft = Math.min(maxLeft, Math.max(8, this.panelPos.left));
    const anchorTop = Math.min(maxTop, Math.max(8, this.panelPos.top));

    const openBelow = anchorTop + anchorH / 2 < window.innerHeight / 2;
    if (openBelow) {
      this.rootWrap.style.flexDirection = "column-reverse";
      this.barSlot.style.flexDirection = "column-reverse";
      this.host.style.top = `${anchorTop}px`;
      this.host.style.bottom = "auto";
    } else {
      this.rootWrap.style.flexDirection = "column";
      this.barSlot.style.flexDirection = "column";
      this.host.style.top = "auto";
      this.host.style.bottom = `${Math.max(8, window.innerHeight - (anchorTop + anchorH))}px`;
    }

    const alignRight =
      typeof this.panelPos.alignRight === "boolean"
        ? this.panelPos.alignRight
        : anchorLeft + anchorW / 2 >= window.innerWidth / 2;
    if (alignRight) {
      const rawRight =
        typeof this.panelPos.right === "number"
          ? this.panelPos.right
          : window.innerWidth - (anchorLeft + anchorW);
      const maxRight = Math.max(8, window.innerWidth - anchorW - 8);
      this.rootWrap.style.alignItems = "flex-end";
      this.barSlot.style.alignItems = "flex-end";
      this.host.style.left = "auto";
      this.host.style.right = `${Math.min(maxRight, Math.max(8, rawRight))}px`;
    } else {
      this.rootWrap.style.alignItems = "flex-start";
      this.barSlot.style.alignItems = "flex-start";
      this.host.style.left = `${anchorLeft}px`;
      this.host.style.right = "auto";
    }
  }
}
