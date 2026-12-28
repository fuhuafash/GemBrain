import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseToolCalls,
  parseToolCallBlock,
  resolveToolRef,
  buildSystemPrompt,
  truncateText,
  formatToolResult,
  formatBatchToolResults,
  classifyThinkingOptionRank,
  resolveThinkingLevelSelection,
  splitModelAndThinkingLabel,
  syncModelOptionSelection,
  syncThinkingOptionSelection,
} from '../dist/index.js';

test('parseToolCalls parses single mcp-call block with server__tool syntax', () => {
  const md = [
    'Let me read the file.',
    '```mcp-call',
    '{"id":"c1","tool":"fs__read_file","arguments":{"path":"README.md"}}',
    '```',
  ].join('\n');

  const calls = parseToolCalls(md);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].id, 'c1');
  assert.equal(calls[0].serverName, 'fs');
  assert.equal(calls[0].toolName, 'read_file');
  assert.deepEqual(calls[0].arguments, { path: 'README.md' });
});

test('parseToolCallBlock parses batch array and explicit server field', () => {
  const code = JSON.stringify([
    { server: 'math', tool: 'add', arguments: { a: 1, b: 2 } },
    { id: 'echo_1', server: 'util', tool: 'util__echo', arguments: { text: 'hi' } },
  ]);

  const calls = parseToolCallBlock('mcp-call', code, 2);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].id, 'call_3');
  assert.equal(calls[0].serverName, 'math');
  assert.equal(calls[0].toolName, 'add');
  assert.equal(calls[1].id, 'echo_1');
  assert.equal(calls[1].serverName, 'util');
  assert.equal(calls[1].toolName, 'echo');
});

test('parseToolCallBlock supports fallback json blocks without false positives', () => {
  const valid = parseToolCallBlock(
    'json',
    '{"tool":"fs__list","arguments":{"dir":"."}}',
  );
  assert.equal(valid.length, 1);

  const unrelated = parseToolCallBlock('json', '{"hello":"world","count":42}');
  assert.equal(unrelated.length, 0);

  const pythonBlock = parseToolCallBlock(
    'python',
    '{"tool":"fs__list","arguments":{"dir":"."}}',
  );
  assert.equal(pythonBlock.length, 0);
});

test('parseToolCallBlock safely ignores incomplete streaming JSON', () => {
  assert.deepEqual(
    parseToolCallBlock('mcp-call', '{"id":"c1","tool":"fs__read'),
    [],
  );
  assert.deepEqual(parseToolCallBlock('mcp-call', '   '), []);
});

test('resolveToolRef handles exact id, unique name, ambiguity, and missing tools', () => {
  const tools = [
    { id: 'a__echo', serverName: 'a', toolName: 'echo', description: '', inputSchema: {} },
    { id: 'b__echo', serverName: 'b', toolName: 'echo', description: '', inputSchema: {} },
    { id: 'a__add', serverName: 'a', toolName: 'add', description: '', inputSchema: {} },
  ];

  assert.equal(resolveToolRef({ rawTool: 'b__echo', toolName: 'echo' }, tools).tool?.id, 'b__echo');
  assert.equal(resolveToolRef({ toolName: 'add' }, tools).tool?.id, 'a__add');
  assert.match(resolveToolRef({ toolName: 'echo' }, tools).error ?? '', /ambiguous/i);
  assert.match(resolveToolRef({ serverName: 'a', toolName: 'nope' }, tools).error ?? '', /not found/i);
});

