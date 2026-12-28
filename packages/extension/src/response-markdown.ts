export interface ExtractedCodeBlock {
  /** DOM element to mount the tool pill immediately after. */
  element: HTMLElement;
  /** Detected code fence language (empty string if absent). */
  lang: string;
  /** Raw code text inside the block. */
  code: string;
}

const NODE_TYPE_ELEMENT = 1;
const NODE_TYPE_TEXT = 3;

const IGNORED_TAG_NAMES = new Set([
  'MODEL-THOUGHTS',
  'BUTTON',
  'STYLE',
  'SCRIPT',
  'SVG',
  'NOSCRIPT',
]);

const IGNORED_TEST_IDS = new Set([
  'ice-code-block',
  'thoughts-content',
  'thoughts-container',
  'thought-header',
  'toggle-code-button',
  'code-execution',
  'code-execution-block',
]);

const IGNORED_TEST_ID_SUBSTRINGS = [
  'thoughts',
  'thinking-',
  'thought-',
  'ice-code',
  'code-execution',
];

const UI_LABEL_STOPWORDS = new Set([
  'code',
  'copy',
  'copy code',
  '复制',
  '复制代码',
  '下载代码',
  '显示代码',
  '隐藏代码',
  '代码',
  '代码输出',
  'code output',
  'output',
  'run',
]);

const OUTPUT_LABELS = new Set(['代码输出', 'code output', 'output']);

const LANGUAGE_ALIASES = new Map<string, string>([
  ['c++', 'cpp'],
  ['c#', 'csharp'],
  ['f#', 'fsharp'],
  ['objective-c', 'objectivec'],
  ['plain text', 'text'],
  ['plaintext', 'text'],
  ['shell', 'sh'],
]);

const EXPLICIT_CODE_BLOCK_SELECTOR =
  'code-block, [data-testid="code-block"], [data-test-id="code-block"]';

const HEADER_LANG_SELECTORS = [
  '[data-suppress-highlight-to-ask] span',
  '.code-block-decoration span',
  '.code-block-decoration',
  '[class*="header"] span',
  '[class*="language"]',
];

const PROSE_BLOCK_SELECTOR = 'p, table, ul, ol, h1, h2, h3, h4, h5, h6, blockquote';
const CODE_WRAPPER_TAGS = new Set(['div', 'figure', 'section']);
const SIMPLE_LANG_RE = /^[a-z0-9][a-z0-9_+-]{0,23}$/i;
const INLINE_HIDDEN_STYLE_RE = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\s*(?:;|$)/i;

function getTestId(el: Element): string {
  const raw = el.getAttribute('data-testid') ?? el.getAttribute('data-test-id') ?? '';
  return raw.trim().toLowerCase();
}

function isElementNode(node: Node): node is Element {
  return node.nodeType === NODE_TYPE_ELEMENT;
}

function isTextNode(node: Node): boolean {
  return node.nodeType === NODE_TYPE_TEXT;
}

function isInlineStyleHidden(el: Element): boolean {
  const styleObj = (el as { style?: { display?: string; visibility?: string } }).style;
  if (styleObj) {
    if (styleObj.display === 'none' || styleObj.visibility === 'hidden') {
      return true;
    }
  }
  const styleAttr = el.getAttribute('style');
  if (styleAttr && INLINE_HIDDEN_STYLE_RE.test(styleAttr)) {
    return true;
  }
  return false;
}

export function normalizeFenceLanguage(raw: string): string {
  const cleaned = raw.trim();
  if (!cleaned) return '';
  const lower = cleaned.toLowerCase();
  if (UI_LABEL_STOPWORDS.has(lower)) return '';
  if (lower === 'mcp-call' || lower === 'mcp-result') return lower;
  const alias = LANGUAGE_ALIASES.get(lower);
  if (alias) return alias;
  if (SIMPLE_LANG_RE.test(lower)) return lower;
  return '';
}

function isOutputLabel(raw: string): boolean {
  return OUTPUT_LABELS.has(raw.trim().toLowerCase());
}

