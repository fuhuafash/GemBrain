import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import {
  syncModelOptionSelection,
  syncThinkingOptionSelection,
  type BridgeJob,
  type BridgeJobResult,
  type BridgeLastJobSummary,
  type BridgeStatus,
  type BridgeTabInfo,
} from '@gemini-mcp/shared';

const TAB_TTL_MS = 25000;
const DEFAULT_ASK_TIMEOUT_MS = 180000;
const DEFAULT_NEW_CHAT_TIMEOUT_MS = 30000;
const DEFAULT_LIST_MODELS_TIMEOUT_MS = 15000;

interface PendingJob {
  job: BridgeJob;
  claimedBy?: string;
  phase: string;
  timer: NodeJS.Timeout;
  resolve: (result: BridgeJobResult) => void;
}

interface PollWaiter {
  tabId: string;
  timer: NodeJS.Timeout;
  cleanup: () => void;
  resolve: (job: BridgeJob | null) => void;
}

export class BridgeManager extends EventEmitter {
  private tabs = new Map<string, BridgeTabInfo>();
  private queue: BridgeJob[] = [];
  private activeJobs = new Map<string, PendingJob>();
  private waiters: PollWaiter[] = [];
  private lastJobSummary?: BridgeLastJobSummary;
  private closed = false;

  private pruneTabs(now = Date.now()): void {
    const busyTabIds = new Set<string>();
    for (const pending of this.activeJobs.values()) {
      if (pending.claimedBy) busyTabIds.add(pending.claimedBy);
    }
    let removed = false;
    for (const [id, tab] of this.tabs.entries()) {
      if (busyTabIds.has(id)) {
        tab.lastSeenAt = now;
        continue;
      }
      if (now - tab.lastSeenAt > TAB_TTL_MS) {
        this.tabs.delete(id);
        removed = true;
      }
    }
    if (removed) {
      this.emitChange();
    }
  }

  private emitChange(): void {
    this.emit('change', this.getStatus());
  }

  getStatus(): BridgeStatus {
    this.pruneTabs();
    const current = this.activeJobs.values().next().value as PendingJob | undefined;
    let latestTab: BridgeTabInfo | undefined;
    for (const tab of this.tabs.values()) {
      if (!latestTab || tab.lastSeenAt > latestTab.lastSeenAt) {
        latestTab = tab;
      }
    }
    return {
      connected: this.tabs.size > 0,
      activeTabs: this.tabs.size,
      busy: Boolean(current),
      ...(latestTab?.currentModel ? { currentModel: latestTab.currentModel } : {}),
      ...(latestTab?.availableModels ? { availableModels: latestTab.availableModels } : {}),
      ...(latestTab?.currentThinkingLevel
        ? { currentThinkingLevel: latestTab.currentThinkingLevel }
        : {}),
      ...(latestTab?.availableThinkingLevels
        ? { availableThinkingLevels: latestTab.availableThinkingLevels }
        : {}),
      currentJobId: current?.job.id,
      currentPhase: current?.phase,
      lastJobSummary: this.lastJobSummary,
    };
  }

