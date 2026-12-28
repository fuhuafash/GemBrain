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