export function isIgnoredResponseNode(node: Element): boolean {
  if (
    node.hasAttribute('data-gemini-mcp-card') ||
    node.id === 'gemini-mcp-root' ||
    node.hasAttribute('hidden') ||
    node.hasAttribute('inert') ||
    node.getAttribute('aria-hidden') === 'true' ||
    node.hasAttribute('data-hide-from-message-actions')
  ) {
    return true;
  }

  const tag = (node.tagName ?? '').toUpperCase();
  if (IGNORED_TAG_NAMES.has(tag)) {
    return true;
  }

  const testId = getTestId(node);
  if (testId) {
    if (IGNORED_TEST_IDS.has(testId)) {
      return true;
    }
    for (const part of IGNORED_TEST_ID_SUBSTRINGS) {
      if (testId.includes(part)) {
        return true;
      }
    }
  }

  if (isInlineStyleHidden(node)) {
    return true;
  }

  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    try {
      const computed = window.getComputedStyle(node);
      if (computed.display === 'none' || computed.visibility === 'hidden') {
        return true;
      }
    } catch {
      // Ignore detached or synthetic DOM nodes.
    }
  }

  return false;
}

function hasIgnoredAncestor(el: Element, boundary: Element): boolean {
  let curr: Element | null = el;
  while (curr && curr !== boundary) {
    if (isIgnoredResponseNode(curr)) {
      return true;
    }
    curr = curr.parentElement;
  }
  return false;
}

function isExplicitCodeBlockContainer(el: Element): boolean {
  const tag = (el.tagName ?? '').toLowerCase();
  return tag === 'code-block' || getTestId(el) === 'code-block';
}

function readLangFromClass(el: Element | null): string {
  if (!el) return '';
  const cls = typeof el.className === 'string' ? el.className : '';
  const match = /(?:^|\s)(?:language|lang)-([a-zA-Z0-9_+-]+)/.exec(cls);
  return match ? normalizeFenceLanguage(match[1]) : '';
}

function collectTextOutsidePre(node: Node, preEl: Element, out: string[]): void {
  if (node === preEl) return;
  if (isTextNode(node)) {
    const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (text) out.push(text);
    return;
  }
  if (!isElementNode(node)) return;
  if (isIgnoredResponseNode(node)) return;
  for (const child of node.childNodes) {
    collectTextOutsidePre(child, preEl, out);
  }
}

function collectFirstLabelBeforePre(
  node: Node,
  preEl: Element,
  state: { done: boolean; label: string },
): void {
  if (state.done) return;
  if (node === preEl) {
    state.done = true;
    return;
  }
  if (isTextNode(node)) {
    const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (text && (normalizeFenceLanguage(text) || isOutputLabel(text))) {
      state.label = text;
      state.done = true;
    }
    return;
  }
  if (!isElementNode(node)) return;
  if (isIgnoredResponseNode(node)) return;
  for (const child of node.childNodes) {
    collectFirstLabelBeforePre(child, preEl, state);
    if (state.done) return;
  }
}

function isStructuralCodeBlockWrapper(el: Element): boolean {
  const tag = (el.tagName ?? '').toLowerCase();
  if (!CODE_WRAPPER_TAGS.has(tag)) return false;

  const pres = el.querySelectorAll('pre');
  if (pres.length !== 1) return false;
  if (el.querySelector(PROSE_BLOCK_SELECTOR)) return false;

  const preEl = pres[0];
  const segments: string[] = [];
  collectTextOutsidePre(el, preEl, segments);
  const combined = segments.join(' ').trim();
  if (!combined || combined.length > 32 || combined.includes('\n')) return false;
  if (segments.length > 1) return false;

  return Boolean(normalizeFenceLanguage(combined) || isOutputLabel(combined));
}

function isCodeBlockContainer(el: Element): boolean {
  return isExplicitCodeBlockContainer(el) || isStructuralCodeBlockWrapper(el);
}

function isInsideButton(el: Element, boundary: Element): boolean {
  let curr: Element | null = el;
  while (curr && curr !== boundary) {
    if ((curr.tagName ?? '').toUpperCase() === 'BUTTON') return true;
    curr = curr.parentElement;
  }
  return false;
}