test('buildSystemPrompt formats tools grouped by server', () => {
  const prompt = buildSystemPrompt([
    {
      id: 'fs__read_file',
      serverName: 'fs',
      toolName: 'read_file',
      description: 'Read a UTF-8 file from disk',
      inputSchema: {
        type: 'object',
        properties: { path: { type: 'string', description: 'Relative path' } },
        required: ['path'],
      },
    },
  ]);

  assert.match(prompt, /```mcp-call/);
  assert.match(prompt, /### Server: fs/);
  assert.match(prompt, /`fs__read_file`/);
  assert.match(prompt, /path\*: string/);
});

test('truncateText and formatToolResult preserve head/tail and neutralize inner fences', () => {
  const long = 'A'.repeat(100) + 'MIDDLE' + 'B'.repeat(100);
  const truncated = truncateText(long, 60);
  assert.match(truncated, /^A+/);
  assert.match(truncated, /truncated 146 chars/);
  assert.match(truncated, /B+$/);

  const formatted = formatToolResult({
    ok: true,
    callId: 'c1',
    server: 'fs',
    tool: 'read_file',
    toolId: 'fs__read_file',
    isError: false,
    content: '```js\nconsole.log(1)\n```',
    durationMs: 12,
  });

  assert.match(formatted, /^```mcp-result/);
  assert.match(formatted, /status: ok/);
  assert.ok(!formatted.includes('```js'));

  const batch = formatBatchToolResults([
    {
      ok: true,
      callId: 'c1',
      server: 'a',
      tool: 't1',
      toolId: 'a__t1',
      isError: false,
      content: 'one',
      durationMs: 5,
    },
    {
      ok: false,
      callId: 'c2',
      server: 'a',
      tool: 't2',
      toolId: 'a__t2',
      isError: true,
      content: '',
      error: 'boom',
      durationMs: 8,
    },
  ]);
  assert.match(batch, /results \(2\)/);
  assert.match(batch, /status: error/);
  assert.match(batch, /boom/);
});

test('resolveThinkingLevelSelection matches tiers, downgrades cleanly, and supports max', () => {
  const webOptions = [
    { id: 't-low', name: '低', description: '快速、高效', selected: true, disabled: false },
    { id: 't-med', name: '中', description: '深度适中', selected: false, disabled: false },
    { id: 't-high', name: '高', description: '超级详尽', selected: false, disabled: false },
  ];

  // Exact Chinese/English and id matches.
  const lowRes = resolveThinkingLevelSelection('low', webOptions);
  assert.equal(lowRes.matched?.name, '低');
  assert.equal(lowRes.exact, true);
  assert.equal(lowRes.downgraded, false);

  const medRes = resolveThinkingLevelSelection('medium', webOptions);
  assert.equal(medRes.matched?.name, '中');
  assert.equal(medRes.exact, true);

  const highRes = resolveThinkingLevelSelection('High', webOptions);
  assert.equal(highRes.matched?.name, '高');
  assert.equal(highRes.exact, true);

  const byId = resolveThinkingLevelSelection('t-med', webOptions);
  assert.equal(byId.matched?.name, '中');
  assert.equal(byId.exact, true);

  // xhigh downgrades to closest lower enabled tier (高).
  const xhighDowngrade = resolveThinkingLevelSelection('xhigh', webOptions);
  assert.equal(xhighDowngrade.matched?.name, '高');
  assert.equal(xhighDowngrade.exact, false);
  assert.equal(xhighDowngrade.downgraded, true);
  assert.ok(xhighDowngrade.reason);

  // max picks highest enabled tier with no warning/downgrade.
  const maxRes = resolveThinkingLevelSelection('max', webOptions);
  assert.equal(maxRes.matched?.name, '高');
  assert.equal(maxRes.exact, true);
  assert.equal(maxRes.downgraded, false);

  // minimal falls back to closest available higher tier (低).
  const minRes = resolveThinkingLevelSelection('minimal', webOptions);
  assert.equal(minRes.matched?.name, '低');
  assert.equal(minRes.exact, false);
  assert.equal(minRes.downgraded, false);

  // 极高 must classify as rank 4 (NOT rank 3 / 高).
  assert.equal(classifyThinkingOptionRank({ name: '极高' }), 4);
  assert.equal(classifyThinkingOptionRank({ name: '中', description: '深度适中' }), 2);
  assert.equal(classifyThinkingOptionRank({ name: '高', description: '超级详尽' }), 3);
  const withXhigh = [...webOptions, { name: '极高', description: '最大推理', disabled: false }];
  const xhighExact = resolveThinkingLevelSelection('xhigh', withXhigh);
  assert.equal(xhighExact.matched?.name, '极高');
  assert.equal(xhighExact.exact, true);
  assert.equal(xhighExact.downgraded, false);

  const maxWithXhigh = resolveThinkingLevelSelection('max', withXhigh);
  assert.equal(maxWithXhigh.matched?.name, '极高');
  assert.equal(maxWithXhigh.exact, true);

  // Disabled options are skipped for both downgrade and max.
  const lockedTop = [
    { name: '低', description: '快速、高效', disabled: false },
    { name: '中', description: '深度适中', disabled: false },
    { name: '高', description: '超级详尽', disabled: true },
    { name: '极高', description: '最大推理', disabled: true },
  ];
  const highLocked = resolveThinkingLevelSelection('high', lockedTop);
  assert.equal(highLocked.matched?.name, '中');
  assert.equal(highLocked.exact, false);
  assert.equal(highLocked.downgraded, true);

  const maxLocked = resolveThinkingLevelSelection('max', lockedTop);
  assert.equal(maxLocked.matched?.name, '中');
  assert.equal(maxLocked.exact, true);
  assert.equal(maxLocked.downgraded, false);

  // Positional fallback for unrecognized localized labels.
  const unknownLabels = [
    { name: 'A', disabled: false },
    { name: 'B', disabled: false },
    { name: 'C', disabled: false },
  ];
  assert.equal(resolveThinkingLevelSelection('max', unknownLabels).matched?.name, 'C');
  assert.equal(resolveThinkingLevelSelection('low', unknownLabels).matched?.name, 'A');

  // Empty or all-disabled options return null.
  assert.equal(resolveThinkingLevelSelection('high', []).matched, null);
  assert.equal(
    resolveThinkingLevelSelection('high', [{ name: '高', disabled: true }]).matched,
    null,
  );
});