  private recordTab(info: Omit<BridgeTabInfo, 'lastSeenAt'>): void {
    const wasConnected = this.tabs.size > 0;
    const prev = this.tabs.get(info.tabId);
    const currentModel =
      info.currentModel !== undefined && info.currentModel.trim()
        ? info.currentModel.trim()
        : prev?.currentModel;
    const modelChanged = Boolean(
      prev?.currentModel && currentModel && prev.currentModel !== currentModel,
    );
    let availableModels =
      info.availableModels !== undefined ? info.availableModels : prev?.availableModels;
    if (currentModel && availableModels && availableModels.length > 0) {
      availableModels = syncModelOptionSelection(availableModels, currentModel);
    }

    let currentThinkingLevel: string | undefined;
    if (info.currentThinkingLevel !== undefined) {
      currentThinkingLevel = info.currentThinkingLevel.trim() || undefined;
    } else if (!modelChanged) {
      currentThinkingLevel = prev?.currentThinkingLevel;
    }

    let availableThinkingLevels: BridgeTabInfo['availableThinkingLevels'];
    if (info.availableThinkingLevels !== undefined) {
      availableThinkingLevels = info.availableThinkingLevels;
    } else if (!modelChanged) {
      availableThinkingLevels = prev?.availableThinkingLevels;
    }
    if (currentThinkingLevel && availableThinkingLevels && availableThinkingLevels.length > 0) {
      availableThinkingLevels = syncThinkingOptionSelection(
        availableThinkingLevels,
        currentThinkingLevel,
      );
    }

    this.tabs.set(info.tabId, {
      ...info,
      ...(currentModel ? { currentModel } : {}),
      ...(availableModels !== undefined ? { availableModels } : {}),
      ...(currentThinkingLevel ? { currentThinkingLevel } : {}),
      ...(availableThinkingLevels !== undefined ? { availableThinkingLevels } : {}),
      lastSeenAt: Date.now(),
    });
    const modelsChanged =
      JSON.stringify(prev?.availableModels) !== JSON.stringify(availableModels);
    const thinkingLevelsChanged =
      JSON.stringify(prev?.availableThinkingLevels) !== JSON.stringify(availableThinkingLevels);
    if (
      !wasConnected ||
      prev?.currentModel !== currentModel ||
      prev?.currentThinkingLevel !== currentThinkingLevel ||
      modelsChanged ||
      thinkingLevelsChanged
    ) {
      this.emitChange();
    }
  }

  private claimNextJob(tabId: string): BridgeJob | null {
    const job = this.queue.shift();
    if (!job) return null;
    const pending = this.activeJobs.get(job.id);
    if (!pending) return this.claimNextJob(tabId);
    pending.claimedBy = tabId;
    pending.phase =
      job.type === 'new_chat'
        ? '正在新建对话…'
        : job.type === 'list_models'
          ? '正在读取模型列表…'
          : '正在发送给 Gemini…';
    this.emitChange();
    return job;
  }

  private dispatchToWaiters(): void {
    while (this.queue.length > 0 && this.waiters.length > 0) {
      const waiter = this.waiters.shift()!;
      waiter.cleanup();
      const job = this.claimNextJob(waiter.tabId);
      waiter.resolve(job);
    }
  }

  private cancelWaiter(waiter: PollWaiter): void {
    const idx = this.waiters.indexOf(waiter);
    if (idx >= 0) {
      this.waiters.splice(idx, 1);
    }
    waiter.cleanup();
    waiter.resolve(null);
  }

