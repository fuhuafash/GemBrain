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
  const raw = await chrome.storage.local.get(STORAGE_KEY);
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
  await chrome.storage.local.set({ [STORAGE_KEY]: next });
  return next;
}

export function onSettingsChanged(cb: (settings: ExtensionSettings) => void): () => void {
  const listener = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ) => {
    if (areaName !== 'local' || !changes[STORAGE_KEY]) return;
    void getSettings().then(cb);
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
