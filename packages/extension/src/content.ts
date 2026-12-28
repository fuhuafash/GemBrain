import {
  buildSystemPrompt,
  type AggregatedTool,
  type ExtensionRequest,
  type ExtensionResponse,
  type ParsedToolCall,
  type ReconnectResponse,
  type ReloadResponse,
  type StatusResponse,
  type ToolCallResult,
} from '@gemini-mcp/shared';
import { BridgeWorker } from './bridge-worker.js';
import { GeminiWebAdapter } from './gemini-adapter.js';
import { McpScanner } from './mcp-scanner.js';
import { Sidebar } from './sidebar.js';
import {
  getSettings,
  isContextInvalidatedError,
  isExtensionContextValid,
  onSettingsChanged,
  saveSettings,
  type ExtensionSettings,
} from './storage.js';

const POLL_INTERVAL_MS = 12000;
const CONTEXT_INVALIDATED_MESSAGE = '扩展已重载，请刷新当前页面以重新连接';

async function sendProxyRequest<T>(
  req: ExtensionRequest,
  onInvalidated?: () => void,
): Promise<ExtensionResponse<T>> {
  if (!isExtensionContextValid()) {
    onInvalidated?.();
    return {
      ok: false,
      error: CONTEXT_INVALIDATED_MESSAGE,
    };
  }
  try {
    return (await chrome.runtime.sendMessage(req)) as ExtensionResponse<T>;
  } catch (err) {
    if (isContextInvalidatedError(err) || !isExtensionContextValid()) {
      onInvalidated?.();
      return {
        ok: false,
        error: CONTEXT_INVALIDATED_MESSAGE,
      };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function getOrCreateTabId(): string {
  const key = '__gemini_mcp_tab_id__';
  try {
    const existing = window.sessionStorage.getItem(key);
    if (existing) return existing;
    const generated = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    window.sessionStorage.setItem(key, generated);
    return generated;
  } catch {
    return `tab_${Math.random().toString(36).slice(2, 8)}`;
  }
}

async function init(): Promise<void> {
  if (!isExtensionContextValid() || document.getElementById('gemini-mcp-root')) return;

  const adapter = new GeminiWebAdapter();
  const tabId = getOrCreateTabId();
  let settings: ExtensionSettings = await getSettings();
  let latestStatus: StatusResponse | null = null;
  let contextInvalidated = false;

  const lifecycleAbort = new AbortController();
  let statusPollTimer: number | null = null;
  let stopSettingsListener: (() => void) | null = null;
  let scanner: McpScanner | null = null;
  let bridgeWorker: BridgeWorker | null = null;

  const getEnabledTools = (): AggregatedTool[] => {
    if (!latestStatus) return [];
    const disabled = new Set(settings.disabledTools);
    return latestStatus.tools.filter((t) => !disabled.has(t.id));
  };

  const insertResultText = (text: string, submitAfter: boolean): boolean => {
    const inserted = adapter.insertText(text, 'append');
    if (!inserted) {
      sidebar.showToast('未找到输入框，请手动复制', 4000);
      return false;
    }
    if (submitAfter) {
      window.setTimeout(() => {
        const sent = adapter.submit();
        if (!sent) {
          sidebar.showToast('结果已填入，请手动发送', 4000);
        }
      }, 160);
    } else {
      sidebar.showToast('结果已填入输入框');
    }
    return true;
  };

  const markContextInvalidated = (): void => {
    if (contextInvalidated) return;
    contextInvalidated = true;
    lifecycleAbort.abort();
    if (statusPollTimer !== null) {
      window.clearInterval(statusPollTimer);
      statusPollTimer = null;
    }
    stopSettingsListener?.();
    stopSettingsListener = null;
    bridgeWorker?.dispose();
    scanner?.dispose();
    sidebar.setBridgeActivity(null);
    sidebar.updateStatus(null, CONTEXT_INVALIDATED_MESSAGE);
  };

  const requestProxy = <T>(req: ExtensionRequest): Promise<ExtensionResponse<T>> =>
    sendProxyRequest<T>(req, markContextInvalidated);

  const executeToolCall = async (call: ParsedToolCall): Promise<ToolCallResult> => {
    const res = await requestProxy<ToolCallResult>({
      type: 'PROXY_CALL_TOOL',
      payload: {
        callId: call.id,
        server: call.serverName,
        tool: call.toolName,
        arguments: call.arguments,
      },
    });
    if (!res.ok) {
      return {
        ok: false,
        callId: call.id,
        server: call.serverName ?? '',
        tool: call.toolName,
        toolId: call.serverName ? `${call.serverName}__${call.toolName}` : call.toolName,
        isError: true,
        content: '',
        durationMs: 0,
        error: res.error,
      };
    }
    return res.data;
  };

  const refreshStatus = async (): Promise<void> => {
    if (contextInvalidated || !isExtensionContextValid()) {
      markContextInvalidated();
      return;
    }
    const res = await requestProxy<StatusResponse>({ type: 'PROXY_STATUS' });
    if (contextInvalidated) return;
    if (res.ok) {
      latestStatus = res.data;
      sidebar.updateStatus(res.data, null);
    } else {
      latestStatus = null;
      sidebar.updateStatus(null, res.error);
    }
  };

  const reloadProxy = async (): Promise<void> => {
    sidebar.showToast('正在重载配置…', 0);
    const res = await requestProxy<ReloadResponse>({ type: 'PROXY_RELOAD' });
    if (contextInvalidated) return;
    if (res.ok) {
      latestStatus = res.data.status;
      sidebar.updateStatus(res.data.status, null);
      sidebar.showToast(`已重载，${res.data.status.tools.length} 个工具可用`);
    } else {
      sidebar.showToast(`重载失败: ${res.error}`, 4500);
    }
  };

  const reconnectServer = async (serverName: string): Promise<void> => {
    sidebar.showToast(`正在重连 ${serverName}…`, 0);
    const res = await requestProxy<ReconnectResponse>({
      type: 'PROXY_RECONNECT',
      server: serverName,
    });
    if (contextInvalidated) return;
    if (res.ok) {
      latestStatus = res.data.status;
      sidebar.updateStatus(res.data.status, null);
      sidebar.showToast(`${serverName}: ${res.data.server?.state ?? 'done'}`);
    } else {
      sidebar.showToast(`重连失败: ${res.error}`, 4500);
    }
  };

  const applySettingsDiff = (
    prevCollapse: boolean,
    prevMode: ExtensionSettings['automationMode'],
  ): void => {
    sidebar.updateSettings(settings);
    if (prevCollapse !== settings.collapseCodeBlocks) {
      scanner?.applyCollapsePreference();
    }
    if (prevMode !== settings.automationMode) {
      scanner?.refreshCardsMode();
    }
  };

  const sidebar = new Sidebar(settings, {
    onRefresh: refreshStatus,
    onReloadProxy: reloadProxy,
    onReconnectServer: reconnectServer,
    onInjectPrompt: () => {
      const tools = getEnabledTools();
      if (tools.length === 0) {
        sidebar.showToast('暂无已启用的工具', 4000);
        return;
      }
      const prompt = buildSystemPrompt(tools);
      const ok = adapter.insertText(prompt, 'append');
      sidebar.showToast(ok ? `已注入 ${tools.length} 个工具` : '未找到输入框');
    },
    onCopyPrompt: () => {
      const tools = getEnabledTools();
      const prompt = buildSystemPrompt(tools);
      void navigator.clipboard
        .writeText(prompt)
        .then(() => {
          sidebar.showToast(`已复制 ${tools.length} 个工具的提示词`);
        })
        .catch(() => {
          sidebar.showToast('复制失败', 3500);
        });
    },
    onUpdateSettings: async (partial) => {
      if (contextInvalidated || !isExtensionContextValid()) {
        markContextInvalidated();
        sidebar.showToast(CONTEXT_INVALIDATED_MESSAGE, 4500);
        return;
      }
      const prevCollapse = settings.collapseCodeBlocks;
      const prevMode = settings.automationMode;
      try {
        settings = await saveSettings(partial);
      } catch (err) {
        if (isContextInvalidatedError(err) || !isExtensionContextValid()) {
          markContextInvalidated();
          sidebar.showToast(CONTEXT_INVALIDATED_MESSAGE, 4500);
          return;
        }
        sidebar.showToast(
          `保存设置失败: ${err instanceof Error ? err.message : String(err)}`,
          4000,
        );
        return;
      }
      if (contextInvalidated || !isExtensionContextValid()) {
        markContextInvalidated();
        sidebar.showToast(CONTEXT_INVALIDATED_MESSAGE, 4500);
        return;
      }
      applySettingsDiff(prevCollapse, prevMode);
    },
  });

  stopSettingsListener = onSettingsChanged((next) => {
    const prevCollapse = settings.collapseCodeBlocks;
    const prevMode = settings.automationMode;
    settings = next;
    applySettingsDiff(prevCollapse, prevMode);
  });

  scanner = new McpScanner({
    adapter,
    getSettings: () => settings,
    isBridgeJobActive: () => bridgeWorker?.isActive() ?? false,
    executeToolCall,
    insertResultText,
    showToast: (msg, ms) => sidebar.showToast(msg, ms),
  });

  bridgeWorker = new BridgeWorker({
    tabId,
    adapter,
    requestProxy,
    onProtectResponse: (el) => scanner?.protectResponse(el),
    onActivity: (phase) => sidebar.setBridgeActivity(phase),
    onToast: (msg, ms) => sidebar.showToast(msg, ms),
    onStatusRefresh: () => void refreshStatus(),
    isContextValid: isExtensionContextValid,
    onContextInvalidated: markContextInvalidated,
  });

  scanner.start();
  void refreshStatus();
  bridgeWorker.start();

  statusPollTimer = window.setInterval(() => {
    if (contextInvalidated || !isExtensionContextValid()) {
      markContextInvalidated();
      return;
    }
    if (document.visibilityState === 'visible') {
      void refreshStatus();
    }
  }, POLL_INTERVAL_MS);

  document.addEventListener(
    'visibilitychange',
    () => {
      if (contextInvalidated || !isExtensionContextValid()) {
        markContextInvalidated();
        return;
      }
      if (document.visibilityState === 'visible') {
        void refreshStatus();
      }
    },
    { signal: lifecycleAbort.signal },
  );
}

void init().catch((err) => {
  if (!isContextInvalidatedError(err)) {
    console.error('[GemBridge] Failed to initialize content script:', err);
  }
});
