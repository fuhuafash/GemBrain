import type { BridgeModelOption } from '@gemini-mcp/shared';

export interface ExtractedCodeBlock {
  /** DOM element to mount the tool pill immediately after. */
  element: HTMLElement;
  /** Detected code fence language (empty string if absent). */
  lang: string;
  /** Raw code text inside the block. */
  code: string;
}

export interface ModelSelectResult {
  ok: boolean;
  switched: boolean;
  currentModel?: string;
  availableModels?: BridgeModelOption[];
  reason?: string;
}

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
  readVisibleModelOptions(): BridgeModelOption[];
  listModels(): Promise<{ currentModel?: string; availableModels: BridgeModelOption[] }>;
  selectModel(target: string): Promise<ModelSelectResult>;
}

const INPUT_SELECTORS = [
  'rich-textarea .ql-editor[contenteditable="true"]',
  'div.ql-editor[contenteditable="true"]',
  'rich-textarea [contenteditable="true"]',
  '[role="textbox"][contenteditable="true"]',
];

const SEND_BUTTON_SELECTORS = [
  'button.send-button',
  'button[data-test-id="send-button"]',
  'button[data-testid="send-button"]',
  'button[aria-label*="Send" i]',
  'button[aria-label*="发送"]',
  'button[aria-label*="提交"]',
  'div[class*="send-button"] button',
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

export const MODEL_MENU_BUTTON_SELECTOR =
  '[data-test-id="bard-mode-menu-button"], [data-testid="bard-mode-menu-button"]';

const MODEL_OPTION_SELECTOR_GROUPS = [
  '[data-test-id^="bard-mode-option-"], [data-testid^="bard-mode-option-"]',
  '[role="menu"] [role="menuitemradio"], [role="listbox"] [role="menuitemradio"], [role="listbox"] [role="option"]',
];

const ICON_LIGATURE_TOKENS = new Set([
  'check_small',
  'check',
  'keyboard_arrow_down',
  'keyboard_arrow_right',
  'expand_more',
  'arrow_drop_down',
  'lock',
  'auto_awesome',
]);

const PROMO_BADGE_TOKENS = new Set(['新', 'new', 'beta']);

function extractCleanSegments(root: HTMLElement): string[] {
  const segments: string[] = [];
  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (!text) return;
      if (ICON_LIGATURE_TOKENS.has(text.toLowerCase())) return;
      segments.push(text);
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    if (node.getAttribute('aria-hidden') === 'true') return;
    const tag = node.tagName.toUpperCase();
    if (tag === 'MAT-ICON' || tag === 'SVG' || tag === 'STYLE' || tag === 'SCRIPT') return;
    const cls = typeof node.className === 'string' ? node.className : '';
    if (/material-symbols|material-icons|google-symbols/i.test(cls)) return;
    for (const child of node.childNodes) {
      walk(child);
    }
  };
  walk(root);
  return segments;
}

function getVisibleModelOptionElements(): HTMLElement[] {
  for (const sel of MODEL_OPTION_SELECTOR_GROUPS) {
    const els = Array.from(document.querySelectorAll<HTMLElement>(sel)).filter((el) =>
      isVisible(el),
    );
    if (els.length > 0) return els;
  }
  return [];
}

