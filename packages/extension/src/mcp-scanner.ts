import {
  formatBatchToolResults,
  parseToolCallBlock,
  type ParsedToolCall,
  type ToolCallResult,
} from '@gemini-mcp/shared';
import { SEND_BUTTON_SELECTOR } from './dom-utils.js';
import type { SiteAdapter } from './gemini-adapter.js';
import type { ExtensionSettings } from './storage.js';
import { ToolCard, type CardState, type ToolCardCallbacks } from './tool-card.js';

const SCAN_DEBOUNCE_MS = 350;
const STABILITY_MS = 600;
const USER_SUBMIT_GRACE_MS = 5000;
const HISTORY_HYDRATION_MS = 2000;

export interface ToolCardLike {
  readonly host: HTMLElement;
  getState(): CardState;
  execute(): Promise<ToolCallResult>;
  refreshMode(): void;
  dispose(): void;
}

export interface McpScannerOptions {
  adapter: Pick<
    SiteAdapter,
    'getInputElement' | 'getDraftText' | 'isStreaming' | 'getResponses' | 'extractCodeBlocks'
  >;
  getSettings: () => ExtensionSettings;
  isBridgeJobActive: () => boolean;
  executeToolCall: (call: ParsedToolCall) => Promise<ToolCallResult>;
  insertResultText: (text: string, submitAfter: boolean) => boolean;
  showToast: (message: string, durationMs?: number) => void;
  createCard?: (
    call: ParsedToolCall,
    callbacks: ToolCardCallbacks,
    isLive: boolean,
  ) => ToolCardLike;
  doc?: Pick<Document, 'addEventListener' | 'body'>;
  getUrl?: () => string;
  now?: () => number;
  setTimeoutFn?: (cb: () => void, ms: number) => number;
  clearTimeoutFn?: (id: number) => void;
  createObserver?: (cb: () => void) => Pick<MutationObserver, 'observe' | 'disconnect'>;
}

export class McpScanner {
  private readonly options: McpScannerOptions;
  private readonly createCard: (
    call: ParsedToolCall,
    callbacks: ToolCardCallbacks,
    isLive: boolean,
  ) => ToolCardLike;
  private readonly doc: Pick<Document, 'addEventListener' | 'body'>;
  private readonly getUrl: () => string;
  private readonly now: () => number;
  private readonly setTimeoutFn: (cb: () => void, ms: number) => number;
  private readonly clearTimeoutFn: (id: number) => void;
  private readonly createObserver: (
    cb: () => void,
  ) => Pick<MutationObserver, 'observe' | 'disconnect'>;

  private readonly historicalResponses = new WeakSet<HTMLElement>();
  private readonly autoExecutedResponses = new WeakSet<HTMLElement>();
  private readonly bridgeResponses = new WeakSet<HTMLElement>();
  private readonly mountedCards = new WeakMap<HTMLElement, Map<string, ToolCardLike>>();
  private readonly responseCards = new WeakMap<HTMLElement, ToolCardLike[]>();
  private readonly allCards = new Set<ToolCardLike>();
  private readonly collapsedBlocks = new Map<
    HTMLElement,
    { hidden: boolean; prevDisplay: string }
  >();
  private readonly responseTextTracker = new WeakMap<
    HTMLElement,
    { text: string; stableSince: number }
  >();

  private abortController = new AbortController();
  private observer: Pick<MutationObserver, 'observe' | 'disconnect'> | null = null;
  private scanTimer: number | null = null;
  private stabilityTimer: number | null = null;
  private lastUrl = '';
  private historyHydrationUntil = 0;
  private lastUserSubmitAt = 0;
  private started = false;
  private disposed = false;

  constructor(options: McpScannerOptions) {
    this.options = options;
    this.createCard =
      options.createCard ??
      ((call, callbacks, isLive) => new ToolCard(call, callbacks, isLive));
    this.doc = options.doc ?? document;
    this.getUrl = options.getUrl ?? (() => window.location.href);
    this.now = options.now ?? (() => Date.now());
    this.setTimeoutFn = options.setTimeoutFn ?? ((cb, ms) => window.setTimeout(cb, ms));
    this.clearTimeoutFn = options.clearTimeoutFn ?? ((id) => window.clearTimeout(id));
    this.createObserver =
      options.createObserver ?? ((cb) => new MutationObserver(() => cb()));
    this.lastUrl = this.getUrl();
  }