function readLangFromContainer(container: Element, preEl: Element | null): string {
  for (const sel of HEADER_LANG_SELECTORS) {
    const candidates = container.querySelectorAll(sel);
    for (const candidate of candidates) {
      if (isIgnoredResponseNode(candidate)) continue;
      if (hasIgnoredAncestor(candidate, container)) continue;
      if (isInsideButton(candidate, container)) continue;
      if (preEl && candidate === preEl) continue;
      const lang = normalizeFenceLanguage(candidate.textContent ?? '');
      if (lang) return lang;
    }
  }

  if (preEl) {
    const state = { done: false, label: '' };
    collectFirstLabelBeforePre(container, preEl, state);
    if (state.label) {
      const lang = normalizeFenceLanguage(state.label);
      if (lang) return lang;
      if (isOutputLabel(state.label)) return '';
    }
  }

  const regions = container.querySelectorAll('[role="region"][aria-label]');
  for (const region of regions) {
    const lang = normalizeFenceLanguage(region.getAttribute('aria-label') ?? '');
    if (lang) return lang;
  }

  return normalizeFenceLanguage(container.getAttribute('aria-label') ?? '');
}

function readCodeBlockData(
  container: Element,
  trimTrailingNewline: boolean,
): { lang: string; code: string } | null {
  const preEl = container.querySelector('pre');
  const codeEl =
    container.querySelector('pre code[data-testid="code-content"], pre code, code') ?? preEl;
  if (!codeEl) return null;

  const rawCode = codeEl.textContent ?? '';
  const code = trimTrailingNewline ? rawCode.replace(/\n$/, '') : rawCode;
  const lang =
    readLangFromClass(codeEl) ||
    readLangFromClass(preEl) ||
    readLangFromContainer(container, preEl);

  return { lang, code };
}

function makeCodeFence(lang: string, code: string): string {
  let maxRun = 0;
  let currentRun = 0;
  for (let i = 0; i < code.length; i++) {
    if (code[i] === '`') {
      currentRun++;
      if (currentRun > maxRun) maxRun = currentRun;
    } else {
      currentRun = 0;
    }
  }
  const fence = '`'.repeat(Math.max(3, maxRun + 1));
  return `\n\n${fence}${lang}\n${code}\n${fence}\n\n`;
}

function findStructuralWrapper(preEl: Element, boundary: Element): Element | null {
  let best: Element | null = null;
  let curr: Element | null = preEl.parentElement;
  while (curr && curr !== boundary) {
    if (isIgnoredResponseNode(curr)) return null;
    if (isStructuralCodeBlockWrapper(curr)) {
      best = curr;
    }
    curr = curr.parentElement;
  }
  return best;
}

export function extractCodeBlocksFromElement(responseEl: Element): ExtractedCodeBlock[] {
  const results: ExtractedCodeBlock[] = [];
  const seenContainers = new Set<Element>();
  const seenPres = new Set<Element>();

  const explicitContainers = responseEl.querySelectorAll(EXPLICIT_CODE_BLOCK_SELECTOR);
  for (const container of explicitContainers) {
    if (seenContainers.has(container)) continue;
    if (hasIgnoredAncestor(container, responseEl)) continue;

    const data = readCodeBlockData(container, false);
    if (!data) continue;

    results.push({
      element: container as HTMLElement,
      lang: data.lang,
      code: data.code,
    });
    seenContainers.add(container);
    for (const pre of container.querySelectorAll('pre')) {
      seenPres.add(pre);
    }
  }

  const preBlocks = responseEl.querySelectorAll('pre');
  for (const pre of preBlocks) {
    if (seenPres.has(pre)) continue;
    if (hasIgnoredAncestor(pre, responseEl)) continue;

    const wrapper = findStructuralWrapper(pre, responseEl);
    if (wrapper) {
      if (seenContainers.has(wrapper)) continue;
      const data = readCodeBlockData(wrapper, false);
      if (!data) continue;
      results.push({
        element: wrapper as HTMLElement,
        lang: data.lang,
        code: data.code,
      });
      seenContainers.add(wrapper);
      seenPres.add(pre);
      continue;
    }

    const codeEl = pre.querySelector('code');
    const code = (codeEl ?? pre).textContent ?? '';
    const lang = readLangFromClass(codeEl) || readLangFromClass(pre);
    results.push({ element: pre as HTMLElement, lang, code });
    seenPres.add(pre);
  }

  return results;
}