function parseModelOption(el: HTMLElement, currentModel?: string): BridgeModelOption {
  const id = el.getAttribute('data-test-id') || el.getAttribute('data-testid') || undefined;
  const selected =
    el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-selected') === 'true';
  const disabled = el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true';

  const rawSegments = extractCleanSegments(el);
  const candidates = rawSegments.filter((seg) => !PROMO_BADGE_TOKENS.has(seg.toLowerCase()));

  let name = '';
  let nameIndex = -1;

  if (candidates.length === 0) {
    name = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim() || id || 'Unknown';
  } else if (selected && currentModel) {
    const matchIdx = candidates.findIndex(
      (seg) => seg.toLowerCase() === currentModel.toLowerCase(),
    );
    if (matchIdx >= 0) {
      nameIndex = matchIdx;
      name = candidates[matchIdx];
    }
  }

  if (!name && candidates.length >= 2) {
    const firstHasCjk = /[\u4e00-\u9fff]/.test(candidates[0]);
    if (firstHasCjk) {
      const latinIdx = candidates.findIndex(
        (seg, idx) => idx > 0 && /^[A-Za-z0-9 ._-]+$/.test(seg),
      );
      if (latinIdx >= 0) {
        nameIndex = latinIdx;
        name = candidates[latinIdx];
      }
    }
    if (!name) {
      const last = candidates[candidates.length - 1];
      if (candidates[0].includes(' ') && last.length <= 24 && !last.includes(' ')) {
        nameIndex = candidates.length - 1;
        name = last;
      }
    }
  }

  if (!name) {
    nameIndex = 0;
    name = candidates[0];
  }

  const descParts = candidates.filter((_, idx) => idx !== nameIndex);
  const description = descParts.join(' ').trim() || undefined;

  return {
    ...(id ? { id } : {}),
    name,
    ...(description ? { description } : {}),
    selected,
    disabled,
  };
}

function isVisible(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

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

function readLangFromClass(el: Element | null): string {
  if (!el) return '';
  const match = /(?:^|\s)(?:language|lang)-([a-zA-Z0-9_-]+)/.exec(el.className || '');
  return match ? match[1] : '';
}

function readLangFromHeader(codeBlockEl: HTMLElement): string {
  const headerSelectors = [
    '.code-block-decoration span',
    '.code-block-decoration',
    '[class*="header"] span',
    '[class*="language"]',
  ];

  for (const sel of headerSelectors) {
    const candidate = codeBlockEl.querySelector(sel);
    if (!candidate) continue;
    const text = (candidate.textContent ?? '').trim().toLowerCase();
    if (text && text.length <= 24 && /^[a-z0-9_-]+$/i.test(text) && text !== 'code') {
      return text;
    }
  }
  return '';
}

function nodeToMarkdown(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent ?? '';
  }
  if (!(node instanceof HTMLElement)) {
    return '';
  }

  // Skip injected GemBridge UI cards, thinking blocks, and non-content elements.
  if (
    node.hasAttribute('data-gemini-mcp-card') ||
    node.id === 'gemini-mcp-root' ||
    node.tagName === 'MODEL-THOUGHTS' ||
    node.getAttribute('data-test-id') === 'thoughts-content' ||
    node.getAttribute('data-testid') === 'thoughts-content' ||
    node.tagName === 'BUTTON' ||
    node.tagName === 'STYLE' ||
    node.tagName === 'SCRIPT' ||
    node.tagName === 'SVG'
  ) {
    return '';
  }

  const tag = node.tagName.toLowerCase();

  if (tag === 'code-block') {
    const codeEl = node.querySelector('pre code, code');
    const code = (codeEl?.textContent ?? '').replace(/\n$/, '');
    const lang =
      readLangFromClass(codeEl) ||
      readLangFromClass(node.querySelector('pre')) ||
      readLangFromHeader(node);
    return `\n\n\`\`\`${lang}\n${code}\n\`\`\`\n\n`;
  }

  if (tag === 'pre') {
    const codeEl = node.querySelector('code');
    const code = ((codeEl ?? node).textContent ?? '').replace(/\n$/, '');
    const lang = readLangFromClass(codeEl) || readLangFromClass(node);
    return `\n\n\`\`\`${lang}\n${code}\n\`\`\`\n\n`;
  }

  if (tag === 'code') {
    const text = node.textContent ?? '';
    return text.includes('\n') ? `\`\`\`\n${text}\n\`\`\`` : `\`${text}\``;
  }

  if (tag === 'br') return '\n';

  if (tag === 'strong' || tag === 'b') {
    return `**${childrenToMarkdown(node)}**`;
  }
  if (tag === 'em' || tag === 'i') {
    return `*${childrenToMarkdown(node)}*`;
  }
  if (tag === 'a') {
    const href = node.getAttribute('href') ?? '';
    const label = childrenToMarkdown(node).trim();
    return href && label ? `[${label}](${href})` : label;
  }

  if (/^h[1-6]$/.test(tag)) {
    const level = Number(tag[1]);
    return `\n\n${'#'.repeat(level)} ${childrenToMarkdown(node).trim()}\n\n`;
  }

  if (tag === 'blockquote') {
    const inner = childrenToMarkdown(node)
      .trim()
      .split('\n')
      .map((line) => `> ${line}`)
      .join('\n');
    return `\n\n${inner}\n\n`;
  }

  if (tag === 'ul') {
    const items = Array.from(node.children)
      .filter((c): c is HTMLElement => c instanceof HTMLElement && c.tagName.toLowerCase() === 'li')
      .map((li) => `- ${childrenToMarkdown(li).trim()}`)
      .join('\n');
    return `\n\n${items}\n\n`;
  }

  if (tag === 'ol') {
    const items = Array.from(node.children)
      .filter((c): c is HTMLElement => c instanceof HTMLElement && c.tagName.toLowerCase() === 'li')
      .map((li, i) => `${i + 1}. ${childrenToMarkdown(li).trim()}`)
      .join('\n');
    return `\n\n${items}\n\n`;
  }

  if (tag === 'p' || tag === 'div' || tag === 'section' || tag === 'article') {
    const inner = childrenToMarkdown(node);
    if (!inner.trim()) return '';
    return tag === 'p' ? `\n\n${inner.trim()}\n\n` : inner;
  }

  if (tag === 'table') {
    const rows = Array.from(node.querySelectorAll('tr')).filter(
      (tr): tr is HTMLTableRowElement => tr instanceof HTMLTableRowElement,
    );
    if (rows.length === 0) return '';
    const matrix = rows.map((tr) =>
      Array.from(tr.querySelectorAll('th, td')).map((cell) =>
        childrenToMarkdown(cell as HTMLElement)
          .replace(/\s+/g, ' ')
          .replace(/\|/g, '\\|')
          .trim(),
      ),
    );
    const colCount = Math.max(...matrix.map((r) => r.length), 0);
    if (colCount === 0) return '';
    const padRow = (r: string[]) => {
      const copy = r.slice();
      while (copy.length < colCount) copy.push('');
      return `| ${copy.join(' | ')} |`;
    };
    const header = padRow(matrix[0]);
    const separator = `| ${Array(colCount).fill('---').join(' | ')} |`;
    const body = matrix.slice(1).map(padRow);
    return `\n\n${[header, separator, ...body].join('\n')}\n\n`;
  }

  if (tag === 'hr') return '\n\n---\n\n';

  return childrenToMarkdown(node);
}

