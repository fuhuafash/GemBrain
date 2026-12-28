import {
  mergeBridgeModelState,
  type BridgeJob,
  type BridgeJobResult,
  type BridgeModelState,
  type ExtensionRequest,
  type ExtensionResponse,
} from '@gemini-mcp/shared';
import { sleep } from './dom-utils.js';
import { MODEL_MENU_BUTTON_SELECTOR, type SiteAdapter } from './gemini-adapter.js';
import { isContextInvalidatedError } from './storage.js';

const BRIDGE_STABILITY_MS = 1200;

export interface BridgeWorkerOptions {
  tabId: string;
  adapter: SiteAdapter;
  requestProxy: <T>(req: ExtensionRequest) => Promise<ExtensionResponse<T>>;
  onProtectResponse: (el: HTMLElement) => void;
  onActivity: (phase: string | null) => void;
  onToast: (message: string, durationMs?: number) => void;
  onStatusRefresh: () => void;
  isContextValid: () => boolean;
  onContextInvalidated: () => void;
}

export class BridgeWorker {
  private readonly options: BridgeWorkerOptions;
  private modelState: BridgeModelState = {};
  private bridgeJobActive = false;
  private loopRunning = false;
  private disposed = false;
  private passiveProbeTimer: number | null = null;
  private abortController = new AbortController();

  constructor(options: BridgeWorkerOptions) {
    this.options = options;
  }

  isActive(): boolean {
    return this.bridgeJobActive;
  }

  start(): void {
    if (this.loopRunning || this.disposed) return;
    this.loopRunning = true;

    document.addEventListener(
      'click',
      (ev) => {
        if (this.disposed || !ev.isTrusted || this.bridgeJobActive) return;
        const target = ev.target;
        if (!(target instanceof Element)) return;
        if (!target.closest(MODEL_MENU_BUTTON_SELECTOR)) return;
        if (this.passiveProbeTimer !== null) {
          window.clearTimeout(this.passiveProbeTimer);
        }
        this.passiveProbeTimer = window.setTimeout(() => {
          this.passiveProbeTimer = null;
          if (this.disposed || this.bridgeJobActive) return;
          const opts = this.options.adapter.readVisibleModelOptions();
          const observed = this.options.adapter.getCurrentModelAndThinking(
            opts.length > 0 ? opts : this.modelState.availableModels,
            this.modelState.availableThinkingLevels,
          );
          const visibleLevel = this.options.adapter.readVisibleThinkingLevel();
          this.modelState = mergeBridgeModelState(this.modelState, {
            ...(observed.model ? { currentModel: observed.model } : {}),
            ...(opts.length > 0 ? { availableModels: opts } : {}),
            ...(visibleLevel || observed.thinkingLevel
              ? { currentThinkingLevel: visibleLevel || observed.thinkingLevel }
              : {}),
          });
        }, 350);
      },
      { capture: true, signal: this.abortController.signal },
    );

    void this.runLoop();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.abortController.abort();
    if (this.passiveProbeTimer !== null) {
      window.clearTimeout(this.passiveProbeTimer);
      this.passiveProbeTimer = null;
    }
  }

  private observeCurrentModelAndThinking(): string | undefined {
    const observed = this.options.adapter.getCurrentModelAndThinking(
      this.modelState.availableModels,
      this.modelState.availableThinkingLevels,
    );
    this.modelState = mergeBridgeModelState(this.modelState, {
      ...(observed.model ? { currentModel: observed.model } : {}),
      ...(observed.thinkingLevel ? { currentThinkingLevel: observed.thinkingLevel } : {}),
    });
    return this.modelState.currentModel;
  }

  private async reportProgress(jobId: string, phase: string): Promise<void> {
    if (this.disposed) return;
    this.options.onActivity(phase);
    await this.options.requestProxy({ type: 'BRIDGE_PROGRESS', jobId, phase });
  }