test('splitModelAndThinkingLabel strips thinking suffixes without splitting exact model names', () => {
  const models = [
    { name: '自动', selected: false, disabled: false },
    { name: 'Neon', selected: true, disabled: false },
    { name: 'Gemini 3.1 Pro', selected: false, disabled: false },
    { name: 'Fast Low', selected: false, disabled: false },
  ];
  const levels = [
    { id: 't-low', name: '低', selected: true, disabled: false },
    { id: 't-high', name: '高', selected: false, disabled: false },
  ];

  assert.deepEqual(splitModelAndThinkingLabel('Neon', models, levels), { model: 'Neon' });
  assert.deepEqual(splitModelAndThinkingLabel('Neon 高', models, levels), {
    model: 'Neon',
    thinkingLevel: '高',
  });
  assert.deepEqual(splitModelAndThinkingLabel('Neon High', models, levels), {
    model: 'Neon',
    thinkingLevel: 'High',
  });
  assert.deepEqual(splitModelAndThinkingLabel('Gemini 3.1 Pro High', models, levels), {
    model: 'Gemini 3.1 Pro',
    thinkingLevel: 'High',
  });
  assert.deepEqual(splitModelAndThinkingLabel('自动', models, levels), { model: '自动' });
  // Model name that naturally ends with a tier word must stay intact when matched exactly.
  assert.deepEqual(splitModelAndThinkingLabel('Fast Low', models, levels), { model: 'Fast Low' });
});

test('syncThinkingOptionSelection updates selected flags or leaves unmatched lists unchanged', () => {
  const levels = [
    { id: 't-low', name: '低', selected: true, disabled: false },
    { id: 't-med', name: '中', selected: false, disabled: false },
    { id: 't-high', name: '高', selected: false, disabled: false },
  ];

  const switched = syncThinkingOptionSelection(levels, '高');
  assert.deepEqual(
    switched.map((opt) => [opt.name, opt.selected]),
    [
      ['低', false],
      ['中', false],
      ['高', true],
    ],
  );
  // Original array must not be mutated.
  assert.equal(levels[0].selected, true);

  const byId = syncThinkingOptionSelection(levels, 't-med');
  assert.equal(byId[1].selected, true);
  assert.equal(byId[0].selected, false);

  const unmatched = syncThinkingOptionSelection(levels, 'nonexistent');
  assert.equal(unmatched, levels);
});

test('syncModelOptionSelection updates selected flags without mutating original list', () => {
  const models = [
    { id: 'm-auto', name: '自动', description: '自适应', selected: false, disabled: false },
    { id: 'm-helium', name: 'Helium', description: '日常', selected: true, disabled: false },
    { id: 'm-neon', name: 'Neon', description: '分析', selected: false, disabled: false },
  ];

  const byName = syncModelOptionSelection(models, 'neon');
  assert.deepEqual(
    byName.map((opt) => [opt.name, opt.selected]),
    [
      ['自动', false],
      ['Helium', false],
      ['Neon', true],
    ],
  );
  assert.equal(models[1].selected, true);

  const byId = syncModelOptionSelection(models, 'm-auto');
  assert.equal(byId[0].selected, true);
  assert.equal(byId[1].selected, false);

  assert.equal(syncModelOptionSelection(models, 'unknown'), models);
  assert.equal(syncModelOptionSelection(undefined, 'Neon'), undefined);
});
