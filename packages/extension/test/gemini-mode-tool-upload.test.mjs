import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import { h } from './mock-dom.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const modeEntry = path.resolve(__dirname, '../src/gemini-mode-switcher.ts');
const toolsEntry = path.resolve(__dirname, '../src/gemini-tools-menu.ts');
const uploadEntry = path.resolve(__dirname, '../src/gemini-file-upload.ts');
const modeToolSharedEntry = path.resolve(__dirname, '../../shared/src/mode-tool.ts');

let tempDir;
let modeMod;
let toolsMod;
let uploadMod;
let sharedModeToolMod;

before(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gembridge-ext-features-test-'));
  const modeOut = path.join(tempDir, 'gemini-mode-switcher.mjs');
  const toolsOut = path.join(tempDir, 'gemini-tools-menu.mjs');
  const uploadOut = path.join(tempDir, 'gemini-file-upload.mjs');
  const sharedOut = path.join(tempDir, 'shared-mode-tool.mjs');

  await Promise.all([
    esbuild.build({
      entryPoints: [modeEntry],
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: ['node22'],
      outfile: modeOut,
    }),
    esbuild.build({
      entryPoints: [toolsEntry],
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: ['node22'],
      outfile: toolsOut,
    }),
    esbuild.build({
      entryPoints: [uploadEntry],
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: ['node22'],
      outfile: uploadOut,
    }),
    esbuild.build({
      entryPoints: [modeToolSharedEntry],
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: ['node22'],
      outfile: sharedOut,
    }),
  ]);

  modeMod = await import(pathToFileURL(modeOut).href);
  toolsMod = await import(pathToFileURL(toolsOut).href);
  uploadMod = await import(pathToFileURL(uploadOut).href);
  sharedModeToolMod = await import(pathToFileURL(sharedOut).href);
});

