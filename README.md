<img src="src/extension/icons/icon-128.png" alt="Prompt Privacy Shield logo" width="64" align="right">

# Prompt Privacy Shield

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)
[![Firefox Add-ons](https://img.shields.io/amo/v/prompt-privacy-shield?label=Firefox%20Add-ons&logo=firefox-browser)](https://addons.mozilla.org/addon/prompt-privacy-shield/)
[![Browsers: Firefox 140+ & Chrome](https://img.shields.io/badge/Browsers-Firefox%20140%2B%20%7C%20Chrome-informational.svg)](#installation)
[![Runtime Dependencies: Zero](https://img.shields.io/badge/Runtime%20Dependencies-0-success.svg)](#development)

**Prompt Privacy Shield** is a local-only browser extension for Firefox (140+, including Firefox-based browsers such as LibreWolf and Zen) and Chromium-based browsers (Chrome, Edge, Brave) that detects and masks credentials, secrets, and personal data in prompts before they are sent to AI web services. Original values are stored locally in an isolated vault so you can inspect or restore them without exposing them to AI providers.

<a href="https://addons.mozilla.org/addon/prompt-privacy-shield/"><img src="assets/get-the-addon.png" alt="Get the Add-on for Firefox" width="172" height="60"></a>

## Demo

https://github.com/user-attachments/assets/d76f6371-d5b9-4279-a739-48f46daeaef5

---

## Features

- **Secrets Stay Local:** Detects and masks sensitive data inside your browser before prompts are sent, with no external servers, network requests, or telemetry.
- **Context-Preserving Tokens:** Replaces secrets with typed placeholders (`MASK-IPV4-...`, `MASK-NAME-...`, `MASK-KEY-...`) and reuses the same token for identical values within a scope, so AI models can still follow relationships in logs, code, and configs without seeing real values.
- **Flexible Scope (`Dialog` / `Site` / `Global`):** Isolate tokens per chat dialog by default for privacy, or share them across chats on the same site or across multiple AI services when working on a shared task.
- **Local Reply Restoration:** Automatically restores original values in AI replies locally, or lets you inspect and restore them in the extension Popup.
- **16 Categories + Custom Dictionary:** Detects secrets, personal/financial data, and network identifiers, with support for custom dictionary terms and exclusions.
- **Send Protection Modes:** Automatically masks detected sensitive data on send, or asks for confirmation / blocks sending whenever unmasked secrets are found.
- **Persistent or Session-Only Storage:** Save token mappings across browser restarts, or keep them for the current session only (cleared automatically when the browser closes).
- **13 Built-in AI Platforms + Custom Sites:** Works on major AI chats and lets you add any custom website or local AI interface.
- **12 UI Languages:** Full localization across 12 languages.

---

## Detection Categories

Prompt Privacy Shield detects **16 categories** (each toggleable in Settings):

- **Credentials & Secrets:** `KEY` (API keys / tokens), `PRIVKEY` (PEM/PGP private key blocks), `PASS` (passwords / secrets)
- **Personal & Financial:** `NAME`, `EMAIL`, `PHONE`, `ADDRESS`, `CARD` (payment cards), `WALLET` (crypto wallets)
- **Network & Infrastructure:** `IPV4`, `IPV6`, `MAC`, `ASN`, `URL`, `DOMAIN`
- **Custom:** `OTHER`

---

## Supported AI Services

Works on **13 AI platforms**: ChatGPT, Claude, Gemini, Google AI Studio, NotebookLM, Perplexity, Duck.ai, DeepSeek, Grok, Mistral, Qwen, Microsoft Copilot, and Poe.

You can also add any custom website or local AI interface (`localhost`) in **Settings -> Sites**.

---

## Supported Languages

English (`en`), Chinese Simplified / 简体中文 (`zh`), French / Français (`fr`), German / Deutsch (`de`), Italian / Italiano (`it`), Japanese / 日本語 (`ja`), Korean / 한국어 (`ko`), Polish / Polski (`pl`), Portuguese / Português (`pt`), Russian / Русский (`ru`), Spanish / Español (`es`), and Ukrainian / Українська (`uk`).

---

## Installation

### Firefox Add-ons (Recommended)

Install directly from [Firefox Add-ons (AMO)](https://addons.mozilla.org/addon/prompt-privacy-shield/) for permanent installation and automatic updates on Firefox (140+) and Firefox-based browsers:

<a href="https://addons.mozilla.org/addon/prompt-privacy-shield/"><img src="assets/get-the-addon.png" alt="Get the Add-on for Firefox" width="172" height="60"></a>

### From GitHub Releases

Download the archive for your browser from [GitHub Releases](https://github.com/roolsec/prompt-privacy-shield/releases):

- **Chrome / Edge / Brave** (`prompt-privacy-shield-<version>-chrome.zip`):
  1. Extract the `.zip` archive into a folder.
  2. Open `chrome://extensions` (or `edge://extensions`).
  3. Enable **Developer mode** (top-right toggle).
  4. Click **Load unpacked** and select the extracted folder.
- **Firefox 140+ / Firefox-based (manual temporary install)** (`prompt-privacy-shield-<version>-firefox.zip`):
  1. Open `about:debugging#/runtime/this-firefox`.
  2. Click **Load Temporary Add-on...**.
  3. Select the downloaded `.zip` archive directly (or `manifest.json` if extracted).
     _(Temporary add-ons reset when the browser restarts; for permanent installation, use [Firefox Add-ons](https://addons.mozilla.org/addon/prompt-privacy-shield/).)_

### Build from Source

Requires **Node.js >= 20**.

```bash
npm ci
npm run build
```

This generates unpacked builds in `dist/firefox` and `dist/chrome`:

- **Firefox / Firefox-based:** Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on...**, and select `dist/firefox/manifest.json`.
- **Chrome / Edge / Brave:** Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select `dist/chrome`.

---

## Usage & Shortcuts

### Protection Modes

Configure how Prompt Privacy Shield handles detected sensitive data on prompt submission:

- **Auto-mask (`auto`, default):** Automatically replaces detected values with `MASK-*` tokens before sending.
- **Confirm (`confirm`):** Prompts for confirmation before sending unmasked data.
- **Block (`block`):** Cancels sending when unmasked sensitive data is detected.
- **Allow (`allow`):** Disables send interception while keeping manual masking available.

### Scope Modes

- **Per chat / dialog (`dialog`, default):** Isolates token mappings to the current site origin and chat path.
- **Per site (`site`):** Shares token mappings across all chats on the same origin.
- **Global (`global`, opt-in):** Shares mappings across all permitted AI sites.

### Floating Bar & Keyboard Shortcuts

- **Floating bar:** A draggable on-page panel that shows the current protection status, the number of hidden tokens in the active prompt editor, and quick controls including a temporary pause button (pause duration is configurable in **Settings**).
- **`Alt+Shift+M`:** Mask detected sensitive data in the active draft, or unmask `MASK-*` tokens when no unmasked matches remain.
- **`Alt+Shift+U`:** Toggle showing or hiding original values in chat replies (when in-chat reply reveal is enabled in Settings).
- **Selection bar:** Select text in the prompt editor to show/hide tokens, skip once, add to exclusions, or add custom terms to the dictionary.
- **Extension Popup:** Manage vault entries, restore pasted AI replies locally, edit custom dictionary terms and exclusions, switch vault storage (`local` / `session`), configure `MASK-*` token length (`6`–`20`, default `12`), and manage per-site permissions.

---

## Scope & Limitations

- **Use on trusted sites only:** Text typed into a prompt editor before masking (and restored replies shown in the chat) is present in the page DOM, so scripts on a malicious or compromised website could read it.
- **Attachments:** Does not inspect uploaded files, images, screenshots, or binary attachments — only text entered in prompt editors.
- **Unstructured text:** Cannot guarantee 100% detection of arbitrary free-form secrets without a recognizable format (such as plain words used as passwords or internal project codenames) unless added to the custom dictionary.
- **Device & browser security:** Does not protect against malware, compromised OS accounts, browser vulnerabilities, or malicious extensions.

---

## Development

```bash
npm ci
npm run verify
```

Available scripts:

- `npm run typecheck` — runs strict TypeScript checks across `core`, `background`, `extension`, and `tests`.
- `npm test` — runs the test suite using Node's built-in test runner (`node --test`).
- `npm run build` — builds minified packages into `dist/chrome` and `dist/firefox` (or `npm run build:chrome` / `npm run build:firefox`).

---

## Security & Privacy

- [Privacy Policy](PRIVACY.md) — data handling, local storage, and permission usage.
- [Security Policy](SECURITY.md) — supported versions and vulnerability reporting.

---

## License

Licensed under the [Apache License, Version 2.0](LICENSE). Copyright 2026 [roolsec](https://github.com/roolsec).
