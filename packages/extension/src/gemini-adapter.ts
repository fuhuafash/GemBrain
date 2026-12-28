import type { BridgeModelOption, BridgeThinkingOption } from '@gemini-mcp/shared';
import { isVisible, SEND_BUTTON_SELECTORS, sleep } from './dom-utils.js';
import {
  GeminiModelMenu,
  MODEL_MENU_BUTTON_SELECTOR,
  type ModelSelectResult,
  type ThinkingSelectResult,
} from './gemini-model-menu.js';
import {
  extractCodeBlocksFromElement,
  extractResponseMarkdown as extractResponseMarkdownFromElement,
  type ExtractedCodeBlock,
} from './response-markdown.js';

export { MODEL_MENU_BUTTON_SELECTOR };
export type { ExtractedCodeBlock, ModelSelectResult, ThinkingSelectResult };

export interface SiteAdapter {
  getInputElement(): HTMLElement | null;
  getDraftText(): string;
  insertText(text: string, mode?: 'replace' | 'append'): boolean;
  submit(): boolean;
  isStreaming(): boolean;
  getResponses(): HTMLElement[];
  extractCodeBlocks(responseEl: HTMLElement): ExtractedCodeBlock[];
  extractResponseMarkdown(responseEl: HTMLElement): string;
  startNewChat(): Promise<boolean>;
  getCurrentModel(): string | undefined;
  getCurrentModelAndThinking(
    knownModels?: BridgeModelOption[],
    knownLevels?: BridgeThinkingOption[],
  ): { model?: string; thinkingLevel?: string };
  readVisibleModelOptions(): BridgeModelOption[];
  readVisibleThinkingLevel(): string | undefined;
  readVisibleThinkingOptions(): BridgeThinkingOption[];
  listModels(): Promise<{
    currentModel?: string;
    availableModels: BridgeModelOption[];
    currentThinkingLevel?: string;
    availableThinkingLevels?: BridgeThinkingOption[];
  }>;
  selectModel(target: string): Promise<ModelSelectResult>;
  selectThinkingLevel(target: string): Promise<ThinkingSelectResult>;
}

const INPUT_SELECTORS = [
  'rich-textarea .ql-editor[contenteditable="true"]',
  'div.ql-editor[contenteditable="true"]',
  'rich-textarea [contenteditable="true"]',
  '[role="textbox"][contenteditable="true"]',
];

const STOP_BUTTON_SELECTORS = [
  'button[aria-label*="Stop" i]:not([disabled])',
  'button[aria-label*="停止"]:not([disabled])',
  'button.stop-button:not([disabled])',
  'button:has(mat-icon[fonticon="stop"]):not([disabled])',
  'button:has(.stop-icon):not([disabled])',
];

const NEW_CHAT_SELECTORS = [
  '[data-test-id="new-chat-button"]',
  '[data-testid="new-chat-button"]',
  '[data-test-id*="new-chat"]',
  '[data-testid*="new-chat"]',
  'button[aria-label*="New chat" i]',
  'button[aria-label*="新对话"]',
  'button[aria-label*="发起新对话"]',
  'a[aria-label*="New chat" i]',
  'a[aria-label*="新对话"]',
  'a[href="/app"]',
];

function appendLinesAsParagraphs(container: HTMLElement, text: string): void {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  for (const line of lines) {
    const p = document.createElement('p');
    if (line.length === 0) {
      p.appendChild(document.createElement('br'));
    } else {
      p.textContent = line;
    }
    container.appendChild(p);
  }
}

export class GeminiWebAdapter implements SiteAdapter {
  private readonly modelMenu = new GeminiModelMenu();

  getInputElement(): HTMLElement | null {
    for (const sel of INPUT_SELECTORS) {
      const el = document.querySelector(sel);
      if (isVisible(el)) return el;
    }
    return null;
  }

  getDraftText(): string {
    const input = this.getInputElement();
    if (!input) return '';
    return (input.innerText || input.textContent || '').replace(/\u200b/g, '').trim();
  }