function childrenToMarkdown(el: HTMLElement): string {
  let out = '';
  for (const child of el.childNodes) {
    out += nodeToMarkdown(child);
  }
  return out;
}

export class GeminiWebAdapter implements SiteAdapter {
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
      if (latestStatus && latestStatus !== 'settled' && latestStatus !== 'complete' && latestStatus !== 'completed') {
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
    const results: ExtractedCodeBlock[] = [];
    const seen = new Set<HTMLElement>();

    const codeBlocks = responseEl.querySelectorAll<HTMLElement>('code-block');
    for (const cb of codeBlocks) {
      const codeEl = cb.querySelector('pre code, code');
      if (!codeEl) continue;
      const code = codeEl.textContent ?? '';
      const lang =
        readLangFromClass(codeEl) ||
        readLangFromClass(cb.querySelector('pre')) ||
        readLangFromHeader(cb);
      results.push({ element: cb, lang, code });
      seen.add(cb);
    }

    const preBlocks = responseEl.querySelectorAll<HTMLElement>('pre');
    for (const pre of preBlocks) {
      if (pre.closest('code-block')) continue;
      if (seen.has(pre)) continue;
      const codeEl = pre.querySelector('code');
      const code = (codeEl ?? pre).textContent ?? '';
      const lang = readLangFromClass(codeEl) || readLangFromClass(pre);
      results.push({ element: pre, lang, code });
      seen.add(pre);
    }

    return results;
  }

