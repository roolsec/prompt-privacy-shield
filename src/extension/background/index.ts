import { createBackgroundController } from "./router.js";
import {
  SETTINGS_STORAGE_KEY,
  normalizeSettings,
} from "./settings.js";
import type { StorageAreaLike } from "./vault.js";

function createMemoryStorageArea(): StorageAreaLike {
  const store = new Map<string, unknown>();
  return {
    async get(key: string): Promise<Record<string, unknown>> {
      return store.has(key) ? { [key]: store.get(key) } : {};
    },
    async set(items: Record<string, unknown>): Promise<void> {
      for (const [k, v] of Object.entries(items)) {
        store.set(k, v);
      }
    },
    async remove(key: string): Promise<void> {
      store.delete(key);
    },
  };
}

const localStorageArea: StorageAreaLike = chrome.storage.local;
const sessionStorageArea: StorageAreaLike =
  chrome.storage.session ?? createMemoryStorageArea();

function syncActionIcon(enabled: boolean): void {
  if (typeof chrome.action?.setIcon !== "function") return;
  const suffix = enabled ? "" : "-off";
  void chrome.action
    .setIcon({
      path: {
        "16": `icons/icon-16${suffix}.png`,
        "48": `icons/icon-48${suffix}.png`,
        "128": `icons/icon-128${suffix}.png`,
      },
    })
    .catch(() => {
      // Ignore transient action icon errors during worker teardown.
    });
  if (typeof chrome.action.setTitle === "function") {
    void chrome.action
      .setTitle({
        title: enabled ? "Prompt Privacy Shield" : "Prompt Privacy Shield (OFF)",
      })
      .catch(() => {
        // Ignore transient action title errors during worker teardown.
      });
  }
}

void localStorageArea
  .get(SETTINGS_STORAGE_KEY)
  .then((stored) => {
    const settings = normalizeSettings(stored[SETTINGS_STORAGE_KEY]);
    syncActionIcon(settings.enabled);
  })
  .catch(() => {
    // Ignore transient storage read failures at worker startup.
  });

const controller = createBackgroundController({
  extensionId: chrome.runtime.id,
  localStorage: localStorageArea,
  sessionStorage: sessionStorageArea,
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "local" && changes[SETTINGS_STORAGE_KEY]) {
    const settings = normalizeSettings(changes[SETTINGS_STORAGE_KEY].newValue);
    syncActionIcon(settings.enabled);
  }
});

chrome.runtime.onInstalled.addListener(() => {
  void controller
    .initializeDefaultSettings(chrome.i18n.getUILanguage())
    .then(() => localStorageArea.get(SETTINGS_STORAGE_KEY))
    .then((stored) => {
      syncActionIcon(normalizeSettings(stored[SETTINGS_STORAGE_KEY]).enabled);
    })
    .catch(() => {
      // Ignore transient storage failures during extension installation.
    });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  void controller.handleMessage(message, sender).then(sendResponse);
  return true;
});
