import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import { h } from './mock-dom.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const menuEntry = path.resolve(__dirname, '../src/gemini-model-menu.ts');
const domUtilsEntry = path.resolve(__dirname, '../src/dom-utils.ts');

let tempDir;
let menuMod;
let domUtilsMod;

before(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gembridge-menu-test-'));
  const menuOut = path.join(tempDir, 'gemini-model-menu.mjs');
  const domUtilsOut = path.join(tempDir, 'dom-utils.mjs');
  await Promise.all([
    esbuild.build({
      entryPoints: [menuEntry],
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: ['node22'],
      outfile: menuOut,
    }),
    esbuild.build({
      entryPoints: [domUtilsEntry],
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: ['node22'],
      outfile: domUtilsOut,
    }),
  ]);
  menuMod = await import(pathToFileURL(menuOut).href);
  domUtilsMod = await import(pathToFileURL(domUtilsOut).href);
});

after(() => {
  if (tempDir) {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('parseModelOption, parseThinkingOption, and parseThinkingTriggerCurrentValue strip icons and badges', () => {
  const modelEl = h(
    'button',
    {
      role: 'menuitemradio',
      'data-test-id': 'bard-mode-option-neon',
      'aria-checked': 'true',
    },
    h('span', {}, '更深入的分析'),
    h('span', {}, '新'),
    h('span', {}, 'Neon'),
    h('mat-icon', { fonticon: 'check_small' }, 'check_small'),
  );
  const parsedModel = menuMod.parseModelOption(modelEl, 'Neon');
  assert.deepEqual(parsedModel, {
    id: 'bard-mode-option-neon',
    name: 'Neon',
    description: '更深入的分析',
    selected: true,
    disabled: false,
  });

  const lockedModelEl = h(
    'button',
    {
      role: 'menuitemradio',
      'data-testid': 'bard-mode-option-ultra',
      'aria-checked': 'false',
    },
    h('span', {}, 'Carbon'),
    h('span', {}, '代码和复杂工作'),
    h('span', { class: 'material-symbols-outlined' }, 'lock'),
  );
  const parsedLocked = menuMod.parseModelOption(lockedModelEl);
  assert.equal(parsedLocked.name, 'Carbon');
  assert.equal(parsedLocked.disabled, true);
  assert.equal(parsedLocked.selected, false);

  const thinkingEl = h(
    'button',
    { role: 'menuitemradio', 'data-testid': 'thinking-option-high' },
    h('span', {}, '高'),
    h('span', {}, '超级详尽'),
    h('span', { class: 'material-symbols' }, 'check'),
  );
  const parsedThinking = menuMod.parseThinkingOption(thinkingEl);
  assert.deepEqual(parsedThinking, {
    id: 'thinking-option-high',
    name: '高',
    description: '超级详尽',
    selected: true,
    disabled: false,
  });

  const triggerByAria = h(
    'button',
    { role: 'menuitem', 'aria-haspopup': 'menu', 'aria-label': '思考等级：中' },
    h('span', {}, '思考等级'),
  );
  assert.equal(menuMod.parseThinkingTriggerCurrentValue(triggerByAria), '中');

  const triggerBySegments = h(
    'button',
    { role: 'menuitem', 'aria-haspopup': 'menu' },
    h('span', {}, '思考等级'),
    h('span', {}, '低'),
    h('span', { 'aria-hidden': 'true' }, 'keyboard_arrow_right'),
  );
  assert.equal(menuMod.parseThinkingTriggerCurrentValue(triggerBySegments), '低');
});

test('SEND_BUTTON_SELECTOR matches legacy aria-label, 2026 data-testid, and wrapper buttons', () => {
  const sel = domUtilsMod.SEND_BUTTON_SELECTOR;

  const modernBtn = h('button', { 'data-testid': 'send-button' }, h('span', {}, 'send'));
  assert.equal(modernBtn.childNodes[0].closest(sel), modernBtn);

  const legacyTestIdBtn = h('button', { 'data-test-id': 'send-button' });
  assert.equal(legacyTestIdBtn.matches(sel), true);

  const ariaEnBtn = h('button', { 'aria-label': 'Send message' });
  assert.equal(ariaEnBtn.matches(sel), true);

  const ariaZhBtn = h('button', { 'aria-label': '发送提示' });
  assert.equal(ariaZhBtn.matches(sel), true);

  const wrappedBtn = h('div', { class: 'footer send-button-container' }, h('button', {}));
  assert.equal(wrappedBtn.children[0].matches(sel), true);

  const unrelatedBtn = h('button', { 'aria-label': 'Cancel' });
  assert.equal(unrelatedBtn.matches(sel), false);
});

test('filterThinkingOptionElements excludes + menu upload/tool items and scopes to thinking panel', () => {
  const low = h('button', { role: 'menuitemradio' }, h('span', {}, '低'), h('span', {}, '快速、高效'));
  const med = h('button', { role: 'menuitemradio' }, h('span', {}, '中'), h('span', {}, '深度适中'));
  const high = h('button', { role: 'menuitemradio' }, h('span', {}, '高'), h('span', {}, '超级详尽'));
  const thinkingPanel = h('div', { role: 'menu' }, low, med, high);

  const upload = h('button', { role: 'menuitem' }, h('span', {}, '上传文件'));
  const drive = h('button', { role: 'menuitem' }, h('span', {}, '从云端硬盘添加'));
  const moreTools = h('button', { role: 'menuitem' }, h('span', {}, '更多工具'));
  const canvas = h('button', { role: 'menuitem' }, h('span', {}, 'Canvas'));
  const plusPanel = h('div', { role: 'menu' }, upload, drive, moreTools, canvas);

  const filtered = menuMod.filterThinkingOptionElements(
    [low, med, high, upload, drive, moreTools, canvas],
    null,
    [],
    null,
  );
  assert.deepEqual(
    filtered.map((el) => menuMod.parseThinkingOption(el).name),
    ['低', '中', '高'],
  );
  assert.equal(thinkingPanel.children.length, 3);
  assert.equal(plusPanel.children.length, 4);
});