  waitForNextJob(
    tabInfo: Omit<BridgeTabInfo, 'lastSeenAt'>,
    timeoutMs = 20000,
    signal?: AbortSignal,
  ): Promise<BridgeJob | null> {
    if (this.closed || signal?.aborted) return Promise.resolve(null);
    this.pruneTabs();
    this.recordTab(tabInfo);

    // Replace any stale duplicate waiter belonging to the same tab.
    for (let i = this.waiters.length - 1; i >= 0; i--) {
      if (this.waiters[i].tabId === tabInfo.tabId) {
        this.cancelWaiter(this.waiters[i]);
      }
    }

    const immediate = this.claimNextJob(tabInfo.tabId);
    if (immediate) {
      return Promise.resolve(immediate);
    }

    const clampedTimeout = Math.max(1000, Math.min(timeoutMs, 25000));
    return new Promise<BridgeJob | null>((resolve) => {
      const onAbort = () => {
        this.cancelWaiter(waiter);
      };

      const waiter: PollWaiter = {
        tabId: tabInfo.tabId,
        timer: setTimeout(() => {
          this.cancelWaiter(waiter);
        }, clampedTimeout),
        cleanup: () => {
          clearTimeout(waiter.timer);
          signal?.removeEventListener('abort', onAbort);
        },
        resolve,
      };

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }
      this.waiters.push(waiter);
    });
  }

  private enqueue(job: BridgeJob): Promise<BridgeJobResult> {
    this.pruneTabs();
    if (this.closed) {
      return Promise.resolve({
        ok: false,
        error: 'Proxy bridge is shutting down.',
        durationMs: 0,
      });
    }
    if (this.tabs.size === 0) {
      return Promise.resolve({
        ok: false,
        error:
          'No active Gemini Web tab connected. Open https://gemini.google.com in Chrome with the GemBridge extension enabled.',
        durationMs: 0,
      });
    }

    return new Promise<BridgeJobResult>((resolve) => {
      const timer = setTimeout(() => {
        const pending = this.activeJobs.get(job.id);
        if (!pending) return;
        this.activeJobs.delete(job.id);
        this.queue = this.queue.filter((q) => q.id !== job.id);
        const durationMs = Date.now() - job.createdAt;
        const result: BridgeJobResult = {
          ok: false,
          error: `Gemini Web bridge job timed out after ${job.timeoutMs}ms`,
          durationMs,
        };
        this.lastJobSummary = {
          ok: false,
          durationMs,
          finishedAt: Date.now(),
          preview: result.error,
        };
        this.emitChange();
        resolve(result);
      }, job.timeoutMs);

      this.activeJobs.set(job.id, {
        job,
        phase: '等待浏览器接收…',
        timer,
        resolve,
      });
      this.queue.push(job);
      this.emitChange();
      this.dispatchToWaiters();
    });
  }

  enqueueAsk(options: {
    prompt: string;
    newChat?: boolean;
    model?: string;
    thinkingLevel?: string;
    timeoutMs?: number;
  }): Promise<BridgeJobResult> {
    const prompt = options.prompt.trim();
    if (!prompt) {
      return Promise.resolve({
        ok: false,
        error: 'Prompt cannot be empty.',
        durationMs: 0,
      });
    }
    const model = options.model?.trim() || undefined;
    const thinkingLevel = options.thinkingLevel?.trim() || undefined;
    const job: BridgeJob = {
      id: `job_${randomUUID().slice(0, 8)}`,
      type: 'ask',
      prompt,
      newChat: Boolean(options.newChat),
      ...(model ? { model } : {}),
      ...(thinkingLevel ? { thinkingLevel } : {}),
      timeoutMs: Math.max(5000, options.timeoutMs ?? DEFAULT_ASK_TIMEOUT_MS),
      createdAt: Date.now(),
    };
    return this.enqueue(job);
  }

  enqueueNewChat(timeoutMs = DEFAULT_NEW_CHAT_TIMEOUT_MS): Promise<BridgeJobResult> {
    const job: BridgeJob = {
      id: `job_${randomUUID().slice(0, 8)}`,
      type: 'new_chat',
      timeoutMs: Math.max(5000, timeoutMs),
      createdAt: Date.now(),
    };
    return this.enqueue(job);
  }

  enqueueListModels(timeoutMs = DEFAULT_LIST_MODELS_TIMEOUT_MS): Promise<BridgeJobResult> {
    const job: BridgeJob = {
      id: `job_${randomUUID().slice(0, 8)}`,
      type: 'list_models',
      timeoutMs: Math.max(5000, timeoutMs),
      createdAt: Date.now(),
    };
    return this.enqueue(job);
  }

  reportProgress(jobId: string, phase: string): boolean {
    const pending = this.activeJobs.get(jobId);
    if (!pending) return false;
    pending.phase = phase.trim() || pending.phase;
    if (pending.claimedBy) {
      const tab = this.tabs.get(pending.claimedBy);
      if (tab) tab.lastSeenAt = Date.now();
    }
    this.emitChange();
    return true;
  }

  completeJob(jobId: string, rawResult: BridgeJobResult): boolean {
    const pending = this.activeJobs.get(jobId);
    if (!pending) return false;
    clearTimeout(pending.timer);
    this.activeJobs.delete(jobId);
    this.queue = this.queue.filter((q) => q.id !== jobId);
    if (pending.claimedBy) {
      const tab = this.tabs.get(pending.claimedBy);
      if (tab) {
        tab.lastSeenAt = Date.now();
        if (typeof rawResult.currentModel === 'string' && rawResult.currentModel.trim()) {
          tab.currentModel = rawResult.currentModel.trim();
        }
        if (Array.isArray(rawResult.availableModels)) {
          tab.availableModels = rawResult.availableModels;
        }
        if (tab.currentModel && tab.availableModels && tab.availableModels.length > 0) {
          tab.availableModels = syncModelOptionSelection(tab.availableModels, tab.currentModel);
        }
        if (typeof rawResult.currentThinkingLevel === 'string') {
          const trimmedLevel = rawResult.currentThinkingLevel.trim();
          if (trimmedLevel) {
            tab.currentThinkingLevel = trimmedLevel;
          } else {
            delete tab.currentThinkingLevel;
          }
        }
        if (Array.isArray(rawResult.availableThinkingLevels)) {
          tab.availableThinkingLevels = rawResult.availableThinkingLevels;
        }
        if (
          tab.currentThinkingLevel &&
          tab.availableThinkingLevels &&
          tab.availableThinkingLevels.length > 0
        ) {
          tab.availableThinkingLevels = syncThinkingOptionSelection(
            tab.availableThinkingLevels,
            tab.currentThinkingLevel,
          );
        }
      }
    }

    const durationMs =
      typeof rawResult.durationMs === 'number' && rawResult.durationMs >= 0
        ? rawResult.durationMs
        : Date.now() - pending.job.createdAt;
    const result: BridgeJobResult = {
      ok: Boolean(rawResult.ok),
      reply: rawResult.reply,
      error: rawResult.error,
      ...(typeof rawResult.currentModel === 'string' && rawResult.currentModel.trim()
        ? { currentModel: rawResult.currentModel.trim() }
        : {}),
      ...(Array.isArray(rawResult.availableModels)
        ? { availableModels: rawResult.availableModels }
        : {}),
      ...(typeof rawResult.modelWarning === 'string' && rawResult.modelWarning.trim()
        ? { modelWarning: rawResult.modelWarning.trim() }
        : {}),
      ...(typeof rawResult.currentThinkingLevel === 'string' &&
      rawResult.currentThinkingLevel.trim()
        ? { currentThinkingLevel: rawResult.currentThinkingLevel.trim() }
        : {}),
      ...(Array.isArray(rawResult.availableThinkingLevels)
        ? { availableThinkingLevels: rawResult.availableThinkingLevels }
        : {}),
      ...(typeof rawResult.thinkingWarning === 'string' && rawResult.thinkingWarning.trim()
        ? { thinkingWarning: rawResult.thinkingWarning.trim() }
        : {}),
      durationMs,
    };

    if (pending.job.type !== 'list_models') {
      const previewSource = result.ok ? (result.reply ?? 'Done') : (result.error ?? 'Error');
      this.lastJobSummary = {
        ok: result.ok,
        durationMs,
        finishedAt: Date.now(),
        preview: previewSource.replace(/\s+/g, ' ').trim().slice(0, 80),
      };
    }
    this.emitChange();
    pending.resolve(result);
    return true;
  }

  close(): void {
    this.closed = true;
    for (const waiter of this.waiters) {
      waiter.cleanup();
      waiter.resolve(null);
    }
    this.waiters = [];

    for (const pending of this.activeJobs.values()) {
      clearTimeout(pending.timer);
      pending.resolve({
        ok: false,
        error: 'Proxy bridge closed.',
        durationMs: Date.now() - pending.job.createdAt,
      });
    }
    this.activeJobs.clear();
    this.queue = [];
    this.tabs.clear();
  }
}