  extractResponseMarkdown(responseEl: HTMLElement): string {
    const hasText = (el: HTMLElement | null | undefined): el is HTMLElement =>
      Boolean(el && (el.textContent ?? '').trim().length > 0);
    const notThought = (el: HTMLElement): boolean =>
      !el.closest('model-thoughts, [data-test-id="thoughts-content"], [data-testid="thoughts-content"]');

    const contentMarkdown = Array.from(
      responseEl.querySelectorAll<HTMLElement>('message-content .markdown'),
    ).find((el) => notThought(el) && hasText(el));
    const contentRoot = Array.from(
      responseEl.querySelectorAll<HTMLElement>('message-content'),
    ).find((el) => notThought(el) && hasText(el));
    const turnRoot = Array.from(
      responseEl.querySelectorAll<HTMLElement>('[data-model-response-turn-id]'),
    ).find((el) => notThought(el) && hasText(el));
    const nonThoughtMarkdown = Array.from(
      responseEl.querySelectorAll<HTMLElement>('.markdown'),
    ).find((el) => notThought(el) && hasText(el));
    const root = contentMarkdown || contentRoot || turnRoot || nonThoughtMarkdown || responseEl;

    const md = childrenToMarkdown(root)
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    if (md) return md;
    return (root.innerText || root.textContent || '').trim();
  }

  async startNewChat(): Promise<boolean> {
    if (this.getResponses().length === 0 && this.getDraftText().length === 0 && this.getInputElement()) {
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
      await new Promise((r) => window.setTimeout(r, 150));
      if (this.getInputElement() && this.getResponses().length === 0) {
        return true;
      }
    }
    return Boolean(this.getInputElement());
  }

  private getModelMenuButton(): HTMLElement | null {
    const candidates = document.querySelectorAll(MODEL_MENU_BUTTON_SELECTOR);
    for (const el of candidates) {
      if (isVisible(el)) return el;
    }
    return null;
  }

  getCurrentModel(): string | undefined {
    const btn = this.getModelMenuButton();
    if (!btn) return undefined;
    const aria = (btn.getAttribute('aria-label') ?? '').trim();
    if (aria) {
      const colonIdx = Math.max(aria.lastIndexOf('：'), aria.lastIndexOf(':'));
      if (colonIdx >= 0) {
        const extracted = aria.slice(colonIdx + 1).trim();
        if (extracted) return extracted;
      }
    }
    const label = extractCleanSegments(btn).join(' ').trim();
    return label || undefined;
  }

  readVisibleModelOptions(): BridgeModelOption[] {
    const currentModel = this.getCurrentModel();
    return getVisibleModelOptionElements().map((el) => parseModelOption(el, currentModel));
  }

  private async openModelMenu(): Promise<{
    btn: HTMLElement | null;
    elements: HTMLElement[];
    openedByUs: boolean;
  }> {
    const existing = getVisibleModelOptionElements();
    if (existing.length > 0) {
      return { btn: this.getModelMenuButton(), elements: existing, openedByUs: false };
    }
    const btn = this.getModelMenuButton();
    if (!btn) {
      return { btn: null, elements: [], openedByUs: false };
    }
    btn.click();
    const deadline = Date.now() + 1200;
    while (Date.now() < deadline) {
      await new Promise((r) => window.setTimeout(r, 80));
      const els = getVisibleModelOptionElements();
      if (els.length > 0) {
        return { btn, elements: els, openedByUs: true };
      }
    }
    return { btn, elements: getVisibleModelOptionElements(), openedByUs: true };
  }