  insertText(text: string, mode: 'replace' | 'append' = 'append'): boolean {
    const input = this.getInputElement();
    if (!input) return false;

    input.focus();

    const current = this.getDraftText();
    const shouldAppend = mode === 'append' && current.length > 0;

    if (!shouldAppend) {
      input.textContent = '';
      appendLinesAsParagraphs(input, text);
    } else {
      const spacer = document.createElement('p');
      spacer.appendChild(document.createElement('br'));
      input.appendChild(spacer);
      appendLinesAsParagraphs(input, text);
    }

    input.classList.remove('ql-blank');
    try {
      input.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          cancelable: true,
          inputType: 'insertText',
          data: text,
        }),
      );
    } catch {
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  submit(): boolean {
    for (const sel of SEND_BUTTON_SELECTORS) {
      const candidates = document.querySelectorAll(sel);
      for (const node of candidates) {
        if (!(node instanceof HTMLButtonElement)) continue;
        if (!isVisible(node)) continue;
        const ariaDisabled = node.getAttribute('aria-disabled');
        if (node.disabled || ariaDisabled === 'true') continue;
        node.click();
        return true;
      }
    }

    // Fallback: dispatch Enter on the active editor when the send button selector changes.
    const input = this.getInputElement();
    if (!input) return false;
    input.focus();
    const enterEvent = new KeyboardEvent('keydown', {
      key: 'Enter',
      code: 'Enter',
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(enterEvent);
    return true;
  }

  isStreaming(): boolean {
    // 2026 Gemini Web exposes native turn status on response sections (e.g. data-turn-status="settled").
    const statusNodes = Array.from(
      document.querySelectorAll<HTMLElement>(
        '[data-test-id="model-response"][data-turn-status], [data-testid="model-response"][data-turn-status]',
      ),
    ).filter((el) => el.isConnected);
    if (statusNodes.length > 0) {
      const latestStatus = (statusNodes[statusNodes.length - 1].getAttribute('data-turn-status') ?? '')
        .trim()
        .toLowerCase();
      if (
        latestStatus &&
        latestStatus !== 'settled' &&
        latestStatus !== 'complete' &&
        latestStatus !== 'completed'
      ) {
        return true;
      }
    }

    for (const sel of STOP_BUTTON_SELECTORS) {
      const nodes = document.querySelectorAll(sel);
      for (const node of nodes) {
        if (!isVisible(node)) continue;
        if (node.getAttribute('aria-disabled') === 'true') continue;
        return true;
      }
    }
    return false;
  }

  getResponses(): HTMLElement[] {
    const groups = [
      'section[data-test-id="model-response"], [data-test-id="model-response"], [data-testid="model-response"]',
      '[data-model-response-turn-id]',
      'model-response',
      'message-content',
      '.model-response-text, .response-content',
    ];
    for (const sel of groups) {
      const els = Array.from(document.querySelectorAll<HTMLElement>(sel)).filter(
        (el) => el.isConnected,
      );
      if (els.length > 0) return els;
    }
    return [];
  }

  extractCodeBlocks(responseEl: HTMLElement): ExtractedCodeBlock[] {
    return extractCodeBlocksFromElement(responseEl);
  }

  extractResponseMarkdown(responseEl: HTMLElement): string {
    return extractResponseMarkdownFromElement(responseEl);
  }

  async startNewChat(): Promise<boolean> {
    if (
      this.getResponses().length === 0 &&
      this.getDraftText().length === 0 &&
      this.getInputElement()
    ) {
      return true;
    }

    let clicked = false;
    for (const sel of NEW_CHAT_SELECTORS) {
      const el = document.querySelector(sel);
      if (isVisible(el)) {
        el.click();
        clicked = true;
        break;
      }
    }
    if (!clicked) {
      return false;
    }

    const deadline = Date.now() + 3500;
    while (Date.now() < deadline) {
      await sleep(150);
      if (this.getInputElement() && this.getResponses().length === 0) {
        return true;
      }
    }
    return Boolean(this.getInputElement());
  }

  getCurrentModelAndThinking(
    knownModels?: BridgeModelOption[],
    knownLevels?: BridgeThinkingOption[],
  ): { model?: string; thinkingLevel?: string } {
    return this.modelMenu.getCurrentModelAndThinking(knownModels, knownLevels);
  }

  getCurrentModel(): string | undefined {
    return this.modelMenu.getCurrentModel();
  }

  readVisibleModelOptions(): BridgeModelOption[] {
    return this.modelMenu.readVisibleModelOptions();
  }

  readVisibleThinkingLevel(): string | undefined {
    return this.modelMenu.readVisibleThinkingLevel();
  }

  readVisibleThinkingOptions(): BridgeThinkingOption[] {
    return this.modelMenu.readVisibleThinkingOptions();
  }

  listModels(): Promise<{
    currentModel?: string;
    availableModels: BridgeModelOption[];
    currentThinkingLevel?: string;
    availableThinkingLevels?: BridgeThinkingOption[];
  }> {
    return this.modelMenu.listModels();
  }

  selectModel(target: string): Promise<ModelSelectResult> {
    return this.modelMenu.selectModel(target);
  }

  selectThinkingLevel(target: string): Promise<ThinkingSelectResult> {
    return this.modelMenu.selectThinkingLevel(target);
  }
}