after(() => {
  if (tempDir) {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('GeminiModeSwitcher finds composer Chat/Task mode buttons and ignores nav/menu duplicates', () => {
  const navChat = h('button', {}, '对话');
  const navTask = h('button', {}, '任务');
  const nav = h('nav', {}, navChat, navTask);

  const input = h('div', { class: 'ql-editor', contenteditable: 'true' });
  const chatBtn = h(
    'button',
    { role: 'tab', 'data-testid': 'mode-chat', 'aria-selected': 'true' },
    h('span', {}, '对话'),
  );
  const taskBtn = h(
    'button',
    { role: 'tab', 'data-testid': 'mode-task', 'aria-selected': 'false' },
    h('span', {}, '任务'),
  );
  const modeGroup = h('div', { role: 'tablist' }, chatBtn, taskBtn);
  const composer = h('div', { 'data-testid': 'composer-container' }, input, modeGroup);
  const root = h('div', {}, nav, composer);

  const found = modeMod.findModeOptionElements(root, input);
  assert.equal(found.length, 2);
  assert.equal(found[0], chatBtn);
  assert.equal(found[1], taskBtn);

  const parsed = found.map((el) => modeMod.parseModeOption(el, found));
  assert.deepEqual(parsed, [
    { id: 'mode-chat', name: '对话', selected: true, disabled: false },
    { id: 'mode-task', name: '任务', selected: false, disabled: false },
  ]);
});

test('GeminiToolsMenu filters upload actions, tags Labs toggle, and distinguishes tool chips from file chips', () => {
  const menu = h(
    'div',
    { role: 'menu' },
    h('button', { role: 'menuitem' }, h('span', {}, '上传文件')),
    h('button', { role: 'menuitem' }, h('span', {}, '从云端硬盘添加')),
    h('button', { role: 'menuitem' }, h('span', {}, '更多上传选项')),
    h('button', { role: 'menuitem', 'data-testid': 'tool-search' }, h('span', {}, '在 Google 上搜索')),
    h('button', { role: 'menuitem', 'data-testid': 'tool-image' }, h('span', {}, '生成图片')),
    h('button', { role: 'menuitem', 'data-testid': 'tool-video' }, h('span', {}, '创作视频')),
    h('button', { role: 'menuitem', 'data-testid': 'tool-music' }, h('span', {}, '创作音乐')),
    h('button', { role: 'menuitem', 'data-testid': 'tool-canvas' }, h('span', {}, 'Canvas')),
    h('button', { role: 'menuitem', 'data-testid': 'tool-dr' }, h('span', {}, 'Deep Research')),
    h('button', { role: 'menuitem', 'data-testid': 'tool-learn' }, h('span', {}, '学习辅导')),
    h(
      'div',
      { role: 'menuitem' },
      h('span', {}, '个性化智能服务'),
      h('span', {}, 'Labs'),
      h('button', { role: 'switch', 'aria-checked': 'true' }),
    ),
  );

  const visibleEls = toolsMod.getVisibleWebToolElements(menu);
  const parsed = visibleEls.map((el) => toolsMod.parseWebToolOption(el));
  assert.equal(parsed.length, 8);

  // Thinking-level submenu (低/中/高 without data-testid) must never be misclassified as web tools,
  // and the "更多工具" expander must be detected separately rather than returned as a tool option.
  const thinkingPanel = h(
    'div',
    { role: 'menu' },
    h('button', { role: 'menuitemradio' }, h('span', {}, '低'), h('span', {}, '快速、高效')),
    h('button', { role: 'menuitemradio' }, h('span', {}, '中'), h('span', {}, '深度适中')),
    h('button', { role: 'menuitemradio' }, h('span', {}, '高'), h('span', {}, '超级详尽')),
  );
  assert.equal(toolsMod.getVisibleWebToolElements(thinkingPanel).length, 0);

  const collapsedMenu = h(
    'div',
    { role: 'menu' },
    h('button', { role: 'menuitem' }, h('span', {}, '上传文件')),
    h('button', { role: 'menuitem' }, h('span', {}, '在 Google 上搜索')),
    h('button', { role: 'menuitem' }, h('span', {}, '更多工具')),
  );
  assert.ok(toolsMod.findMoreToolsExpanderElement(collapsedMenu));
  assert.deepEqual(
    toolsMod.getVisibleWebToolElements(collapsedMenu).map((el) => toolsMod.parseWebToolOption(el)?.name),
    ['在 Google 上搜索'],
  );
  assert.deepEqual(
    parsed.map((o) => o.name),
    [
      '在 Google 上搜索',
      '生成图片',
      '创作视频',
      '创作音乐',
      'Canvas',
      'Deep Research',
      '学习辅导',
      '个性化智能服务',
    ],
  );
  assert.equal(parsed[7].kind, 'toggle');
  assert.equal(parsed[7].selected, true);
  assert.equal(parsed[4].kind, 'tool');

  // Personalization Labs rendered as menuitemcheckbox (or plain menuitem with Labs label) must still be a toggle.
  const checkboxLabs = h(
    'button',
    { role: 'menuitemcheckbox', 'aria-checked': 'true' },
    h('span', {}, '个性化智能服务'),
    h('span', {}, 'Labs'),
  );
  const parsedLabs = toolsMod.parseWebToolOption(checkboxLabs);
  assert.equal(parsedLabs.kind, 'toggle');
  assert.equal(parsedLabs.selected, true);

  // Active chip detection must pick Canvas chip and ignore file attachment chips.
  const input = h('div', { class: 'ql-editor', contenteditable: 'true' });
  const fileChip = h(
    'button',
    { 'data-testid': 'file-preview-1', 'aria-label': '移除 report.pdf' },
    h('span', {}, 'report.pdf'),
  );
  const canvasRemoveBtn = h('button', { 'aria-label': '取消 Canvas' }, h('mat-icon', { fonticon: 'close' }, 'close'));
  const canvasChip = h(
    'div',
    { role: 'button', 'data-testid': 'tool-chip-canvas', 'aria-pressed': 'true' },
    h('span', {}, 'Canvas'),
    canvasRemoveBtn,
  );
  const composer = h('div', { 'data-testid': 'composer' }, input, fileChip, canvasChip);

  const active = toolsMod.findActiveWebToolChip(input, parsed, composer);
  assert.ok(active);
  assert.equal(active.name, 'Canvas');
  assert.equal(active.removeBtn, canvasRemoveBtn);
});

test('GeminiFileUploader reconstructs chunked files and detects attachment previews, spinners, and errors', async () => {
  const original = new Uint8Array([0, 1, 2, 3, 250, 251, 252, 253, 254, 255]);
  const fullBase64 = Buffer.from(original).toString('base64');
  assert.deepEqual(Array.from(uploadMod.base64ToUint8Array(fullBase64)), Array.from(original));
  assert.equal(uploadMod.base64ToUint8Array('').byteLength, 0);

  // Simulate multi-chunk fetchBridgeFiles for 1 binary file + 1 empty file.
  const chunkRequests = [];
  const res = await uploadMod.fetchBridgeFiles(
    'job_1',
    [
      { id: 'file_0', name: 'shot.png', mimeType: 'image/png', size: original.length },
      { id: 'file_1', name: 'empty.txt', mimeType: 'text/plain', size: 0 },
    ],
    async (req) => {
      chunkRequests.push(req);
      if (req.fileId === 'file_1') {
        return { ok: true, data: { base64: '', size: 0, offset: 0, eof: true } };
      }
      if (req.offset === 0) {
        return {
          ok: true,
          data: {
            base64: Buffer.from(original.subarray(0, 4)).toString('base64'),
            size: original.length,
            offset: 0,
            eof: false,
          },
        };
      }
      return {
        ok: true,
        data: {
          base64: Buffer.from(original.subarray(4)).toString('base64'),
          size: original.length,
          offset: 4,
          eof: true,
        },
      };
    },
  );

  assert.equal(res.ok, true);
  assert.equal(res.files.length, 2);
  assert.equal(res.files[0].name, 'shot.png');
  assert.equal(res.files[0].type, 'image/png');
  assert.deepEqual(
    Array.from(new Uint8Array(await res.files[0].arrayBuffer())),
    Array.from(original),
  );
  assert.equal(res.files[1].name, 'empty.txt');
  assert.equal(res.files[1].size, 0);
  assert.equal(chunkRequests.length, 3);

  // DOM attachment preview, spinner, file input, and error alert helpers.
  const fileInput = h('input', { type: 'file', multiple: true });
  const previewCard = h(
    'div',
    { 'data-testid': 'file-preview-card' },
    h('span', {}, 'shot.png'),
    h('div', { role: 'progressbar' }),
  );
  const errorAlert = h('div', { role: 'alert' }, '无法上传：不支持此文件格式');
  const composer = h('div', { 'data-testid': 'composer' }, fileInput, previewCard, errorAlert);

  assert.equal(uploadMod.findMountedFileInput(composer, composer), fileInput);
  assert.equal(uploadMod.findAttachmentPreviewElements(composer).length, 1);
  assert.equal(uploadMod.hasVisibleUploadSpinner(composer), true);
  assert.match(uploadMod.findUploadErrorText(composer), /不支持此文件格式/);
});

test('GeminiToolsMenu keeps canonical tools as kind "tool" when rendered as menuitemcheckbox', () => {
  const menu = h(
    'div',
    { role: 'menu' },
    h('button', { role: 'menuitemcheckbox', 'aria-checked': 'false' }, h('span', {}, '在 Google 上搜索')),
    h('button', { role: 'menuitemcheckbox', 'aria-checked': 'false' }, h('span', {}, '生成图片')),
    h('button', { role: 'menuitemcheckbox', 'aria-checked': 'false' }, h('span', {}, '创作视频')),
    h('button', { role: 'menuitemcheckbox', 'aria-checked': 'false' }, h('span', {}, '创作音乐')),
    h('button', { role: 'menuitemcheckbox', 'aria-checked': 'false' }, h('span', {}, 'Canvas')),
    h('button', { role: 'menuitemcheckbox', 'aria-checked': 'false' }, h('span', {}, 'Deep Research')),
    h('button', { role: 'menuitemcheckbox', 'aria-checked': 'false' }, h('span', {}, '学习辅导')),
    h(
      'button',
      { role: 'menuitemcheckbox', 'aria-checked': 'true' },
      h('span', {}, '个性化智能服务'),
      h('span', {}, 'Labs'),
    ),
    h('button', { role: 'menuitemcheckbox', 'aria-checked': 'false' }, h('span', {}, '未知实验开关')),
    h(
      'button',
      { role: 'switch', 'aria-checked': 'false', 'data-testid': 'canvas-auto-open-toggle' },
      h('span', {}, 'Canvas 自动展开'),
    ),
    h(
      'button',
      { role: 'menuitemcheckbox', 'aria-checked': 'false', 'data-testid': 'tool-canvas' },
      h('span', {}, 'Custom Label'),
    ),
    h(
      'button',
      { role: 'menuitemcheckbox', 'aria-checked': 'false', 'data-testid': 'canvas-auto-open-toggle' },
      h('span', {}, 'Auto Preview'),
    ),
  );

  const visibleEls = toolsMod.getVisibleWebToolElements(menu);
  const parsed = visibleEls.map((el) => toolsMod.parseWebToolOption(el));
  assert.equal(parsed.length, 12);

  for (let i = 0; i < 7; i++) {
    assert.equal(parsed[i].kind, 'tool', `Expected "${parsed[i].name}" to be classified as tool`);
  }
  assert.equal(parsed[7].kind, 'toggle');
  assert.equal(parsed[7].name, '个性化智能服务');
  assert.equal(parsed[8].kind, 'toggle');
  assert.equal(parsed[8].name, '未知实验开关');
  assert.equal(parsed[9].kind, 'toggle');
  assert.equal(parsed[9].name, 'Canvas 自动展开');
  assert.equal(parsed[10].kind, 'tool');
  assert.equal(parsed[10].name, 'Custom Label');
  assert.equal(parsed[11].kind, 'toggle');
  assert.equal(parsed[11].name, 'Auto Preview');

  assert.equal(sharedModeToolMod.resolveWebToolSelection('google-search', parsed).matched?.name, '在 Google 上搜索');
  assert.equal(sharedModeToolMod.resolveWebToolSelection('image', parsed).matched?.name, '生成图片');
  assert.equal(sharedModeToolMod.resolveWebToolSelection('video', parsed).matched?.name, '创作视频');
  assert.equal(sharedModeToolMod.resolveWebToolSelection('music', parsed).matched?.name, '创作音乐');
  assert.equal(sharedModeToolMod.resolveWebToolSelection('canvas', parsed).matched?.name, 'Canvas');
  assert.equal(
    sharedModeToolMod.resolveWebToolSelection('deep-research', parsed).matched?.name,
    'Deep Research',
  );
  assert.equal(sharedModeToolMod.resolveWebToolSelection('guided-learning', parsed).matched?.name, '学习辅导');

  const input = h('div', { class: 'ql-editor', contenteditable: 'true' });
  const imageChip = h(
    'button',
    { 'aria-pressed': 'true' },
    h('span', {}, '生成图片'),
  );
  const composer = h('div', { 'data-testid': 'composer' }, input, imageChip);
  const active = toolsMod.findActiveWebToolChip(input, parsed, composer);
  assert.ok(active);
  assert.equal(active.name, '生成图片');
});
