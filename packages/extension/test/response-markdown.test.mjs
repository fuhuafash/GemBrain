import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import { h } from './mock-dom.mjs';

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
