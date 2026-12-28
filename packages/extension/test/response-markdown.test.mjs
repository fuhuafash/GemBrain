import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const entryPath = path.resolve(__dirname, '../src/response-markdown.ts');

let tempDir;
let mod;

before(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gembridge-ext-test-'));
  const outfile = path.join(tempDir, 'response-markdown.mjs');
  await esbuild.build({
    entryPoints: [entryPath],
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: ['node22'],
    outfile,
  });
  mod = await import(pathToFileURL(outfile).href);
});

after(() => {
  if (tempDir) {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

function splitSelectorList(selector) {
  const parts = [];
  let current = '';
  let quote = null;
  let bracketDepth = 0;
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i];
    if (quote) {
      current += ch;
      if (ch === quote && selector[i - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '[') bracketDepth++;
    if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
    if (ch === ',' && bracketDepth === 0) {
      if (current.trim()) parts.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function splitCombinators(selector) {
  const tokens = [];
  let current = '';
  let quote = null;
  let bracketDepth = 0;
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i];
    if (quote) {
      current += ch;
      if (ch === quote && selector[i - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '[') bracketDepth++;
    if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
    if (/\s/.test(ch) && bracketDepth === 0) {
      if (current) {
        tokens.push(current);
        current = '';
      }
      continue;
    }
    current += ch;
  }
  if (current) tokens.push(current);
  return tokens;
}

function matchesSimpleSelector(el, simple) {
  if (!el || el.nodeType !== 1) return false;
  let rest = simple.trim();
  if (!rest) return false;

  // Match optional leading tag name.
  const tagMatch = /^([a-zA-Z][a-zA-Z0-9-]*)/.exec(rest);
  if (tagMatch) {
    if (el.tagName.toLowerCase() !== tagMatch[1].toLowerCase()) return false;
    rest = rest.slice(tagMatch[1].length);
  }

  // Match remaining #id, .class, and [attr...] segments.
  const tokenRe = /#([a-zA-Z0-9_-]+)|\.([a-zA-Z0-9_-]+)|\[([^\]=*^~|$]+)(?:(\*|\^|\$)?=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/g;
  let consumed = 0;
  let m;
  while ((m = tokenRe.exec(rest)) !== null) {
    if (m.index !== consumed) return false;
    consumed = tokenRe.lastIndex;
    if (m[1]) {
      if (el.id !== m[1]) return false;
    } else if (m[2]) {
      const classes = (el.className || '').split(/\s+/).filter(Boolean);
      if (!classes.includes(m[2])) return false;
    } else if (m[3]) {
      const attrName = m[3].trim();
      const op = m[4] || '';
      const rawVal = m[5] ?? m[6] ?? m[7];
      const attrVal = el.getAttribute(attrName);
      if (rawVal === undefined) {
        if (!el.hasAttribute(attrName)) return false;
      } else {
        if (attrVal === null) return false;
        if (op === '*') {
          if (!attrVal.includes(rawVal)) return false;
        } else if (op === '^') {
          if (!attrVal.startsWith(rawVal)) return false;
        } else if (op === '$') {
          if (!attrVal.endsWith(rawVal)) return false;
        } else if (attrVal !== rawVal) {
          return false;
        }
      }
    }
  }
  return consumed === rest.length;
}

function matchesSelector(el, selector) {
  const groups = splitSelectorList(selector);
  for (const group of groups) {
    const chain = splitCombinators(group);
    if (chain.length === 0) continue;
    if (!matchesSimpleSelector(el, chain[chain.length - 1])) continue;
    let curr = el.parentElement;
    let idx = chain.length - 2;
    while (idx >= 0 && curr) {
      if (matchesSimpleSelector(curr, chain[idx])) {
        idx--;
      }
      curr = curr.parentElement;
    }
    if (idx < 0) return true;
  }
  return false;
}

class MockText {
  constructor(value) {
    this.nodeType = 3;
    this.textContent = value;
    this.parentElement = null;
  }
}

class MockElement {
  constructor(tag, attrs = {}, children = []) {
    this.nodeType = 1;
    this.tagName = tag.toUpperCase();
    this.attributes = new Map();
    this.style = {};
    this.parentElement = null;
    this.childNodes = [];
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      this.attributes.set(k.toLowerCase(), v === true ? '' : String(v));
    }
    const styleAttr = this.attributes.get('style');
    if (styleAttr) {
      for (const decl of styleAttr.split(';')) {
        const colon = decl.indexOf(':');
        if (colon === -1) continue;
        const prop = decl.slice(0, colon).trim().toLowerCase();
        const val = decl.slice(colon + 1).trim();
        if (prop) this.style[prop] = val;
      }
    }
    for (const child of children) {
      this.appendChild(child);
    }
  }

  get id() {
    return this.attributes.get('id') ?? '';
  }

  get className() {
    return this.attributes.get('class') ?? '';
  }

  get children() {
    return this.childNodes.filter((n) => n.nodeType === 1);
  }

  get textContent() {
    return this.childNodes.map((n) => n.textContent ?? '').join('');
  }

  appendChild(child) {
    const node = typeof child === 'string' ? new MockText(child) : child;
    node.parentElement = this;
    this.childNodes.push(node);
    return node;
  }

  getAttribute(name) {
    const key = name.toLowerCase();
    return this.attributes.has(key) ? this.attributes.get(key) : null;
  }

  hasAttribute(name) {
    return this.attributes.has(name.toLowerCase());
  }

  matches(selector) {
    return matchesSelector(this, selector);
  }

  closest(selector) {
    let curr = this;
    while (curr) {
      if (matchesSelector(curr, selector)) return curr;
      curr = curr.parentElement;
    }
    return null;
  }

  querySelectorAll(selector) {
    const out = [];
    const walk = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType !== 1) continue;
        if (matchesSelector(child, selector)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

const h = (tag, attrs, ...children) => new MockElement(tag, attrs, children);

function create2026CodeBlock(label, code, ariaLabel = label) {
  return h(
    'div',
    { 'data-testid': 'code-block', translate: 'no' },
    h(
      'div',
      { 'data-suppress-highlight-to-ask': '' },
      h('span', {}, label),
      h(
        'div',
        {},
        h(
          'button',
          { 'aria-label': '下载代码', 'data-testid': 'download-code-button' },
          h('span', { 'aria-hidden': 'true' }, 'arrow_circle_down'),
        ),
        h(
          'button',
          { 'aria-label': '复制代码', 'data-testid': 'gem-copy-button' },
          h('span', { 'aria-hidden': 'true' }, 'content_copy'),
        ),
      ),
    ),
    h(
      'div',
      { dir: 'ltr', role: 'presentation' },
      h(
        'div',
        { role: 'region', 'aria-label': ariaLabel },
        h('pre', { dir: 'ltr' }, h('code', { 'data-testid': 'code-content' }, code)),
      ),
    ),
  );
}

test('filters collapsed 2026 Gemini ice-code-block and keeps only final answer', () => {
  const responseEl = h(
    'div',
    { 'data-model-response-turn-id': 'r_02e4593959c92479' },
    h(
      'div',
      { 'data-testid': 'ice-code-block' },
      h(
        'div',
        { 'data-hide-from-message-actions': '' },
        h(
          'button',
          { 'aria-expanded': 'false', 'data-testid': 'toggle-code-button' },
          h('span', {}, '显示代码'),
          h('span', { 'aria-hidden': 'true' }, 'code'),
        ),
      ),
      h(
        'div',
        { 'aria-hidden': 'true', inert: '' },
        create2026CodeBlock('Python', '5 * 2\n'),
      ),
    ),
    h(
      'div',
      { 'data-testid': 'ice-code-block' },
      h(
        'div',
        { 'aria-hidden': 'true', inert: '' },
        create2026CodeBlock('Python', 'print(5 * 2)\n'),
        create2026CodeBlock('代码输出', '10\n'),
      ),
    ),
    h('p', {}, '10'),
  );

  assert.equal(mod.extractResponseMarkdown(responseEl), '10');
});

test('filters expanded ice-code-block without aria-hidden or inert', () => {
  const responseEl = h(
    'div',
    { 'data-model-response-turn-id': 'r_expanded' },
    h(
      'div',
      { 'data-testid': 'ice-code-block' },
      h('div', {}, create2026CodeBlock('Python', 'print(21 * 2)\n')),
    ),
    h('p', {}, '最终结果是 42。'),
  );

  assert.equal(mod.extractResponseMarkdown(responseEl), '最终结果是 42。');
});

test('extracts 2026 code-block with normalized fence language and no leaked header', () => {
  const responseEl = h(
    'div',
    { 'data-model-response-turn-id': 'r_ts' },
    h('p', {}, '已收到'),
    create2026CodeBlock('TypeScript', 'const ok = true;\n'),
  );

  const md = mod.extractResponseMarkdown(responseEl);
  assert.equal(md, '已收到\n\n```typescript\nconst ok = true;\n```');
  assert.ok(!md.includes('TypeScript\n'));
  assert.ok(!md.includes('arrow_circle_down'));
  assert.ok(!md.includes('content_copy'));
});

test('handles plain response with GFM table and no thinking or ice-code-block', () => {
  const responseEl = h(
    'section',
    { 'data-test-id': 'model-response' },
    h('p', {}, '已收到'),
    h(
      'table',
      {},
      h('tr', {}, h('th', {}, '水果'), h('th', {}, '数量')),
      h('tr', {}, h('td', {}, '苹果'), h('td', {}, '3')),
      h('tr', {}, h('td', {}, '香蕉'), h('td', {}, '5')),
    ),
  );

  const expected = [
    '已收到',
    '',
    '| 水果 | 数量 |',
    '| --- | --- |',
    '| 苹果 | 3 |',
    '| 香蕉 | 5 |',
  ].join('\n');
  assert.equal(mod.extractResponseMarkdown(responseEl), expected);
});

test('preserves compatibility with legacy code-block, model-thoughts, and language-json pre', () => {
  const responseEl = h(
    'div',
    {},
    h('model-thoughts', {}, h('p', {}, 'internal thought')),
    h('div', { 'data-test-id': 'thoughts-content' }, h('p', {}, 'hidden thought')),
    h(
      'message-content',
      {},
      h(
        'div',
        { class: 'markdown' },
        h('p', {}, '正文'),
        h(
          'code-block',
          {},
          h('div', { class: 'code-block-decoration' }, h('span', {}, 'Python')),
          h('pre', {}, h('code', {}, 'x = 1\n')),
        ),
        h('pre', {}, h('code', { class: 'language-json' }, '{"a":1}\n')),
      ),
    ),
  );

  assert.equal(
    mod.extractResponseMarkdown(responseEl),
    '正文\n\n```python\nx = 1\n```\n\n```json\n{"a":1}\n```',
  );
});

test('extractCodeBlocksFromElement finds 2026 mcp-call wrapper and skips ignored containers', () => {
  const ignoredBlock = create2026CodeBlock('Python', 'print(1)\n');
  const mcpBlock = create2026CodeBlock(
    'mcp-call',
    '{"tool":"fs__read","arguments":{"path":"a.txt"}}\n',
  );
  const thoughtPre = h('pre', {}, h('code', { class: 'language-mcp-call' }, '{"tool":"skip"}'));

  const responseEl = h(
    'div',
    { 'data-model-response-turn-id': 'r_tools' },
    h('model-thoughts', {}, thoughtPre),
    h('div', { 'data-testid': 'ice-code-block' }, ignoredBlock),
    mcpBlock,
  );

  const blocks = mod.extractCodeBlocksFromElement(responseEl);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].element, mcpBlock);
  assert.equal(blocks[0].lang, 'mcp-call');
  assert.equal(blocks[0].code, '{"tool":"fs__read","arguments":{"path":"a.txt"}}\n');
});

test('extractCodeBlocksFromElement wraps structural div container for 2026-like blocks without testid', () => {
  const wrapper = h(
    'div',
    {},
    h('div', {}, h('span', {}, 'mcp-call'), h('button', {}, '复制')),
    h('pre', {}, h('code', {}, '{"tool":"echo"}')),
  );
  const responseEl = h('div', {}, h('p', {}, '调用工具'), wrapper);

  const blocks = mod.extractCodeBlocksFromElement(responseEl);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].element, wrapper);
  assert.equal(blocks[0].lang, 'mcp-call');
  assert.equal(
    mod.extractResponseMarkdown(responseEl),
    '调用工具\n\n```mcp-call\n{"tool":"echo"}\n```',
  );
});

test('upgrades fence length for triple backticks and normalizes language aliases', () => {
  assert.equal(mod.normalizeFenceLanguage('C++'), 'cpp');
  assert.equal(mod.normalizeFenceLanguage('C#'), 'csharp');
  assert.equal(mod.normalizeFenceLanguage('Shell'), 'sh');
  assert.equal(mod.normalizeFenceLanguage('Plain Text'), 'text');
  assert.equal(mod.normalizeFenceLanguage('代码输出'), '');
  assert.equal(mod.normalizeFenceLanguage('复制代码'), '');
  assert.equal(mod.normalizeFenceLanguage('MCP-Call'), 'mcp-call');

  const responseEl = h(
    'div',
    {},
    create2026CodeBlock('Markdown', '```ts\nconst x = 1;\n```\n'),
  );
  assert.equal(
    mod.extractResponseMarkdown(responseEl),
    '````markdown\n```ts\nconst x = 1;\n```\n````',
  );
});
