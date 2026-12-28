import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import type {
  BridgeJob,
  BridgeJobResult,
  BridgeLastJobSummary,
  BridgeStatus,
  BridgeTabInfo,
} from '@gemini-mcp/shared';

const TAB_TTL_MS = 25000;
const DEFAULT_ASK_TIMEOUT_MS = 180000;
const DEFAULT_NEW_CHAT_TIMEOUT_MS = 30000;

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
    let removed = false;
    for (const [id, tab] of this.tabs.entries()) {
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
    return {
      connected: this.tabs.size > 0,
      activeTabs: this.tabs.size,
      busy: Boolean(current),
      currentJobId: current?.job.id,
      currentPhase: current?.phase,
      lastJobSummary: this.lastJobSummary,
    };
  }

  private recordTab(info: Omit<BridgeTabInfo, 'lastSeenAt'>): void {
    const wasConnected = this.tabs.size > 0;
    this.tabs.set(info.tabId, {
      ...info,
      lastSeenAt: Date.now(),
    });
    if (!wasConnected) {
      this.emitChange();
    }
  }

  private claimNextJob(tabId: string): BridgeJob | null {
    const job = this.queue.shift();
    if (!job) return null;
    const pending = this.activeJobs.get(job.id);
    if (!pending) return this.claimNextJob(tabId);
    pending.claimedBy = tabId;
    pending.phase = job.type === 'new_chat' ? '正在新建对话…' : '正在发送给 Gemini…';
    this.emitChange();
    return job;
  }

  private dispatchToWaiters(): void {
    while (this.queue.length > 0 && this.waiters.length > 0) {
      const waiter = this.waiters.shift()!;
      clearTimeout(waiter.timer);
      const job = this.claimNextJob(waiter.tabId);
      waiter.resolve(job);
    }
  }

  waitForNextJob(
    tabInfo: Omit<BridgeTabInfo, 'lastSeenAt'>,
    timeoutMs = 20000,
  ): Promise<BridgeJob | null> {
    if (this.closed) return Promise.resolve(null);
    this.pruneTabs();
    this.recordTab(tabInfo);

    const immediate = this.claimNextJob(tabInfo.tabId);
    if (immediate) {
      return Promise.resolve(immediate);
    }

    const clampedTimeout = Math.max(1000, Math.min(timeoutMs, 25000));
    return new Promise<BridgeJob | null>((resolve) => {
      const waiter: PollWaiter = {
        tabId: tabInfo.tabId,
        timer: setTimeout(() => {
          const idx = this.waiters.indexOf(waiter);
          if (idx >= 0) this.waiters.splice(idx, 1);
          resolve(null);
        }, clampedTimeout),
        resolve,
      };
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
          'No active Gemini Web tab connected. Open https://gemini.google.com in Chrome with the Gemini MCP extension enabled.',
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
    const job: BridgeJob = {
      id: `job_${randomUUID().slice(0, 8)}`,
      type: 'ask',
      prompt,
      newChat: Boolean(options.newChat),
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

  reportProgress(jobId: string, phase: string): boolean {
    const pending = this.activeJobs.get(jobId);
    if (!pending) return false;
    pending.phase = phase.trim() || pending.phase;
    this.emitChange();
    return true;
  }

  completeJob(jobId: string, rawResult: BridgeJobResult): boolean {
    const pending = this.activeJobs.get(jobId);
    if (!pending) return false;
    clearTimeout(pending.timer);
    this.activeJobs.delete(jobId);
    this.queue = this.queue.filter((q) => q.id !== jobId);

    const durationMs =
      typeof rawResult.durationMs === 'number' && rawResult.durationMs >= 0
        ? rawResult.durationMs
        : Date.now() - pending.job.createdAt;
    const result: BridgeJobResult = {
      ok: Boolean(rawResult.ok),
      reply: rawResult.reply,
      error: rawResult.error,
      durationMs,
    };

    const previewSource = result.ok ? (result.reply ?? 'Done') : (result.error ?? 'Error');
    this.lastJobSummary = {
      ok: result.ok,
      durationMs,
      finishedAt: Date.now(),
      preview: previewSource.replace(/\s+/g, ' ').trim().slice(0, 80),
    };
    this.emitChange();
    pending.resolve(result);
    return true;
  }

  close(): void {
    this.closed = true;
    for (const waiter of this.waiters) {
      clearTimeout(waiter.timer);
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
