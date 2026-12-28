import type { ExtensionRequest, ExtensionResponse } from '@gemini-mcp/shared';
import { getSettings } from './storage.js';

const REQUEST_TIMEOUT_MS = 70000;
const BRIDGE_POLL_TIMEOUT_MS = 30000;

async function proxyFetch<T>(
  path: string,
  options?: { method?: string; body?: unknown; timeoutMs?: number },
): Promise<ExtensionResponse<T>> {
  const settings = await getSettings();
  const baseUrl = settings.proxyUrl.replace(/\/+$/, '');
  const url = `${baseUrl}${path}`;

  const headers: Record<string, string> = {};
  if (settings.authToken.trim()) {
    headers.Authorization = `Bearer ${settings.authToken.trim()}`;
  }
  if (options?.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  try {
    const res = await fetch(url, {
      method: options?.method ?? 'GET',
      headers,
      body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout(options?.timeoutMs ?? REQUEST_TIMEOUT_MS),
    });

    const text = await res.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }

    if (!res.ok) {
      if (res.status === 401) {
        return {
          ok: false,
          error: '鉴权失败，请检查高级设置中的访问令牌',
          status: res.status,
        };
      }
      const errMsg =
        parsed && typeof parsed === 'object' && 'error' in parsed && typeof parsed.error === 'string'
          ? parsed.error
          : `请求失败 HTTP ${res.status}`;
      return { ok: false, error: errMsg, status: res.status };
    }

    return { ok: true, data: parsed as T };
  } catch (err) {
    console.debug('[GemBridge] Proxy request failed', baseUrl, path, err);
    return {
      ok: false,
      error: '无法连接本地服务，请确认服务已启动',
    };
  }
}

async function handleRequest(request: ExtensionRequest): Promise<ExtensionResponse> {
  switch (request.type) {
    case 'PROXY_HEALTH':
      return proxyFetch('/health', { timeoutMs: 4000 });
    case 'PROXY_STATUS':
      return proxyFetch('/api/status', { timeoutMs: 8000 });
    case 'PROXY_CALL_TOOL':
      return proxyFetch('/api/tools/call', {
        method: 'POST',
        body: request.payload,
      });
    case 'PROXY_RELOAD':
      return proxyFetch('/api/reload', { method: 'POST' });
    case 'PROXY_RECONNECT':
      return proxyFetch(`/api/servers/${encodeURIComponent(request.server)}/reconnect`, {
        method: 'POST',
      });
    case 'BRIDGE_POLL':
      return proxyFetch('/api/bridge/poll', {
        method: 'POST',
        body: {
          tabId: request.tabId,
          url: request.url,
          title: request.title,
          streaming: request.streaming,
          hasDraft: request.hasDraft,
          ...(request.currentModel !== undefined ? { currentModel: request.currentModel } : {}),
          ...(request.availableModels !== undefined ? { availableModels: request.availableModels } : {}),
          ...(request.currentThinkingLevel !== undefined
            ? { currentThinkingLevel: request.currentThinkingLevel }
            : {}),
          ...(request.availableThinkingLevels !== undefined
            ? { availableThinkingLevels: request.availableThinkingLevels }
            : {}),
          timeoutMs: request.timeoutMs ?? 20000,
        },
        timeoutMs: BRIDGE_POLL_TIMEOUT_MS,
      });
    case 'BRIDGE_PROGRESS':
      return proxyFetch(`/api/bridge/jobs/${encodeURIComponent(request.jobId)}/progress`, {
        method: 'POST',
        body: { phase: request.phase },
        timeoutMs: 5000,
      });
    case 'BRIDGE_COMPLETE':
      return proxyFetch(`/api/bridge/jobs/${encodeURIComponent(request.jobId)}/complete`, {
        method: 'POST',
        body: request.result,
        timeoutMs: 10000,
      });
    default:
      return {
        ok: false,
        error: `Unknown request type: ${String((request as { type?: unknown }).type)}`,
      };
  }
}

chrome.runtime.onMessage.addListener((message: ExtensionRequest, _sender, sendResponse) => {
  if (!message || typeof message !== 'object' || typeof message.type !== 'string') {
    return false;
  }
  void handleRequest(message)
    .then(sendResponse)
    .catch((err) => {
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    });
  return true;
});