  private async closeModelMenu(btn: HTMLElement | null): Promise<void> {
    const escInit: KeyboardEventInit = { key: 'Escape', code: 'Escape', bubbles: true };
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', escInit));
    }
    document.dispatchEvent(new KeyboardEvent('keydown', escInit));
    await new Promise((r) => window.setTimeout(r, 120));
    if (getVisibleModelOptionElements().length > 0 && btn && isVisible(btn)) {
      btn.click();
      await new Promise((r) => window.setTimeout(r, 100));
    }
  }

  async listModels(): Promise<{ currentModel?: string; availableModels: BridgeModelOption[] }> {
    const beforeCurrent = this.getCurrentModel();
    const { btn, elements, openedByUs } = await this.openModelMenu();
    const availableModels = elements.map((el) => parseModelOption(el, beforeCurrent));
    if (openedByUs) {
      await this.closeModelMenu(btn);
    }
    return {
      currentModel: this.getCurrentModel() || beforeCurrent,
      availableModels,
    };
  }

  async selectModel(target: string): Promise<ModelSelectResult> {
    const normalized = target.trim();
    const beforeCurrent = this.getCurrentModel();
    if (!normalized) {
      return { ok: true, switched: false, currentModel: beforeCurrent };
    }
    const lowerTarget = normalized.toLowerCase();
    if (beforeCurrent && beforeCurrent.toLowerCase() === lowerTarget) {
      return { ok: true, switched: false, currentModel: beforeCurrent };
    }

    const { btn, elements, openedByUs } = await this.openModelMenu();
    if (elements.length === 0) {
      if (openedByUs) await this.closeModelMenu(btn);
      return {
        ok: false,
        switched: false,
        currentModel: beforeCurrent,
        reason: '未找到模型菜单',
      };
    }

    const availableModels = elements.map((el) => parseModelOption(el, beforeCurrent));
    const findIndex = (): number => {
      let idx = availableModels.findIndex((opt) => opt.id?.toLowerCase() === lowerTarget);
      if (idx >= 0) return idx;
      idx = availableModels.findIndex((opt) => opt.name.toLowerCase() === lowerTarget);
      if (idx >= 0) return idx;
      idx = availableModels.findIndex((opt) => {
        const lowerName = opt.name.toLowerCase();
        return lowerName.includes(lowerTarget) || lowerTarget.includes(lowerName);
      });
      if (idx >= 0) return idx;
      return availableModels.findIndex((opt) =>
        Boolean(opt.description && opt.description.toLowerCase().includes(lowerTarget)),
      );
    };

    const matchIdx = findIndex();
    if (matchIdx < 0) {
      await this.closeModelMenu(btn);
      return {
        ok: false,
        switched: false,
        currentModel: this.getCurrentModel() || beforeCurrent,
        availableModels,
        reason: '未找到匹配的模型',
      };
    }

    const matchedOpt = availableModels[matchIdx];
    const matchedEl = elements[matchIdx];
    if (matchedOpt.selected) {
      await this.closeModelMenu(btn);
      return {
        ok: true,
        switched: false,
        currentModel: this.getCurrentModel() || matchedOpt.name,
        availableModels,
      };
    }
    if (matchedOpt.disabled) {
      await this.closeModelMenu(btn);
      return {
        ok: false,
        switched: false,
        currentModel: this.getCurrentModel() || beforeCurrent,
        availableModels,
        reason: '目标模型当前不可用',
      };
    }

    matchedEl.click();
    const deadline = Date.now() + 1500;
    while (Date.now() < deadline) {
      await new Promise((r) => window.setTimeout(r, 100));
      const nowCurrent = this.getCurrentModel();
      const menuClosed = getVisibleModelOptionElements().length === 0;
      if (
        menuClosed &&
        (!beforeCurrent || nowCurrent !== beforeCurrent || matchedOpt.name.toLowerCase() === nowCurrent?.toLowerCase())
      ) {
        break;
      }
    }

    const finalCurrent = this.getCurrentModel() || matchedOpt.name;
    const updatedModels = availableModels.map((opt, idx) => ({
      ...opt,
      selected: idx === matchIdx,
    }));
    return {
      ok: true,
      switched: true,
      currentModel: finalCurrent,
      availableModels: updatedModels,
    };
  }
}
