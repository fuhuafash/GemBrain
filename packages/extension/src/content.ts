import {
  buildSystemPrompt,
  formatBatchToolResults,
  parseToolCallBlock,
  syncModelOptionSelection,
  syncThinkingOptionSelection,
  type AggregatedTool,
  type BridgeJob,
  type BridgeJobResult,
  type BridgeModelOption,
  type BridgeThinkingOption,
  type ExtensionRequest,
  type ExtensionResponse,
  type ParsedToolCall,
  type ReconnectResponse,
  type ReloadResponse,
  type StatusResponse,
  type ToolCallResult,
} from '@gemini-mcp/shared';
import { GeminiWebAdapter, MODEL_MENU_BUTTON_SELECTOR } from './gemini-adapter.js';
import { Sidebar } from './sidebar.js';
import {
  getSettings,
  isContextInvalidatedError,
  isExtensionContextValid,
  onSettingsChanged,
  saveSettings,
  type ExtensionSettings,
} from './storage.js';
import { ToolCard } from './tool-card.js';

const POLL_INTERVAL_MS = 12000;
const SCAN_DEBOUNCE_MS = 350;
const STABILITY_MS = 600;
const BRIDGE_STABILITY_MS = 1200;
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
  let cachedModels: BridgeModelOption[] | undefined;
  let cachedThinkingLevel: string | undefined;
  let cachedThinkingLevels: BridgeThinkingOption[] | undefined;
  let lastObservedModel: string | undefined;
  let contextInvalidated = false;

  const syncObservedModel = (model?: string): void => {
    const normalized = model?.trim();
    if (!normalized) return;
    if (lastObservedModel && normalized !== lastObservedModel) {
      cachedThinkingLevel = undefined;
      cachedThinkingLevels = undefined;
    }
    lastObservedModel = normalized;
    if (cachedModels && cachedModels.length > 0) {
      cachedModels = syncModelOptionSelection(cachedModels, normalized);
    }
  };

  const syncCachedThinkingSelection = (level?: string): void => {
    const normalized = level?.trim();
    cachedThinkingLevel = normalized || undefined;
    if (cachedThinkingLevel && cachedThinkingLevels && cachedThinkingLevels.length > 0) {
      cachedThinkingLevels = syncThinkingOptionSelection(
        cachedThinkingLevels,
        cachedThinkingLevel,
      );
    }
  };

  const observeCurrentModelAndThinking = (): string | undefined => {
    const observed = adapter.getCurrentModelAndThinking(cachedModels, cachedThinkingLevels);
    syncObservedModel(observed.model);
    if (observed.thinkingLevel) {
      syncCachedThinkingSelection(observed.thinkingLevel);
    }
    return observed.model;
  };

  let statusPollTimer: number | null = null;
  let scanTimer: number | null = null;
  let stabilityTimer: number | null = null;
  let observer: MutationObserver | null = null;
  let stopSettingsListener: (() => void) | null = null;
  let onVisibilityChange: (() => void) | null = null;

  document.addEventListener(
    'click',
    (ev) => {
      if (!ev.isTrusted || bridgeJobActive) return;
      const target = ev.target;
      if (!(target instanceof Element)) return;
      if (!target.closest(MODEL_MENU_BUTTON_SELECTOR)) return;
      window.setTimeout(() => {
        if (bridgeJobActive) return;
        const opts = adapter.readVisibleModelOptions();
        if (opts.length > 0) {
          cachedModels = opts;
        }
        observeCurrentModelAndThinking();
        const level = adapter.readVisibleThinkingLevel();
        if (level) {
          syncCachedThinkingSelection(level);
        }
      }, 350);
    },
    true,
  );

  const historicalResponses = new WeakSet<HTMLElement>();
  const autoExecutedResponses = new WeakSet<HTMLElement>();
  const mountedCards = new WeakMap<HTMLElement, Map<string, ToolCard>>();
  const responseCards = new WeakMap<HTMLElement, ToolCard[]>();
  const allCards = new Set<ToolCard>();
  const collapsedBlocks = new Map<HTMLElement, { hidden: boolean; prevDisplay: string }>();
  const responseTextTracker = new WeakMap<HTMLElement, { text: string; stableSince: number }>();

  const setBlockHidden = (el: HTMLElement, hide: boolean): void => {
    const existing = collapsedBlocks.get(el);
    if (hide) {
      if (!existing) {
        collapsedBlocks.set(el, { hidden: true, prevDisplay: el.style.display });
      } else {
        existing.hidden = true;
      }
      el.style.display = 'none';
    } else if (existing) {
      el.style.display = existing.prevDisplay;
      existing.hidden = false;
    }
  };

  const applyCollapsePreference = (): void => {
    for (const [el] of collapsedBlocks.entries()) {
      setBlockHidden(el, settings.collapseCodeBlocks);
    }
  };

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
    if (statusPollTimer !== null) {
      window.clearInterval(statusPollTimer);
      statusPollTimer = null;
    }
    if (scanTimer !== null) {
      window.clearTimeout(scanTimer);
      scanTimer = null;
    }
    if (stabilityTimer !== null) {
      window.clearTimeout(stabilityTimer);
      stabilityTimer = null;
    }
    observer?.disconnect();
    observer = null;
    stopSettingsListener?.();
    stopSettingsListener = null;
    if (onVisibilityChange) {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      onVisibilityChange = null;
    }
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
        sidebar.showToast(`保存设置失败: ${err instanceof Error ? err.message : String(err)}`, 4000);
        return;
      }
      if (contextInvalidated || !isExtensionContextValid()) {
        markContextInvalidated();
        sidebar.showToast(CONTEXT_INVALIDATED_MESSAGE, 4500);
        return;
      }
      sidebar.updateSettings(settings);
      if (prevCollapse !== settings.collapseCodeBlocks) {
        applyCollapsePreference();
      }
      if (prevMode !== settings.automationMode) {
        for (const card of allCards) {
          card.refreshMode();
        }
      }
    },
  });

  stopSettingsListener = onSettingsChanged((next) => {
    const prevCollapse = settings.collapseCodeBlocks;
    const prevMode = settings.automationMode;
    settings = next;
    sidebar.updateSettings(next);
    if (prevCollapse !== next.collapseCodeBlocks) {
      applyCollapsePreference();
    }
    if (prevMode !== next.automationMode) {
      for (const card of allCards) {
        card.refreshMode();
      }
    }
  });

  // Protect pre-existing responses on initial load from auto-execution.
  for (const el of adapter.getResponses()) {
    historicalResponses.add(el);
  }

  // Track SPA navigation vs user/bridge submissions so switching to old chats never replays tool calls.
  let lastUrl = window.location.href;
  let historyHydrationUntil = 0;
  let lastUserSubmitAt = 0;
  let bridgeJobActive = false;

  document.addEventListener(
    'click',
    (ev) => {
      const target = ev.target;
      if (!(target instanceof Element)) return;
      if (target.closest('button.send-button, button[data-test-id="send-button"], button[aria-label*="Send" i], button[aria-label*="发送"], button[aria-label*="提交"]')) {
        lastUserSubmitAt = Date.now();
      }
    },
    true,
  );

  document.addEventListener(
    'keydown',
    (ev) => {
      if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
        const input = adapter.getInputElement();
        if (input && ev.target instanceof Node && input.contains(ev.target)) {
          lastUserSubmitAt = Date.now();
        }
      }
    },
    true,
  );

  const scheduleAutoCheck = () => {
    if (stabilityTimer !== null) return;
    stabilityTimer = window.setTimeout(() => {
      stabilityTimer = null;
      scanResponses();
    }, STABILITY_MS);
  };

  const runAutoBatch = async (responseEl: HTMLElement, cards: ToolCard[]): Promise<void> => {
    const pending = cards.filter((c) => c.getState() === 'ready');
    if (pending.length === 0) return;

    autoExecutedResponses.add(responseEl);
    sidebar.showToast(`正在自动执行 ${pending.length} 个工具…`, 0);

    const results = await Promise.all(pending.map((card) => card.execute()));
    const combined = formatBatchToolResults(results, settings.maxOutputChars);

    if (adapter.getDraftText().length > 0) {
      sidebar.showToast('输入框有草稿，已跳过自动回填', 5000);
      return;
    }

    insertResultText(combined, true);
  };

  const scanResponses = (): void => {
    const now = Date.now();

    // Detect SPA route changes to avoid auto-executing loaded history turns.
    if (window.location.href !== lastUrl) {
      lastUrl = window.location.href;
      if (!bridgeJobActive && now - lastUserSubmitAt > 5000) {
        historyHydrationUntil = now + 2000;
      }
    }

    // Prune detached DOM references in long-running SPA sessions.
    for (const card of allCards) {
      if (!card.host.isConnected) {
        card.dispose();
        allCards.delete(card);
      }
    }
    for (const el of collapsedBlocks.keys()) {
      if (!el.isConnected) {
        collapsedBlocks.delete(el);
      }
    }

    const hydratingHistory = now < historyHydrationUntil;
    const streaming = adapter.isStreaming();
    const responses = adapter.getResponses();

    for (const responseEl of responses) {
      if (hydratingHistory) {
        historicalResponses.add(responseEl);
      }

      const blocks = adapter.extractCodeBlocks(responseEl);
      let cardsInResponse = responseCards.get(responseEl);
      if (!cardsInResponse) {
        cardsInResponse = [];
        responseCards.set(responseEl, cardsInResponse);
      }

      for (const block of blocks) {
        const calls = parseToolCallBlock(block.lang, block.code);
        if (calls.length === 0) continue;

        if (!collapsedBlocks.has(block.element)) {
          setBlockHidden(block.element, settings.collapseCodeBlocks);
        }

        let blockMap = mountedCards.get(block.element);
        if (!blockMap) {
          blockMap = new Map<string, ToolCard>();
          mountedCards.set(block.element, blockMap);
        }

        const anchorParent = block.element.parentElement;
        if (!anchorParent) continue;

        let insertAfter: Node = block.element;
        for (let i = 0; i < calls.length; i++) {
          const call = calls[i];
          const dedupeKey = `${i}:${call.id}:${call.rawTool}:${JSON.stringify(call.arguments)}`;
          const existing = blockMap.get(dedupeKey);
          if (existing) {
            insertAfter = existing.host;
            continue;
          }

          const card = new ToolCard(
            call,
            {
              onExecute: executeToolCall,
              onInsertResult: (text, submitAfter) => {
                insertResultText(text, submitAfter);
              },
              getMaxOutputChars: () => settings.maxOutputChars,
              getAutomationMode: () => settings.automationMode,
              isSourceVisible: () => !(collapsedBlocks.get(block.element)?.hidden ?? false),
              onToggleSource: (visible) => setBlockHidden(block.element, !visible),
            },
            !hydratingHistory && !historicalResponses.has(responseEl),
          );

          anchorParent.insertBefore(card.host, insertAfter.nextSibling);
          insertAfter = card.host;
          blockMap.set(dedupeKey, card);
          cardsInResponse.push(card);
          allCards.add(card);
        }
      }

      if (
        settings.automationMode !== 'auto' ||
        streaming ||
        historicalResponses.has(responseEl) ||
        autoExecutedResponses.has(responseEl) ||
        cardsInResponse.length === 0
      ) {
        continue;
      }

      const textSnapshot = responseEl.textContent ?? '';
      const tracked = responseTextTracker.get(responseEl);
      if (!tracked || tracked.text !== textSnapshot) {
        responseTextTracker.set(responseEl, { text: textSnapshot, stableSince: now });
        scheduleAutoCheck();
        continue;
      }

      if (now - tracked.stableSince < STABILITY_MS) {
        scheduleAutoCheck();
        continue;
      }

      void runAutoBatch(responseEl, cardsInResponse);
    }
  };

  observer = new MutationObserver(() => {
    if (scanTimer !== null) return;
    scanTimer = window.setTimeout(() => {
      scanTimer = null;
      scanResponses();
    }, SCAN_DEBOUNCE_MS);
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  });

  // --- Antigravity -> Gemini Web long-poll bridge ---
  const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

  const reportProgress = async (jobId: string, phase: string) => {
    sidebar.setBridgeActivity(phase);
    await requestProxy({ type: 'BRIDGE_PROGRESS', jobId, phase });
  };

  const waitForGeminiReply = async (
    beforeCount: number,
    beforeLastEl: HTMLElement | null,
    beforeLastText: string,
    timeoutMs: number,
    jobId: string,
  ): Promise<string> => {
    const deadline = Date.now() + timeoutMs;
    let targetEl: HTMLElement | null = null;
    let lastText = '';
    let stableSince = 0;
    let announcedGenerating = false;

    while (Date.now() < deadline) {
      await sleep(300);
      const responses = adapter.getResponses();
      const latest = responses.length > 0 ? responses[responses.length - 1] : null;

      if (targetEl && !targetEl.isConnected) {
        targetEl = null;
      }

      if (latest && latest !== beforeLastEl && latest !== targetEl && (responses.length > beforeCount || !targetEl)) {
        targetEl = latest;
        // Never auto-execute tool blocks inside a bridge response requested by Antigravity.
        historicalResponses.add(targetEl);
        autoExecutedResponses.add(targetEl);
        if (!announcedGenerating) {
          announcedGenerating = true;
          void reportProgress(jobId, 'Gemini 生成中…');
        }
      } else if (!targetEl && latest) {
        const text = (latest.textContent ?? '').trim();
        if (text && text !== beforeLastText) {
          targetEl = latest;
          historicalResponses.add(targetEl);
          autoExecutedResponses.add(targetEl);
          if (!announcedGenerating) {
            announcedGenerating = true;
            void reportProgress(jobId, 'Gemini 生成中…');
          }
        }
      }

      if (!targetEl || !targetEl.isConnected) {
        continue;
      }

      const currentText = adapter.extractResponseMarkdown(targetEl);
      const streaming = adapter.isStreaming();

      if (!currentText || streaming || currentText !== lastText) {
        lastText = currentText;
        stableSince = Date.now();
        continue;
      }

      if (Date.now() - stableSince >= BRIDGE_STABILITY_MS) {
        return currentText;
      }
    }

    const finalResponses = adapter.getResponses();
    const latestFinal = finalResponses.length > 0 ? finalResponses[finalResponses.length - 1] : null;
    const fallbackEl =
      (targetEl && targetEl.isConnected ? targetEl : null) ??
      (latestFinal && latestFinal !== beforeLastEl ? latestFinal : null);
    if (fallbackEl) {
      const partial = adapter.extractResponseMarkdown(fallbackEl);
      if (partial) return partial;
    }
    console.warn('[GemBridge] Reply timeout', {
      responses: finalResponses.length,
      streaming: adapter.isStreaming(),
      targetConnected: Boolean(targetEl?.isConnected),
      textLen: lastText.length,
    });
    throw new Error('等待 Gemini 回复超时');
  };

  const handleBridgeJob = async (job: BridgeJob): Promise<BridgeJobResult> => {
    const startedAt = Date.now();
    bridgeJobActive = true;
    try {
      if (job.type === 'new_chat') {
        await reportProgress(job.id, '正在开启新对话…');
        const ok = await adapter.startNewChat();
        return ok
          ? { ok: true, reply: 'New chat opened.', durationMs: Date.now() - startedAt }
          : { ok: false, error: '未找到新对话按钮', durationMs: Date.now() - startedAt };
      }

      if (job.type === 'list_models') {
        const listed = await adapter.listModels();
        syncObservedModel(listed.currentModel);
        if (listed.availableModels.length > 0) {
          cachedModels = syncModelOptionSelection(listed.availableModels, lastObservedModel);
        }
        if (listed.availableThinkingLevels !== undefined) {
          cachedThinkingLevels = listed.availableThinkingLevels;
        } else {
          cachedThinkingLevels = undefined;
        }
        syncCachedThinkingSelection(listed.currentThinkingLevel);
        return {
          ok: true,
          currentModel: listed.currentModel,
          availableModels: listed.availableModels,
          ...(listed.currentThinkingLevel !== undefined
            ? { currentThinkingLevel: listed.currentThinkingLevel }
            : { currentThinkingLevel: '' }),
          ...(listed.availableThinkingLevels !== undefined
            ? { availableThinkingLevels: listed.availableThinkingLevels }
            : { availableThinkingLevels: [] }),
          durationMs: Date.now() - startedAt,
        };
      }

      if (!job.prompt?.trim()) {
        return { ok: false, error: '提问内容为空', durationMs: Date.now() - startedAt };
      }

      if (job.newChat) {
        await reportProgress(job.id, '正在开启新对话…');
        const opened = await adapter.startNewChat();
        if (!opened && adapter.getResponses().length > 0) {
          return {
            ok: false,
            error: '未能开启新对话，已取消本次提问',
            durationMs: Date.now() - startedAt,
          };
        }
        await sleep(300);
      } else if (adapter.getDraftText().length > 0) {
        return {
          ok: false,
          error: '输入框有未发送内容，已跳过自动填入',
          durationMs: Date.now() - startedAt,
        };
      }

      let modelWarning: string | undefined;
      if (job.model?.trim()) {
        await reportProgress(job.id, '正在切换模型…');
        const selectRes = await adapter.selectModel(job.model);
        if (selectRes.availableModels && selectRes.availableModels.length > 0) {
          cachedModels = selectRes.availableModels;
        }
        if (selectRes.switched) {
          cachedThinkingLevel = undefined;
          cachedThinkingLevels = undefined;
          if (selectRes.currentModel) {
            lastObservedModel = selectRes.currentModel;
            cachedModels = syncModelOptionSelection(cachedModels, lastObservedModel);
          }
          await sleep(220);
        } else {
          syncObservedModel(selectRes.currentModel || adapter.getCurrentModel());
        }
        if (!selectRes.ok) {
          const fallbackName = selectRes.currentModel || adapter.getCurrentModel() || '当前模型';
          const availableNames = selectRes.availableModels?.map((m) => m.name).join('、');
          const reason = selectRes.reason || '切换失败';
          modelWarning = `请求模型「${job.model.trim()}」未能切换（${reason}），已改用「${fallbackName}」继续提问${availableNames ? `。可选模型：${availableNames}` : ''}`;
        }
      }

      let thinkingWarning: string | undefined;
      if (job.thinkingLevel?.trim()) {
        await reportProgress(job.id, '正在调整思考等级…');
        const thinkingRes = await adapter.selectThinkingLevel(job.thinkingLevel);
        if (!thinkingRes.supported) {
          cachedThinkingLevel = undefined;
          cachedThinkingLevels = [];
        } else {
          if (thinkingRes.availableThinkingLevels !== undefined) {
            cachedThinkingLevels = thinkingRes.availableThinkingLevels;
          }
          if (thinkingRes.currentThinkingLevel) {
            syncCachedThinkingSelection(thinkingRes.currentThinkingLevel);
          }
        }
        const modelAfterThinking = adapter.getCurrentModel();
        if (modelAfterThinking) {
          lastObservedModel = modelAfterThinking;
        }
        thinkingWarning = thinkingRes.warning;
      }

      const beforeResponses = adapter.getResponses();
      const beforeCount = beforeResponses.length;
      const beforeLastEl = beforeCount > 0 ? beforeResponses[beforeCount - 1] : null;
      const beforeLastText = beforeLastEl ? (beforeLastEl.textContent ?? '').trim() : '';

      await reportProgress(job.id, '正在发送提问…');
      const inserted = adapter.insertText(job.prompt, 'replace');
      if (!inserted) {
        return {
          ok: false,
          error: '未找到输入框，请确认页面已加载完成',
          durationMs: Date.now() - startedAt,
        };
      }

      await sleep(180);
      const sent = adapter.submit();
      if (!sent) {
        return {
          ok: false,
          error: '未能触发发送，请刷新页面后重试',
          durationMs: Date.now() - startedAt,
        };
      }

      const reply = await waitForGeminiReply(
        beforeCount,
        beforeLastEl,
        beforeLastText,
        Math.max(10000, job.timeoutMs - 5000),
        job.id,
      );

      // Always protect bridge-triggered responses from duplicate auto-execution.
      const finalResponses = adapter.getResponses();
      if (finalResponses.length > 0) {
        const finalEl = finalResponses[finalResponses.length - 1];
        historicalResponses.add(finalEl);
        autoExecutedResponses.add(finalEl);
      }

      const finalCurrentModel = observeCurrentModelAndThinking();
      return {
        ok: true,
        reply,
        ...(finalCurrentModel ? { currentModel: finalCurrentModel } : {}),
        ...(cachedModels !== undefined ? { availableModels: cachedModels } : {}),
        ...(modelWarning ? { modelWarning } : {}),
        ...(cachedThinkingLevel !== undefined
          ? { currentThinkingLevel: cachedThinkingLevel }
          : { currentThinkingLevel: '' }),
        ...(cachedThinkingLevels !== undefined
          ? { availableThinkingLevels: cachedThinkingLevels }
          : {}),
        ...(thinkingWarning ? { thinkingWarning } : {}),
        durationMs: Date.now() - startedAt,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        durationMs: Date.now() - startedAt,
      };
    } finally {
      bridgeJobActive = false;
    }
  };

  let bridgeLoopRunning = false;
  const startBridgeLoop = async (): Promise<void> => {
    if (bridgeLoopRunning) return;
    bridgeLoopRunning = true;
    let failCount = 0;

    while (!contextInvalidated && isExtensionContextValid()) {
      try {
        const currentModel = observeCurrentModelAndThinking();
        const res = await requestProxy<{ job: BridgeJob | null }>({
          type: 'BRIDGE_POLL',
          tabId,
          url: window.location.href,
          title: document.title,
          streaming: adapter.isStreaming(),
          hasDraft: adapter.getDraftText().length > 0,
          currentModel,
          ...(cachedModels !== undefined ? { availableModels: cachedModels } : {}),
          ...(cachedThinkingLevel !== undefined ? { currentThinkingLevel: cachedThinkingLevel } : {}),
          ...(cachedThinkingLevels !== undefined
            ? { availableThinkingLevels: cachedThinkingLevels }
            : {}),
          timeoutMs: 20000,
        });

        if (contextInvalidated || !isExtensionContextValid()) {
          markContextInvalidated();
          break;
        }

        if (!res.ok) {
          failCount = Math.min(failCount + 1, 3);
          const backoffMs = failCount === 1 ? 2000 : failCount === 2 ? 5000 : 10000;
          await sleep(backoffMs);
          continue;
        }

        failCount = 0;
        const job = res.data?.job;
        if (!job) {
          continue;
        }

        const isQuietJob = job.type === 'list_models';
        if (!isQuietJob) {
          sidebar.setBridgeActivity(job.type === 'new_chat' ? '正在开启新对话…' : '正在处理请求…');
        }
        const result = await handleBridgeJob(job);
        if (contextInvalidated || !isExtensionContextValid()) {
          markContextInvalidated();
          break;
        }
        await requestProxy({
          type: 'BRIDGE_COMPLETE',
          jobId: job.id,
          result,
        });
        if (!isQuietJob) {
          sidebar.setBridgeActivity(null);
          sidebar.showToast(
            result.ok
              ? `已完成 ${(result.durationMs / 1000).toFixed(1)}s`
              : `${result.error ?? '请求失败'}`,
            4000,
          );
        }
        void refreshStatus();
      } catch (err) {
        if (isContextInvalidatedError(err) || contextInvalidated || !isExtensionContextValid()) {
          markContextInvalidated();
          break;
        }
        await sleep(3000);
      }
    }
  };

  // Initial pass & periodic status sync.
  scanResponses();
  void refreshStatus();
  void startBridgeLoop();

  statusPollTimer = window.setInterval(() => {
    if (contextInvalidated || !isExtensionContextValid()) {
      markContextInvalidated();
      return;
    }
    if (document.visibilityState === 'visible') {
      void refreshStatus();
    }
  }, POLL_INTERVAL_MS);

  onVisibilityChange = () => {
    if (contextInvalidated || !isExtensionContextValid()) {
      markContextInvalidated();
      return;
    }
    if (document.visibilityState === 'visible') {
      void refreshStatus();
    }
  };
  document.addEventListener('visibilitychange', onVisibilityChange);
}

void init().catch((err) => {
  if (!isContextInvalidatedError(err)) {
    console.error('[GemBridge] Failed to initialize content script:', err);
  }
});
