export type AutomationMode = 'auto' | 'confirm' | 'manual';

export interface ExtensionSettings {
  proxyUrl: string;
  authToken: string;
  automationMode: AutomationMode;
  collapseCodeBlocks: boolean;
  maxOutputChars: number;
  panelOpen: boolean;
  disabledTools: string[];
}

export const DEFAULT_SETTINGS: ExtensionSettings = {
  proxyUrl: 'http://127.0.0.1:3006',
  authToken: '',
  automationMode: 'auto',
  collapseCodeBlocks: true,
  maxOutputChars: 16000,
  panelOpen: false,
  disabledTools: [],
};

const STORAGE_KEY = 'gemini_mcp_settings';

export function isExtensionContextValid(): boolean {
  try {
    return typeof chrome !== 'undefined' && Boolean(chrome.runtime?.id);
  } catch {
    return false;
  }
}

export function isContextInvalidatedError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err ?? '');
  return /extension context invalidated|context invalidated/i.test(message);
}

export function normalizeProxyUrl(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, '');
  return trimmed || DEFAULT_SETTINGS.proxyUrl;
}

function migrateAutomationMode(stored: Record<string, unknown>): AutomationMode {
  const mode = stored.automationMode;
  if (mode === 'auto' || mode === 'confirm' || mode === 'manual') {
    return mode;
  }
  if (stored.autoExecute === true) {
    return 'auto';
  }
  if (stored.autoExecute === false) {
    return 'manual';
  }
  return DEFAULT_SETTINGS.automationMode;
}

export async function getSettings(): Promise<ExtensionSettings> {
  if (!isExtensionContextValid()) {
    return { ...DEFAULT_SETTINGS };
  }
  let raw: Record<string, unknown>;
  try {
    raw = await chrome.storage.local.get(STORAGE_KEY);
  } catch (err) {
    if (isContextInvalidatedError(err)) {
      return { ...DEFAULT_SETTINGS };
    }
    throw err;
  }
  const stored = (raw[STORAGE_KEY] ?? {}) as Record<string, unknown>;
  return {
    proxyUrl: normalizeProxyUrl(
      typeof stored.proxyUrl === 'string' ? stored.proxyUrl : DEFAULT_SETTINGS.proxyUrl,
    ),
    authToken: typeof stored.authToken === 'string' ? stored.authToken : DEFAULT_SETTINGS.authToken,
    automationMode: migrateAutomationMode(stored),
    collapseCodeBlocks:
      typeof stored.collapseCodeBlocks === 'boolean'
        ? stored.collapseCodeBlocks
        : DEFAULT_SETTINGS.collapseCodeBlocks,
    maxOutputChars:
      typeof stored.maxOutputChars === 'number' && stored.maxOutputChars >= 1000
        ? Math.floor(stored.maxOutputChars)
        : DEFAULT_SETTINGS.maxOutputChars,
    panelOpen:
      typeof stored.panelOpen === 'boolean'
        ? stored.panelOpen
        : Boolean(stored.sidebarOpen),
    disabledTools: Array.isArray(stored.disabledTools)
      ? stored.disabledTools.filter((item): item is string => typeof item === 'string')
      : [],
  };
}

export async function saveSettings(
  partial: Partial<ExtensionSettings>,
): Promise<ExtensionSettings> {
  const current = await getSettings();
  const next: ExtensionSettings = {
    ...current,
    ...partial,
    proxyUrl:
      partial.proxyUrl !== undefined
        ? normalizeProxyUrl(partial.proxyUrl)
        : current.proxyUrl,
  };
  if (!isExtensionContextValid()) {
    return next;
  }
  try {
    await chrome.storage.local.set({ [STORAGE_KEY]: next });
  } catch (err) {
    if (isContextInvalidatedError(err)) {
      return next;
    }
    throw err;
  }
  return next;
}

export function onSettingsChanged(cb: (settings: ExtensionSettings) => void): () => void {
  if (!isExtensionContextValid()) {
    return () => {};
  }
  const listener = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ) => {
    if (!isExtensionContextValid()) return;
    if (areaName !== 'local' || !changes[STORAGE_KEY]) return;
    void getSettings()
      .then((next) => {
        if (isExtensionContextValid()) {
          cb(next);
        }
      })
      .catch((err) => {
        if (!isContextInvalidatedError(err)) {
          console.debug('[GemBridge] Failed to read updated settings', err);
        }
      });
  };
  chrome.storage.onChanged.addListener(listener);
  return () => {
    if (!isExtensionContextValid()) return;
    try {
      chrome.storage.onChanged.removeListener(listener);
    } catch {
      // Context already invalidated.
    }
  };
}

function parseRgbLuminance(color: string): number | null {
  const match = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/i.exec(color);
  if (!match) return null;
  const alpha = match[4] !== undefined ? Number(match[4]) : 1;
  if (alpha < 0.1) return null;
  const r = Number(match[1]);
  const g = Number(match[2]);
  const b = Number(match[3]);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function detectPageDarkTheme(): boolean {
  const body = document.body;
  const docEl = document.documentElement;
  if (body?.classList.contains('dark-theme') || docEl?.classList.contains('dark-theme')) {
    return true;
  }
  if (body?.classList.contains('light-theme') || docEl?.classList.contains('light-theme')) {
    return false;
  }

  for (const el of [body, docEl]) {
    if (!el) continue;
    const lum = parseRgbLuminance(window.getComputedStyle(el).backgroundColor);
    if (lum !== null) return lum < 140;
  }

  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
}

export function syncHostTheme(host: HTMLElement): () => void {
  const apply = () => {
    host.dataset.theme = detectPageDarkTheme() ? 'dark' : 'light';
  };
  apply();

  const media = window.matchMedia?.('(prefers-color-scheme: dark)');
  const onMedia = () => apply();
  media?.addEventListener?.('change', onMedia);

  const observer = new MutationObserver(apply);
  if (document.documentElement) {
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'style', 'data-theme'],
    });
  }
  if (document.body) {
    observer.observe(document.body, {
      attributes: true,
      attributeFilter: ['class', 'style', 'data-theme'],
    });
  }

  return () => {
    media?.removeEventListener?.('change', onMedia);
    observer.disconnect();
  };
}