function getElementChildren(el: Element): Element[] {
  if (el.children && typeof el.children.length === 'number') {
    return Array.from(el.children);
  }
  return Array.from(el.childNodes).filter(isElementNode);
}

function childrenToMarkdown(el: Element): string {
  let out = '';
  for (const child of el.childNodes) {
    out += nodeToMarkdown(child);
  }
  return out;
}

function nodeToMarkdown(node: Node): string {
  if (isTextNode(node)) {
    return node.textContent ?? '';
  }
  if (!isElementNode(node)) {
    return '';
  }

  if (isIgnoredResponseNode(node)) {
    return '';
  }

  if (isCodeBlockContainer(node)) {
    const data = readCodeBlockData(node, true);
    if (!data) return '';
    return makeCodeFence(data.lang, data.code);
  }

  const tag = (node.tagName ?? '').toLowerCase();

  if (tag === 'pre') {
    const codeEl = node.querySelector('code');
    const code = ((codeEl ?? node).textContent ?? '').replace(/\n$/, '');
    const lang = readLangFromClass(codeEl) || readLangFromClass(node);
    return makeCodeFence(lang, code);
  }

  if (tag === 'code') {
    const text = node.textContent ?? '';
    return text.includes('\n') ? makeCodeFence('', text).trim() : `\`${text}\``;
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
    const items = getElementChildren(node)
      .filter((c) => (c.tagName ?? '').toLowerCase() === 'li')
      .map((li) => `- ${childrenToMarkdown(li).trim()}`)
      .join('\n');
    return `\n\n${items}\n\n`;
  }

  if (tag === 'ol') {
    const items = getElementChildren(node)
      .filter((c) => (c.tagName ?? '').toLowerCase() === 'li')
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
      (tr) => (tr.tagName ?? '').toLowerCase() === 'tr',
    );
    if (rows.length === 0) return '';
    const matrix = rows.map((tr) =>
      Array.from(tr.querySelectorAll('th, td')).map((cell) =>
        childrenToMarkdown(cell)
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

function collectUnignoredText(node: Node): string {
  if (isTextNode(node)) {
    return node.textContent ?? '';
  }
  if (!isElementNode(node)) {
    return '';
  }
  if (isIgnoredResponseNode(node)) {
    return '';
  }
  let out = '';
  for (const child of node.childNodes) {
    out += collectUnignoredText(child);
  }
  return out;
}

export function extractResponseMarkdown(responseEl: Element): string {
  const hasText = (el: Element | null | undefined): el is Element =>
    Boolean(el && (el.textContent ?? '').trim().length > 0);
  const notIgnored = (el: Element): boolean => !hasIgnoredAncestor(el, responseEl);

  const contentMarkdown = Array.from(responseEl.querySelectorAll('message-content .markdown')).find(
    (el) => notIgnored(el) && hasText(el),
  );
  const contentRoot = Array.from(responseEl.querySelectorAll('message-content')).find(
    (el) => notIgnored(el) && hasText(el),
  );
  const turnRoot = Array.from(responseEl.querySelectorAll('[data-model-response-turn-id]')).find(
    (el) => notIgnored(el) && hasText(el),
  );
  const nonThoughtMarkdown = Array.from(responseEl.querySelectorAll('.markdown')).find(
    (el) => notIgnored(el) && hasText(el),
  );
  const root = contentMarkdown || contentRoot || turnRoot || nonThoughtMarkdown || responseEl;

  const md = childrenToMarkdown(root)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (md) return md;

  const fallbackText = collectUnignoredText(root).trim();
  if (fallbackText) return fallbackText;

  return ((root as { innerText?: string }).innerText || root.textContent || '').trim();
}
