import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  classifyChatMode,
  classifyWebTool,
  guessMimeType,
  mergeBridgeModelState,
  type BridgeFileAttachmentMeta,
  type BridgeJob,
  type BridgeJobResult,
  type BridgeLastJobSummary,
  type BridgeStatus,
  type BridgeTabInfo,
} from '@gemini-mcp/shared';

const TAB_TTL_MS = 25000;
const DEFAULT_ASK_TIMEOUT_MS = 180000;
const DEFAULT_LONG_ASK_TIMEOUT_MS = 300000;
const DEFAULT_NEW_CHAT_TIMEOUT_MS = 30000;
const DEFAULT_LIST_MODELS_TIMEOUT_MS = 15000;
const DEFAULT_MAX_FILES = 10;
const DEFAULT_MAX_FILE_BYTES = 20 * 1024 * 1024;
const DEFAULT_MAX_TOTAL_FILE_BYTES = 50 * 1024 * 1024;

export interface StagedJobFile extends BridgeFileAttachmentMeta {
  localPath: string;
}

export interface BridgeFileLimits {
  maxFiles: number;
  maxFileBytes: number;
  maxTotalBytes: number;
}

function parsePositiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function getFileLimits(override?: Partial<BridgeFileLimits>): BridgeFileLimits {
  return {
    maxFiles: override?.maxFiles ?? parsePositiveIntEnv('GEMBRIDGE_MAX_FILES', DEFAULT_MAX_FILES),
    maxFileBytes:
      override?.maxFileBytes ??
      parsePositiveIntEnv('GEMBRIDGE_MAX_FILE_BYTES', DEFAULT_MAX_FILE_BYTES),
    maxTotalBytes:
      override?.maxTotalBytes ??
      parsePositiveIntEnv('GEMBRIDGE_MAX_TOTAL_FILE_BYTES', DEFAULT_MAX_TOTAL_FILE_BYTES),
  };
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${bytes} B`;
}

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
  private stagedFiles = new Map<string, StagedJobFile[]>();
  private waiters: PollWaiter[] = [];
  private lastJobSummary?: BridgeLastJobSummary;
  private closed = false;
  private readonly fileLimitsOverride?: Partial<BridgeFileLimits>;

  constructor(options?: { fileLimits?: Partial<BridgeFileLimits> }) {
    super();
    this.fileLimitsOverride = options?.fileLimits;
  }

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
      ...(latestTab?.currentMode ? { currentMode: latestTab.currentMode } : {}),
      ...(latestTab?.availableModes ? { availableModes: latestTab.availableModes } : {}),
      ...(latestTab?.activeWebTool ? { activeWebTool: latestTab.activeWebTool } : {}),
      ...(latestTab?.availableWebTools ? { availableWebTools: latestTab.availableWebTools } : {}),
      currentJobId: current?.job.id,
      currentPhase: current?.phase,
      lastJobSummary: this.lastJobSummary,
    };
  }

  private recordTab(info: Omit<BridgeTabInfo, 'lastSeenAt'>): void {
    const wasConnected = this.tabs.size > 0;
    const prev = this.tabs.get(info.tabId);
    const merged = mergeBridgeModelState(prev, {
      currentModel: info.currentModel,
      availableModels: info.availableModels,
      currentThinkingLevel: info.currentThinkingLevel,
      availableThinkingLevels: info.availableThinkingLevels,
      currentMode: info.currentMode,
      availableModes: info.availableModes,
      activeWebTool: info.activeWebTool,
      availableWebTools: info.availableWebTools,
    });

    this.tabs.set(info.tabId, {
      tabId: info.tabId,
      url: info.url,
      title: info.title,
      streaming: info.streaming,
      hasDraft: info.hasDraft,
      ...merged,
      lastSeenAt: Date.now(),
    });
    const modelsChanged =
      JSON.stringify(prev?.availableModels) !== JSON.stringify(merged.availableModels);
    const thinkingLevelsChanged =
      JSON.stringify(prev?.availableThinkingLevels) !==
      JSON.stringify(merged.availableThinkingLevels);
    const modesChanged =
      JSON.stringify(prev?.availableModes) !== JSON.stringify(merged.availableModes);
    const webToolsChanged =
      JSON.stringify(prev?.availableWebTools) !== JSON.stringify(merged.availableWebTools);
    if (
      !wasConnected ||
      prev?.currentModel !== merged.currentModel ||
      prev?.currentThinkingLevel !== merged.currentThinkingLevel ||
      prev?.currentMode !== merged.currentMode ||
      prev?.activeWebTool !== merged.activeWebTool ||
      modelsChanged ||
      thinkingLevelsChanged ||
      modesChanged ||
      webToolsChanged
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
          ? '正在读取页面选项…'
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

  private stageLocalFiles(filePaths: string[]): { files?: StagedJobFile[]; error?: string } {
    const cleaned = filePaths
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter(Boolean);
    if (cleaned.length === 0) {
      return { files: [] };
    }

    const limits = getFileLimits(this.fileLimitsOverride);
    if (cleaned.length > limits.maxFiles) {
      return {
        error: `Too many files (${cleaned.length}). Maximum allowed per request is ${limits.maxFiles}.`,
      };
    }

    const staged: StagedJobFile[] = [];
    let totalBytes = 0;

    for (let i = 0; i < cleaned.length; i++) {
      const rawPath = cleaned[i];
      const resolved = path.resolve(rawPath);
      let stat: fs.Stats;
      try {
        stat = fs.statSync(resolved);
      } catch {
        return { error: `File not found: ${rawPath}` };
      }
      if (!stat.isFile()) {
        return { error: `Path is not a regular file: ${rawPath}` };
      }
      if (stat.size > limits.maxFileBytes) {
        return {
          error: `File "${path.basename(resolved)}" (${formatBytes(stat.size)}) exceeds the ${formatBytes(limits.maxFileBytes)} per-file limit.`,
        };
      }
      totalBytes += stat.size;
      if (totalBytes > limits.maxTotalBytes) {
        return {
          error: `Total attachment size (${formatBytes(totalBytes)}) exceeds the ${formatBytes(limits.maxTotalBytes)} per-request limit.`,
        };
      }

      const name = path.basename(resolved);
      staged.push({
        id: `file_${i}`,
        name,
        mimeType: guessMimeType(name),
        size: stat.size,
        localPath: resolved,
      });
    }

    return { files: staged };
  }

  getStagedFile(jobId: string, fileId: string): StagedJobFile | undefined {
    const list = this.stagedFiles.get(jobId);
    if (!list) return undefined;
    return list.find((item) => item.id === fileId);
  }

  private enqueue(job: BridgeJob, staged?: StagedJobFile[]): Promise<BridgeJobResult> {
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

    if (staged && staged.length > 0) {
      this.stagedFiles.set(job.id, staged);
    }

    return new Promise<BridgeJobResult>((resolve) => {
      const timer = setTimeout(() => {
        const pending = this.activeJobs.get(job.id);
        if (!pending) return;
        this.activeJobs.delete(job.id);
        this.stagedFiles.delete(job.id);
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
    mode?: string;
    webTool?: string;
    files?: string[];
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
    const mode = options.mode?.trim() || undefined;
    const webTool = options.webTool?.trim() || undefined;

    let staged: StagedJobFile[] | undefined;
    if (Array.isArray(options.files) && options.files.length > 0) {
      const stagedRes = this.stageLocalFiles(options.files);
      if (stagedRes.error) {
        return Promise.resolve({
          ok: false,
          error: stagedRes.error,
          durationMs: 0,
        });
      }
      staged = stagedRes.files;
    }

    const isLongRunning =
      (mode ? classifyChatMode(mode) === 'task' : false) ||
      (webTool ? classifyWebTool(webTool) === 'deep-research' : false);
    const defaultTimeout = isLongRunning ? DEFAULT_LONG_ASK_TIMEOUT_MS : DEFAULT_ASK_TIMEOUT_MS;
    const fileMetas: BridgeFileAttachmentMeta[] | undefined =
      staged && staged.length > 0
        ? staged.map(({ id, name, mimeType, size }) => ({ id, name, mimeType, size }))
        : undefined;

    const job: BridgeJob = {
      id: `job_${randomUUID().slice(0, 8)}`,
      type: 'ask',
      prompt,
      newChat: Boolean(options.newChat),
      ...(model ? { model } : {}),
      ...(thinkingLevel ? { thinkingLevel } : {}),
      ...(mode ? { mode } : {}),
      ...(webTool ? { webTool } : {}),
      ...(fileMetas ? { files: fileMetas } : {}),
      timeoutMs: Math.max(5000, options.timeoutMs ?? defaultTimeout),
      createdAt: Date.now(),
    };
    return this.enqueue(job, staged);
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
    this.stagedFiles.delete(jobId);
    this.queue = this.queue.filter((q) => q.id !== jobId);
    if (pending.claimedBy) {
      const tab = this.tabs.get(pending.claimedBy);
      if (tab) {
        const merged = mergeBridgeModelState(tab, {
          currentModel:
            typeof rawResult.currentModel === 'string' ? rawResult.currentModel : undefined,
          availableModels: Array.isArray(rawResult.availableModels)
            ? rawResult.availableModels
            : undefined,
          currentThinkingLevel:
            typeof rawResult.currentThinkingLevel === 'string'
              ? rawResult.currentThinkingLevel
              : undefined,
          availableThinkingLevels: Array.isArray(rawResult.availableThinkingLevels)
            ? rawResult.availableThinkingLevels
            : undefined,
          currentMode:
            typeof rawResult.currentMode === 'string' ? rawResult.currentMode : undefined,
          availableModes: Array.isArray(rawResult.availableModes)
            ? rawResult.availableModes
            : undefined,
          activeWebTool:
            typeof rawResult.activeWebTool === 'string' ? rawResult.activeWebTool : undefined,
          availableWebTools: Array.isArray(rawResult.availableWebTools)
            ? rawResult.availableWebTools
            : undefined,
        });
        this.tabs.set(pending.claimedBy, {
          tabId: tab.tabId,
          url: tab.url,
          title: tab.title,
          streaming: tab.streaming,
          hasDraft: tab.hasDraft,
          ...merged,
          lastSeenAt: Date.now(),
        });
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
      ...(typeof rawResult.currentMode === 'string' && rawResult.currentMode.trim()
        ? { currentMode: rawResult.currentMode.trim() }
        : {}),
      ...(Array.isArray(rawResult.availableModes)
        ? { availableModes: rawResult.availableModes }
        : {}),
      ...(typeof rawResult.modeWarning === 'string' && rawResult.modeWarning.trim()
        ? { modeWarning: rawResult.modeWarning.trim() }
        : {}),
      ...(typeof rawResult.activeWebTool === 'string' && rawResult.activeWebTool.trim()
        ? { activeWebTool: rawResult.activeWebTool.trim() }
        : {}),
      ...(Array.isArray(rawResult.availableWebTools)
        ? { availableWebTools: rawResult.availableWebTools }
        : {}),
      ...(typeof rawResult.webToolWarning === 'string' && rawResult.webToolWarning.trim()
        ? { webToolWarning: rawResult.webToolWarning.trim() }
        : {}),
      ...(Array.isArray(rawResult.uploadedFiles)
        ? {
            uploadedFiles: rawResult.uploadedFiles.filter(
              (f): f is string => typeof f === 'string' && f.trim().length > 0,
            ),
          }
        : {}),
      ...(typeof rawResult.fileWarning === 'string' && rawResult.fileWarning.trim()
        ? { fileWarning: rawResult.fileWarning.trim() }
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
    this.stagedFiles.clear();
    this.queue = [];
    this.tabs.clear();
  }
}