  private async waitForGeminiReply(
    beforeCount: number,
    beforeLastEl: HTMLElement | null,
    beforeLastText: string,
    timeoutMs: number,
    jobId: string,
  ): Promise<string> {
    const deadline = Date.now() + timeoutMs;
    let targetEl: HTMLElement | null = null;
    let lastText = '';
    let stableSince = 0;
    let announcedGenerating = false;

    while (!this.disposed && Date.now() < deadline) {
      await sleep(300);
      if (this.disposed) {
        throw new Error('扩展上下文已失效');
      }
      const responses = this.options.adapter.getResponses();
      const latest = responses.length > 0 ? responses[responses.length - 1] : null;

      if (targetEl && !targetEl.isConnected) {
        targetEl = null;
      }

      if (
        latest &&
        latest !== beforeLastEl &&
        latest !== targetEl &&
        (responses.length > beforeCount || !targetEl)
      ) {
        targetEl = latest;
        this.options.onProtectResponse(targetEl);
        if (!announcedGenerating) {
          announcedGenerating = true;
          void this.reportProgress(jobId, 'Gemini 生成中…');
        }
      } else if (!targetEl && latest) {
        const text = (latest.textContent ?? '').trim();
        if (text && text !== beforeLastText) {
          targetEl = latest;
          this.options.onProtectResponse(targetEl);
          if (!announcedGenerating) {
            announcedGenerating = true;
            void this.reportProgress(jobId, 'Gemini 生成中…');
          }
        }
      }

      if (!targetEl || !targetEl.isConnected) {
        continue;
      }

      const currentText = this.options.adapter.extractResponseMarkdown(targetEl);
      const streaming = this.options.adapter.isStreaming();

      if (!currentText || streaming || currentText !== lastText) {
        lastText = currentText;
        stableSince = Date.now();
        continue;
      }

      if (Date.now() - stableSince >= BRIDGE_STABILITY_MS) {
        return currentText;
      }
    }

    const finalResponses = this.options.adapter.getResponses();
    const latestFinal =
      finalResponses.length > 0 ? finalResponses[finalResponses.length - 1] : null;
    const fallbackEl =
      (targetEl && targetEl.isConnected ? targetEl : null) ??
      (latestFinal && latestFinal !== beforeLastEl ? latestFinal : null);
    if (fallbackEl) {
      this.options.onProtectResponse(fallbackEl);
      const partial = this.options.adapter.extractResponseMarkdown(fallbackEl);
      if (partial) return partial;
    }
    console.warn('[GemBridge] Reply timeout', {
      responses: finalResponses.length,
      streaming: this.options.adapter.isStreaming(),
      targetConnected: Boolean(targetEl?.isConnected),
      textLen: lastText.length,
    });
    throw new Error('等待 Gemini 回复超时');
  }

