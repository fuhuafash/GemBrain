import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import { h } from './mock-dom.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const entryPath = path.resolve(__dirname, '../src/mcp-scanner.ts');
const markdownEntryPath = path.resolve(__dirname, '../src/response-markdown.ts');

let tempDir;
let mod;
let markdownMod;

before(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gembridge-scanner-test-'));
  const outfile = path.join(tempDir, 'mcp-scanner.mjs');
  const markdownOutfile = path.join(tempDir, 'response-markdown.mjs');
  await Promise.all([
    esbuild.build({
      entryPoints: [entryPath],
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: ['node22'],
      outfile,
    }),
    esbuild.build({
      entryPoints: [markdownEntryPath],
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: ['node22'],
      outfile: markdownOutfile,
    }),
  ]);
  mod = await import(pathToFileURL(outfile).href);
  markdownMod = await import(pathToFileURL(markdownOutfile).href);
});

after(() => {
  if (tempDir) {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

function createHarness(initialResponses = []) {
  let currentNow = 10000;
  let currentUrl = 'https://gemini.google.com/app';
  let bridgeActive = false;
  let draftText = '';
  let streaming = false;
  let nextTimerId = 1;
  const timers = new Map();
  const listeners = new Map();
  let observerDisconnected = false;
  let observerCallback = null;
  const executedCalls = [];
  const insertedTexts = [];
  const createdCards = [];
  const responses = [...initialResponses];
  const body = h('body', {});
  const inputEl = h('div', { contenteditable: 'true' });

  const doc = {
    body,
    addEventListener(type, fn, opts = {}) {
      const entry = { type, fn, signal: opts.signal, removed: false };
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(entry);
      if (opts.signal) {
        opts.signal.addEventListener(
          'abort',
          () => {
            entry.removed = true;
          },
          { once: true },
        );
      }
    },
    dispatch(type, event) {
      for (const entry of listeners.get(type) ?? []) {
        if (!entry.removed) entry.fn(event);
      }
    },
    activeListenerCount() {
      let count = 0;
      for (const list of listeners.values()) {
        count += list.filter((entry) => !entry.removed).length;
      }
      return count;
    },
  };

  const settings = {
    proxyUrl: 'http://127.0.0.1:3006',
    authToken: '',
    automationMode: 'auto',
    collapseCodeBlocks: true,
    maxOutputChars: 16000,
    panelOpen: false,
    disabledTools: [],
  };

  const adapter = {
    getInputElement: () => inputEl,
    getDraftText: () => draftText,
    isStreaming: () => streaming,
    getResponses: () => responses,
    extractCodeBlocks: (responseEl) => responseEl.__codeBlocks ?? [],
  };

  const scanner = new mod.McpScanner({
    adapter,
    getSettings: () => settings,
    isBridgeJobActive: () => bridgeActive,
    executeToolCall: async (call) => {
      executedCalls.push(call);
      return {
        ok: true,
        callId: call.id,
        server: call.serverName ?? 'fs',
        tool: call.toolName,
        toolId: `${call.serverName ?? 'fs'}__${call.toolName}`,
        isError: false,
        content: 'ok',
        durationMs: 5,
      };
    },
    insertResultText: (text, submitAfter) => {
      insertedTexts.push({ text, submitAfter });
      return true;
    },
    showToast: () => {},
    createCard: (call, callbacks) => {
      let state = 'ready';
      const card = {
        host: h('div', { class: 'mock-tool-card' }),
        disposed: false,
        getState: () => state,
        execute: async () => {
          state = 'running';
          const res = await callbacks.onExecute(call);
          state = res.ok ? 'done' : 'error';
          return res;
        },
        refreshMode: () => {},
        dispose: () => {
          card.disposed = true;
        },
      };
      createdCards.push(card);
      return card;
    },
    doc,
    getUrl: () => currentUrl,
    now: () => currentNow,
    setTimeoutFn: (cb, ms) => {
      const id = nextTimerId++;
      timers.set(id, { cb, ms });
      return id;
    },
    clearTimeoutFn: (id) => {
      timers.delete(id);
    },
    createObserver: (cb) => {
      observerCallback = cb;
      return {
        observe: () => {},
        disconnect: () => {
          observerDisconnected = true;
        },
      };
    },
  });

  return {
    scanner,
    doc,
    inputEl,
    responses,
    executedCalls,
    insertedTexts,
    createdCards,
    timers,
    setNow: (v) => {
      currentNow = v;
    },
    advance: (ms) => {
      currentNow += ms;
    },
    setUrl: (url) => {
      currentUrl = url;
    },
    setBridgeActive: (v) => {
      bridgeActive = v;
    },
    setDraftText: (v) => {
      draftText = v;
    },
    setStreaming: (v) => {
      streaming = v;
    },
    triggerMutation: () => observerCallback?.(),
    flushTimers: () => {
      const pending = Array.from(timers.entries());
      timers.clear();
      for (const [, entry] of pending) {
        entry.cb();
      }
    },
    isObserverDisconnected: () => observerDisconnected,
  };
}

function makeMcpResponse(toolName = 'fs__read') {
  const codeBlockEl = h('div', { 'data-testid': 'code-block' }, '{"tool":"' + toolName + '"}');
  const responseEl = h('section', { 'data-test-id': 'model-response' }, codeBlockEl);
  responseEl.__codeBlocks = [
    {
      element: codeBlockEl,
      lang: 'mcp-call',
      code: JSON.stringify({ id: 'c1', tool: toolName, arguments: { path: 'README.md' } }),
    },
  ];
  return responseEl;
}

test('protectResponse skips collapsing and ToolCard mounting so bridge replies never execute or hide mcp-call', async () => {
  const ctx = createHarness();
  ctx.scanner.start();

  const sendBtn = h('button', { 'data-testid': 'send-button' });
  ctx.doc.dispatch('click', { isTrusted: true, target: sendBtn });

  const replyEl = makeMcpResponse('fs__read');
  const codeBlockEl = replyEl.__codeBlocks[0].element;
  ctx.responses.push(replyEl);
  ctx.scanner.protectResponse(replyEl);

  ctx.scanner.scanResponses();
  ctx.advance(1000);
  ctx.scanner.scanResponses();
  await new Promise((r) => setImmediate(r));

  assert.equal(ctx.createdCards.length, 0);
  assert.notEqual(codeBlockEl.style.display, 'none');
  assert.equal(ctx.executedCalls.length, 0);
  assert.equal(ctx.insertedTexts.length, 0);
});

test('isBridgeJobActive blocks auto-execution and prevents synthetic clicks from updating lastUserSubmitAt', async () => {
  const ctx = createHarness();
  ctx.scanner.start();

  ctx.setBridgeActive(true);
  const sendBtn = h('button', { 'data-testid': 'send-button' });
  // Neither trusted nor untrusted clicks during an active bridge job should stamp lastUserSubmitAt.
  ctx.doc.dispatch('click', { isTrusted: true, target: sendBtn });
  ctx.doc.dispatch('click', { isTrusted: false, target: sendBtn });

  const bridgeReply = makeMcpResponse('fs__list');
  ctx.responses.push(bridgeReply);
  ctx.scanner.scanResponses();
  ctx.advance(1000);
  ctx.scanner.scanResponses();
  await new Promise((r) => setImmediate(r));
  assert.equal(ctx.executedCalls.length, 0);

  // After bridge finishes, navigating to an old chat should still trigger history hydration
  // because the clicks during the bridge job did NOT refresh lastUserSubmitAt.
  ctx.scanner.protectResponse(bridgeReply);
  ctx.setBridgeActive(false);
  ctx.setUrl('https://gemini.google.com/app/history-123');
  const historyReply = makeMcpResponse('fs__old');
  ctx.responses.push(historyReply);
  ctx.scanner.scanResponses();
  ctx.advance(1000);
  ctx.scanner.scanResponses();
  await new Promise((r) => setImmediate(r));

  assert.equal(ctx.executedCalls.length, 0);
});

test('SPA route change hydrates history without replay, while real user submit auto-executes after stability', async () => {
  const ctx = createHarness();
  ctx.scanner.start();

  // Route change without recent user submit opens hydration window and protects loaded history.
  ctx.setUrl('https://gemini.google.com/app/old-chat');
  const oldReply = makeMcpResponse('fs__history');
  ctx.responses.push(oldReply);
  ctx.scanner.scanResponses();
  ctx.advance(2500);
  ctx.scanner.scanResponses();
  await new Promise((r) => setImmediate(r));
  assert.equal(ctx.executedCalls.length, 0);

  // Now a real user clicks the 2026 send button and a new chat URL is assigned.
  const modernSendBtn = h('button', { 'data-testid': 'send-button' }, h('span', {}, 'send'));
  ctx.doc.dispatch('click', { isTrusted: true, target: modernSendBtn.childNodes[0] });
  ctx.setUrl('https://gemini.google.com/app/new-chat-1');

  const liveReply = makeMcpResponse('fs__live');
  ctx.responses.push(liveReply);
  ctx.scanner.scanResponses();
  assert.equal(ctx.executedCalls.length, 0);

  ctx.advance(700);
  ctx.flushTimers();
  await new Promise((r) => setImmediate(r));

  assert.equal(ctx.executedCalls.length, 1);
  assert.equal(ctx.executedCalls[0].rawTool, 'fs__live');
  assert.equal(ctx.insertedTexts.length, 1);
  assert.equal(ctx.insertedTexts[0].submitAfter, true);
});

test('dispose removes listeners, disconnects observer, clears timers, disposes cards, and is idempotent', () => {
  const ctx = createHarness();
  ctx.scanner.start();
  assert.equal(ctx.doc.activeListenerCount(), 2);

  const reply = makeMcpResponse('fs__cleanup');
  ctx.responses.push(reply);
  ctx.triggerMutation();
  assert.equal(ctx.timers.size, 1);
  ctx.flushTimers();
  assert.equal(ctx.createdCards.length, 1);
  // Stability timer is now scheduled.
  assert.equal(ctx.timers.size, 1);

  ctx.scanner.dispose();
  assert.equal(ctx.doc.activeListenerCount(), 0);
  assert.equal(ctx.isObserverDisconnected(), true);
  assert.equal(ctx.timers.size, 0);
  assert.equal(ctx.createdCards[0].disposed, true);

  // Calling dispose again is a safe no-op.
  ctx.scanner.dispose();
  assert.equal(ctx.doc.activeListenerCount(), 0);
});

test('bridge reply preserves mcp-call code block visibility for extractResponseMarkdown and restores pre-collapsed blocks', () => {
  const ctx = createHarness();
  ctx.scanner.start();

  // Simulate a bridge job streaming a response containing a table + example mcp-call block.
  ctx.setBridgeActive(true);
  const mcpBlock = h(
    'div',
    { 'data-testid': 'code-block', translate: 'no' },
    h('div', { 'data-suppress-highlight-to-ask': '' }, h('span', {}, 'mcp-call')),
    h('pre', {}, h('code', {}, '{"id":"smoke_1","tool":"smoke__noop","arguments":{"ok":true}}\n')),
  );
  const bridgeReply = h(
    'div',
    { 'data-model-response-turn-id': 'r_bridge_example' },
    h('p', {}, '示例说明'),
    mcpBlock,
  );
  bridgeReply.__codeBlocks = markdownMod.extractCodeBlocksFromElement(bridgeReply);
  ctx.responses.push(bridgeReply);

  // Scan while bridge job is active -> must NOT collapse or hide the mcp-call block.
  ctx.scanner.scanResponses();
  assert.notEqual(mcpBlock.style.display, 'none');
  assert.equal(ctx.createdCards.length, 0);

  // Protect reply, end bridge job, scan again -> still visible and extractable.
  ctx.scanner.protectResponse(bridgeReply);
  ctx.setBridgeActive(false);
  ctx.scanner.scanResponses();
  assert.notEqual(mcpBlock.style.display, 'none');
  assert.equal(ctx.createdCards.length, 0);

  const extracted = markdownMod.extractResponseMarkdown(bridgeReply);
  assert.match(extracted, /示例说明/);
  assert.match(extracted, /```mcp-call/);
  assert.match(extracted, /smoke__noop/);

  // Defensive fallback: if a block was somehow collapsed before protectResponse(), restore display.
  const preCollapsedBlock = h(
    'div',
    { 'data-testid': 'code-block' },
    h('div', { 'data-suppress-highlight-to-ask': '' }, h('span', {}, 'mcp-call')),
    h('pre', {}, h('code', {}, '{"id":"c2","tool":"smoke__restore","arguments":{}}\n')),
  );
  const lateProtectedReply = h('div', {}, preCollapsedBlock);
  lateProtectedReply.__codeBlocks = markdownMod.extractCodeBlocksFromElement(lateProtectedReply);
  ctx.responses.push(lateProtectedReply);
  ctx.scanner.scanResponses();
  assert.equal(preCollapsedBlock.style.display, 'none');

  ctx.scanner.protectResponse(lateProtectedReply);
  assert.notEqual(preCollapsedBlock.style.display, 'none');
  assert.match(markdownMod.extractResponseMarkdown(lateProtectedReply), /smoke__restore/);
});