  start(): void {
    if (this.started || this.disposed) return;
    this.started = true;

    // Protect pre-existing responses on initial load from auto-execution.
    for (const el of this.options.adapter.getResponses()) {
      this.historicalResponses.add(el);
    }

    const { signal } = this.abortController;

    // Track real user submissions so SPA switches to old chats never replay tool calls.
    this.doc.addEventListener(
      'click',
      (ev) => {
        if (this.disposed || this.options.isBridgeJobActive() || !ev.isTrusted) return;
        const target = ev.target as { closest?: (sel: string) => Element | null } | null;
        if (!target || typeof target.closest !== 'function') return;
        if (target.closest(SEND_BUTTON_SELECTOR)) {
          this.lastUserSubmitAt = this.now();
        }
      },
      { capture: true, signal },
    );

    this.doc.addEventListener(
      'keydown',
      (ev) => {
        if (this.disposed || this.options.isBridgeJobActive() || !ev.isTrusted) return;
        const keyEv = ev as KeyboardEvent;
        if (keyEv.key === 'Enter' && !keyEv.shiftKey && !keyEv.isComposing) {
          const input = this.options.adapter.getInputElement();
          if (input && keyEv.target && input.contains(keyEv.target as Node)) {
            this.lastUserSubmitAt = this.now();
          }
        }
      },
      { capture: true, signal },
    );

    this.observer = this.createObserver(() => {
      if (this.disposed || this.scanTimer !== null) return;
      this.scanTimer = this.setTimeoutFn(() => {
        this.scanTimer = null;
        this.scanResponses();
      }, SCAN_DEBOUNCE_MS);
    });

    if (this.doc.body) {
      this.observer.observe(this.doc.body, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    }

    this.scanResponses();
  }

  /**
   * Unconditionally protects a response element (e.g. an Antigravity bridge reply)
   * from ever being auto-executed or having its mcp-call blocks collapsed/hidden
   * from extractResponseMarkdown().
   */
  protectResponse(el: HTMLElement): void {
    this.historicalResponses.add(el);
    this.autoExecutedResponses.add(el);
    this.bridgeResponses.add(el);
    for (const [blockEl] of this.collapsedBlocks.entries()) {
      if (el.contains(blockEl)) {
        this.setBlockHidden(blockEl, false);
        this.collapsedBlocks.delete(blockEl);
      }
    }
  }

  applyCollapsePreference(): void {
    const collapse = this.options.getSettings().collapseCodeBlocks;
    for (const [el] of this.collapsedBlocks.entries()) {
      this.setBlockHidden(el, collapse);
    }
  }

  refreshCardsMode(): void {
    for (const card of this.allCards) {
      card.refreshMode();
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.abortController.abort();
    if (this.scanTimer !== null) {
      this.clearTimeoutFn(this.scanTimer);
      this.scanTimer = null;
    }
    if (this.stabilityTimer !== null) {
      this.clearTimeoutFn(this.stabilityTimer);
      this.stabilityTimer = null;
    }
    this.observer?.disconnect();
    this.observer = null;
    for (const card of this.allCards) {
      card.dispose();
    }
    this.allCards.clear();
  }

  private setBlockHidden(el: HTMLElement, hide: boolean): void {
    const existing = this.collapsedBlocks.get(el);
    if (hide) {
      if (!existing) {
        this.collapsedBlocks.set(el, { hidden: true, prevDisplay: el.style.display });
      } else {
        existing.hidden = true;
      }
      el.style.display = 'none';
    } else if (existing) {
      el.style.display = existing.prevDisplay;
      existing.hidden = false;
    }
  }

  private scheduleAutoCheck(): void {
    if (this.disposed || this.stabilityTimer !== null) return;
    this.stabilityTimer = this.setTimeoutFn(() => {
      this.stabilityTimer = null;
      this.scanResponses();
    }, STABILITY_MS);
  }

  private async runAutoBatch(responseEl: HTMLElement, cards: ToolCardLike[]): Promise<void> {
    const pending = cards.filter((c) => c.getState() === 'ready');
    if (pending.length === 0) return;

    this.autoExecutedResponses.add(responseEl);
    this.options.showToast(`正在自动执行 ${pending.length} 个工具…`, 0);

    const results = await Promise.all(pending.map((card) => card.execute()));
    if (this.disposed) return;
    const combined = formatBatchToolResults(results, this.options.getSettings().maxOutputChars);

    if (this.options.adapter.getDraftText().length > 0) {
      this.options.showToast('输入框有草稿，已跳过自动回填', 5000);
      return;
    }

    this.options.insertResultText(combined, true);
  }

  scanResponses(): void {
    if (this.disposed) return;
    const now = this.now();
    const bridgeActive = this.options.isBridgeJobActive();

    // Detect SPA route changes to avoid auto-executing loaded history turns.
    const currentUrl = this.getUrl();
    if (currentUrl !== this.lastUrl) {
      this.lastUrl = currentUrl;
      if (!bridgeActive && now - this.lastUserSubmitAt > USER_SUBMIT_GRACE_MS) {
        this.historyHydrationUntil = now + HISTORY_HYDRATION_MS;
      }
    }

    // Prune detached DOM references in long-running SPA sessions.
    for (const card of this.allCards) {
      if (!card.host.isConnected) {
        card.dispose();
        this.allCards.delete(card);
      }
    }
    for (const el of this.collapsedBlocks.keys()) {
      if (!el.isConnected) {
        this.collapsedBlocks.delete(el);
      }
    }

    const settings = this.options.getSettings();
    const hydratingHistory = now < this.historyHydrationUntil;
    const streaming = this.options.adapter.isStreaming();
    const responses = this.options.adapter.getResponses();

    for (const responseEl of responses) {
      if (hydratingHistory) {
        this.historicalResponses.add(responseEl);
      }

      // Skip collapsing/mounting ToolCards on Antigravity bridge replies so example mcp-call
      // blocks stay visible for extractResponseMarkdown() and never clutter or execute.
      if (
        this.bridgeResponses.has(responseEl) ||
        (bridgeActive && !this.historicalResponses.has(responseEl))
      ) {
        continue;
      }

      const blocks = this.options.adapter.extractCodeBlocks(responseEl);
      let cardsInResponse = this.responseCards.get(responseEl);
      if (!cardsInResponse) {
        cardsInResponse = [];
        this.responseCards.set(responseEl, cardsInResponse);
      }

      for (const block of blocks) {
        const calls = parseToolCallBlock(block.lang, block.code);
        if (calls.length === 0) continue;

        if (!this.collapsedBlocks.has(block.element)) {
          this.setBlockHidden(block.element, settings.collapseCodeBlocks);
        }

        let blockMap = this.mountedCards.get(block.element);
        if (!blockMap) {
          blockMap = new Map<string, ToolCardLike>();
          this.mountedCards.set(block.element, blockMap);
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

          const card = this.createCard(
            call,
            {
              onExecute: this.options.executeToolCall,
              onInsertResult: (text, submitAfter) => {
                this.options.insertResultText(text, submitAfter);
              },
              getMaxOutputChars: () => this.options.getSettings().maxOutputChars,
              getAutomationMode: () => this.options.getSettings().automationMode,
              isSourceVisible: () => !(this.collapsedBlocks.get(block.element)?.hidden ?? false),
              onToggleSource: (visible) => this.setBlockHidden(block.element, !visible),
            },
            !hydratingHistory && !this.historicalResponses.has(responseEl),
          );

          anchorParent.insertBefore(card.host, insertAfter.nextSibling);
          insertAfter = card.host;
          blockMap.set(dedupeKey, card);
          cardsInResponse.push(card);
          this.allCards.add(card);
        }
      }

      if (
        settings.automationMode !== 'auto' ||
        bridgeActive ||
        streaming ||
        this.historicalResponses.has(responseEl) ||
        this.autoExecutedResponses.has(responseEl) ||
        cardsInResponse.length === 0
      ) {
        continue;
      }

      const textSnapshot = responseEl.textContent ?? '';
      const tracked = this.responseTextTracker.get(responseEl);
      if (!tracked || tracked.text !== textSnapshot) {
        this.responseTextTracker.set(responseEl, { text: textSnapshot, stableSince: now });
        this.scheduleAutoCheck();
        continue;
      }

      if (now - tracked.stableSince < STABILITY_MS) {
        this.scheduleAutoCheck();
        continue;
      }

      void this.runAutoBatch(responseEl, cardsInResponse);
    }
  }
}