  private async handleBridgeJob(job: BridgeJob): Promise<BridgeJobResult> {
    const startedAt = Date.now();
    this.bridgeJobActive = true;
    let askBeforeLastEl: HTMLElement | null = null;
    let askSubmitted = false;

    try {
      if (job.type === 'new_chat') {
        await this.reportProgress(job.id, '正在开启新对话…');
        const ok = await this.options.adapter.startNewChat();
        return ok
          ? { ok: true, reply: 'New chat opened.', durationMs: Date.now() - startedAt }
          : { ok: false, error: '未找到新对话按钮', durationMs: Date.now() - startedAt };
      }

      if (job.type === 'list_models') {
        const listed = await this.options.adapter.listModels();
        const probedMenu = listed.availableModels.length > 0;
        this.modelState = mergeBridgeModelState(this.modelState, {
          ...(listed.currentModel ? { currentModel: listed.currentModel } : {}),
          ...(probedMenu ? { availableModels: listed.availableModels } : {}),
          ...(probedMenu
            ? {
                currentThinkingLevel: listed.currentThinkingLevel ?? '',
                availableThinkingLevels: listed.availableThinkingLevels ?? [],
              }
            : {}),
        });
        return {
          ok: true,
          ...(this.modelState.currentModel ? { currentModel: this.modelState.currentModel } : {}),
          availableModels: this.modelState.availableModels ?? listed.availableModels,
          currentThinkingLevel: this.modelState.currentThinkingLevel ?? '',
          availableThinkingLevels: this.modelState.availableThinkingLevels ?? [],
          durationMs: Date.now() - startedAt,
        };
      }

      if (!job.prompt?.trim()) {
        return { ok: false, error: '提问内容为空', durationMs: Date.now() - startedAt };
      }

      if (job.newChat) {
        await this.reportProgress(job.id, '正在开启新对话…');
        const opened = await this.options.adapter.startNewChat();
        if (!opened && this.options.adapter.getResponses().length > 0) {
          return {
            ok: false,
            error: '未能开启新对话，已取消本次提问',
            durationMs: Date.now() - startedAt,
          };
        }
        await sleep(300);
      } else if (this.options.adapter.getDraftText().length > 0) {
        return {
          ok: false,
          error: '输入框有未发送内容，已跳过自动填入',
          durationMs: Date.now() - startedAt,
        };
      }

      let modelWarning: string | undefined;
      if (job.model?.trim()) {
        await this.reportProgress(job.id, '正在切换模型…');
        const selectRes = await this.options.adapter.selectModel(job.model);
        const observedModel = selectRes.currentModel || this.options.adapter.getCurrentModel();
        if (selectRes.switched) {
          this.modelState = mergeBridgeModelState(this.modelState, {
            ...(observedModel ? { currentModel: observedModel } : {}),
            ...(selectRes.availableModels && selectRes.availableModels.length > 0
              ? { availableModels: selectRes.availableModels }
              : {}),
            currentThinkingLevel: '',
          });
          if (this.modelState.availableThinkingLevels !== undefined) {
            const { availableThinkingLevels: _drop, ...rest } = this.modelState;
            this.modelState = rest;
          }
          await sleep(220);
        } else {
          this.modelState = mergeBridgeModelState(this.modelState, {
            ...(observedModel ? { currentModel: observedModel } : {}),
            ...(selectRes.availableModels && selectRes.availableModels.length > 0
              ? { availableModels: selectRes.availableModels }
              : {}),
          });
        }
        if (!selectRes.ok) {
          const fallbackName = observedModel || '当前模型';
          const availableNames = selectRes.availableModels?.map((m) => m.name).join('、');
          const reason = selectRes.reason || '切换失败';
          modelWarning = `请求模型「${job.model.trim()}」未能切换（${reason}），已改用「${fallbackName}」继续提问${availableNames ? `。可选模型：${availableNames}` : ''}`;
        }
      }

      let thinkingWarning: string | undefined;
      if (job.thinkingLevel?.trim()) {
        await this.reportProgress(job.id, '正在调整思考等级…');
        const thinkingRes = await this.options.adapter.selectThinkingLevel(job.thinkingLevel);
        const modelAfterThinking = this.options.adapter.getCurrentModel();
        if (!thinkingRes.supported) {
          this.modelState = mergeBridgeModelState(this.modelState, {
            ...(modelAfterThinking ? { currentModel: modelAfterThinking } : {}),
            currentThinkingLevel: '',
            availableThinkingLevels: [],
          });
        } else {
          this.modelState = mergeBridgeModelState(this.modelState, {
            ...(modelAfterThinking ? { currentModel: modelAfterThinking } : {}),
            ...(thinkingRes.availableThinkingLevels !== undefined
              ? { availableThinkingLevels: thinkingRes.availableThinkingLevels }
              : {}),
            ...(thinkingRes.currentThinkingLevel
              ? { currentThinkingLevel: thinkingRes.currentThinkingLevel }
              : {}),
          });
        }
        thinkingWarning = thinkingRes.warning;
      }

      const beforeResponses = this.options.adapter.getResponses();
      const beforeCount = beforeResponses.length;
      const beforeLastEl = beforeCount > 0 ? beforeResponses[beforeCount - 1] : null;
      const beforeLastText = beforeLastEl ? (beforeLastEl.textContent ?? '').trim() : '';
      askBeforeLastEl = beforeLastEl;

      await this.reportProgress(job.id, '正在发送提问…');
      const inserted = this.options.adapter.insertText(job.prompt, 'replace');
      if (!inserted) {
        return {
          ok: false,
          error: '未找到输入框，请确认页面已加载完成',
          durationMs: Date.now() - startedAt,
        };
      }

      await sleep(180);
      const sent = this.options.adapter.submit();
      if (!sent) {
        return {
          ok: false,
          error: '未能触发发送，请刷新页面后重试',
          durationMs: Date.now() - startedAt,
        };
      }
      askSubmitted = true;

      const reply = await this.waitForGeminiReply(
        beforeCount,
        beforeLastEl,
        beforeLastText,
        Math.max(10000, job.timeoutMs - 5000),
        job.id,
      );

      // Always protect bridge-triggered responses from duplicate auto-execution.
      const finalResponses = this.options.adapter.getResponses();
      if (finalResponses.length > 0) {
        this.options.onProtectResponse(finalResponses[finalResponses.length - 1]);
      }

      const finalCurrentModel = this.observeCurrentModelAndThinking();
      return {
        ok: true,
        reply,
        ...(finalCurrentModel ? { currentModel: finalCurrentModel } : {}),
        ...(this.modelState.availableModels !== undefined
          ? { availableModels: this.modelState.availableModels }
          : {}),
        ...(modelWarning ? { modelWarning } : {}),
        currentThinkingLevel: this.modelState.currentThinkingLevel ?? '',
        ...(this.modelState.availableThinkingLevels !== undefined
          ? { availableThinkingLevels: this.modelState.availableThinkingLevels }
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
      // Protect any newly rendered response (even after timeout/error) before releasing bridgeJobActive.
      if (askSubmitted) {
        const latestResponses = this.options.adapter.getResponses();
        if (latestResponses.length > 0) {
          const latestEl = latestResponses[latestResponses.length - 1];
          if (latestEl !== askBeforeLastEl) {
            this.options.onProtectResponse(latestEl);
          }
        }
      }
      this.bridgeJobActive = false;
    }
  }

  private async runLoop(): Promise<void> {
    let failCount = 0;

    while (!this.disposed && this.options.isContextValid()) {
      try {
        const currentModel = this.observeCurrentModelAndThinking();
        const res = await this.options.requestProxy<{ job: BridgeJob | null }>({
          type: 'BRIDGE_POLL',
          tabId: this.options.tabId,
          url: window.location.href,
          title: document.title,
          streaming: this.options.adapter.isStreaming(),
          hasDraft: this.options.adapter.getDraftText().length > 0,
          ...(currentModel ? { currentModel } : {}),
          ...(this.modelState.availableModels !== undefined
            ? { availableModels: this.modelState.availableModels }
            : {}),
          ...(this.modelState.currentThinkingLevel !== undefined
            ? { currentThinkingLevel: this.modelState.currentThinkingLevel }
            : {}),
          ...(this.modelState.availableThinkingLevels !== undefined
            ? { availableThinkingLevels: this.modelState.availableThinkingLevels }
            : {}),
          timeoutMs: 20000,
        });

        if (this.disposed || !this.options.isContextValid()) {
          this.options.onContextInvalidated();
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
          this.options.onActivity(
            job.type === 'new_chat' ? '正在开启新对话…' : '正在处理请求…',
          );
        }
        const result = await this.handleBridgeJob(job);
        if (this.disposed || !this.options.isContextValid()) {
          this.options.onContextInvalidated();
          break;
        }
        await this.options.requestProxy({
          type: 'BRIDGE_COMPLETE',
          jobId: job.id,
          result,
        });
        if (!isQuietJob) {
          this.options.onActivity(null);
          this.options.onToast(
            result.ok
              ? `已完成 ${(result.durationMs / 1000).toFixed(1)}s`
              : `${result.error ?? '请求失败'}`,
            4000,
          );
        }
        this.options.onStatusRefresh();
      } catch (err) {
        if (
          isContextInvalidatedError(err) ||
          this.disposed ||
          !this.options.isContextValid()
        ) {
          this.options.onContextInvalidated();
          break;
        }
        await sleep(3000);
      }
    }
  }
}
