import type { AggregatedTool, ParsedToolCall, ToolCallResult } from './types.js';

const EXPLICIT_LANG_RE = /^(?:mcp[-_]?call|mcp[-_]?tool[-_]?call)$/i;
const JSON_LANG_RE = /^(?:json|jsonc|javascript|js|text|plaintext|code)?$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function splitToolName(
  rawTool: string,
  explicitServer?: string,
): { serverName?: string; toolName: string } {
  const trimmedTool = rawTool.trim();
  if (explicitServer && explicitServer.trim().length > 0) {
    const server = explicitServer.trim();
    const prefix = `${server}__`;
    const toolName = trimmedTool.startsWith(prefix)
      ? trimmedTool.slice(prefix.length)
      : trimmedTool;
    return { serverName: server, toolName };
  }

  const sepIdx = trimmedTool.indexOf('__');
  if (sepIdx > 0 && sepIdx < trimmedTool.length - 2) {
    return {
      serverName: trimmedTool.slice(0, sepIdx),
      toolName: trimmedTool.slice(sepIdx + 2),
    };
  }

  return { toolName: trimmedTool };
}

function normalizeCallObject(
  obj: unknown,
  rawBlock: string,
  index: number,
  explicitLang: boolean,
): ParsedToolCall | null {
  if (!isRecord(obj)) return null;

  const hasTool = typeof obj.tool === 'string' && obj.tool.trim().length > 0;
  const hasName = typeof obj.name === 'string' && obj.name.trim().length > 0;
  const rawTool = hasTool ? (obj.tool as string) : hasName && explicitLang ? (obj.name as string) : '';
  if (!rawTool) return null;

  const hasArgumentsField = 'arguments' in obj;
  const hasArgsField = 'args' in obj;
  const hasMcpFlag = obj.mcp_call === true;

  if (!explicitLang) {
    // Be strict when language header is missing or generic JSON to avoid false positives.
    if (!hasTool) return null;
    if (!hasMcpFlag && !(hasArgumentsField && isRecord(obj.arguments))) return null;
  }

  const rawArgs = hasArgumentsField ? obj.arguments : hasArgsField ? obj.args : {};
  const args = isRecord(rawArgs) ? rawArgs : {};

  const explicitServer = typeof obj.server === 'string' ? obj.server : undefined;
  const { serverName, toolName } = splitToolName(rawTool, explicitServer);
  if (!toolName) return null;

  const id =
    typeof obj.id === 'string' && obj.id.trim().length > 0
      ? obj.id.trim()
      : `call_${index + 1}`;

  return {
    id,
    rawTool: rawTool.trim(),
    serverName,
    toolName,
    arguments: args,
    rawBlock,
  };
}

/**
 * Parse a single code block (as extracted from Gemini Web DOM or Markdown fence).
 * Returns [] safely for non-matching blocks or incomplete/streaming JSON.
 */
export function parseToolCallBlock(
  lang: string,
  code: string,
  indexOffset = 0,
): ParsedToolCall[] {
  const normalizedLang = lang.trim().toLowerCase();
  const isExplicit = EXPLICIT_LANG_RE.test(normalizedLang);
  const isPossibleJson = JSON_LANG_RE.test(normalizedLang);

  if (!isExplicit && !isPossibleJson) return [];

  const trimmed = code.trim();
  if (!trimmed) return [];
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return [];

  // Quick pre-filter for non-explicit blocks to avoid noisy JSON.parse calls.
  if (!isExplicit && !trimmed.includes('"tool"') && !trimmed.includes('"mcp_call"')) {
    return [];
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    // Streaming or malformed JSON — ignore safely.
    return [];
  }

  const items = Array.isArray(parsed) ? parsed : [parsed];
  const calls: ParsedToolCall[] = [];
  for (let i = 0; i < items.length; i++) {
    const call = normalizeCallObject(items[i], trimmed, indexOffset + i, isExplicit);
    if (call) calls.push(call);
  }
  return calls;
}

/**
 * Parse all fenced MCP tool call blocks from raw markdown text.
 */
export function parseToolCalls(markdownText: string): ParsedToolCall[] {
  const calls: ParsedToolCall[] = [];
  const fenceRe = /```([^\r\n`]*)\r?\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  while ((match = fenceRe.exec(markdownText)) !== null) {
    const lang = match[1] ?? '';
    const code = match[2] ?? '';
    const parsed = parseToolCallBlock(lang, code, calls.length);
    if (parsed.length > 0) {
      calls.push(...parsed);
    }
  }
  return calls;
}

export function resolveToolRef(
  call: { serverName?: string; toolName: string; rawTool?: string },
  tools: AggregatedTool[],
): { tool?: AggregatedTool; error?: string } {
  if (call.rawTool) {
    const exactId = tools.find((t) => t.id === call.rawTool);
    if (exactId) return { tool: exactId };
  }

  if (call.serverName) {
    const exactPair = tools.find(
      (t) => t.serverName === call.serverName && t.toolName === call.toolName,
    );
    if (exactPair) return { tool: exactPair };
    return {
      error: `Tool "${call.serverName}__${call.toolName}" not found.`,
    };
  }

  const matches = tools.filter((t) => t.toolName === call.toolName);
  if (matches.length === 1) return { tool: matches[0] };
  if (matches.length > 1) {
    const candidates = matches.map((t) => t.id).join(', ');
    return {
      error: `Tool "${call.toolName}" is ambiguous across multiple servers. Specify one of: ${candidates}`,
    };
  }

  return { error: `Tool "${call.toolName}" not found.` };
}

function summarizeSchema(schema: Record<string, unknown>): string {
  const props = isRecord(schema.properties) ? schema.properties : null;
  if (!props || Object.keys(props).length === 0) return '{}';

  const requiredSet = new Set<string>(
    Array.isArray(schema.required)
      ? schema.required.filter((item): item is string => typeof item === 'string')
      : [],
  );

  const parts: string[] = [];
  for (const [key, def] of Object.entries(props)) {
    const requiredMark = requiredSet.has(key) ? '*' : '?';
    let typeLabel = 'any';
    let desc = '';
    if (isRecord(def)) {
      if (typeof def.type === 'string') {
        typeLabel = def.type;
      } else if (Array.isArray(def.type)) {
        typeLabel = def.type.join('|');
      } else if (Array.isArray(def.enum)) {
        typeLabel = def.enum.map((v) => JSON.stringify(v)).join('|');
      }
      if (typeof def.description === 'string' && def.description.trim()) {
        const clean = def.description.replace(/\s+/g, ' ').trim();
        desc = clean.length > 80 ? `${clean.slice(0, 77)}...` : clean;
      }
    }
    parts.push(desc ? `${key}${requiredMark}: ${typeLabel} (${desc})` : `${key}${requiredMark}: ${typeLabel}`);
  }
  return `{ ${parts.join(', ')} }`;
}

export function buildSystemPrompt(
  tools: AggregatedTool[],
  options?: { extraInstructions?: string },
): string {
  const lines: string[] = [
    'You have access to external local tools via MCP (Model Context Protocol).',
    'To call a tool, output a fenced code block with language `mcp-call` containing valid JSON:',
    '',
    '```mcp-call',
    '{"id":"call_1","tool":"<server>__<tool>","arguments":{}}',
    '```',
    '',
    'Rules:',
    '- Only output valid JSON inside `mcp-call` blocks. Do not add comments.',
    '- You may emit multiple `mcp-call` blocks (or a JSON array in one block) to call tools in parallel.',
    '- After emitting tool call(s), stop and wait for the `mcp-result` response before proceeding.',
    '- Required parameters are marked with `*`; optional parameters are marked with `?`.',
  ];

  if (options?.extraInstructions?.trim()) {
    lines.push('', options.extraInstructions.trim());
  }

  lines.push('', 'Available Tools:');

  if (tools.length === 0) {
    lines.push('(No tools currently enabled or connected.)');
    return lines.join('\n');
  }

  const grouped = new Map<string, AggregatedTool[]>();
  for (const tool of tools) {
    const list = grouped.get(tool.serverName) ?? [];
    list.push(tool);
    grouped.set(tool.serverName, list);
  }

  const sortedServers = [...grouped.keys()].sort((a, b) => a.localeCompare(b));
  for (const serverName of sortedServers) {
    lines.push('', `### Server: ${serverName}`);
    const serverTools = (grouped.get(serverName) ?? []).sort((a, b) =>
      a.toolName.localeCompare(b.toolName),
    );
    for (const tool of serverTools) {
      const desc = tool.description.replace(/\s+/g, ' ').trim() || 'No description';
      const shortDesc = desc.length > 160 ? `${desc.slice(0, 157)}...` : desc;
      lines.push(`- \`${tool.id}\`: ${shortDesc}`);
      lines.push(`  args: ${summarizeSchema(tool.inputSchema)}`);
    }
  }

  return lines.join('\n');
}

export function truncateText(text: string, maxChars: number): string {
  if (maxChars <= 0 || text.length <= maxChars) return text;
  const omitted = text.length - maxChars;
  const headLen = Math.max(1, Math.floor(maxChars * 0.65));
  const tailLen = Math.max(0, maxChars - headLen);
  const head = text.slice(0, headLen);
  const tail = tailLen > 0 ? text.slice(text.length - tailLen) : '';
  return `${head}\n... [truncated ${omitted} chars] ...\n${tail}`;
}

export function formatToolResult(result: ToolCallResult, maxChars = 16000): string {
  const status = result.ok && !result.isError ? 'ok' : 'error';
  const rawBody = result.ok
    ? result.content || '(empty output)'
    : result.error || result.content || 'Unknown error';
  const body = truncateText(rawBody, maxChars);
  // Avoid prematurely closing outer fence if tool output contains triple backticks.
  const safeBody = body.replace(/```/g, '``\u200b`');

  return [
    '```mcp-result',
    `id: ${result.callId}`,
    `tool: ${result.toolId}`,
    `status: ${status}`,
    `duration_ms: ${result.durationMs}`,
    '---',
    safeBody,
    '```',
  ].join('\n');
}

export function formatBatchToolResults(
  results: ToolCallResult[],
  maxChars = 16000,
): string {
  if (results.length === 0) return '';
  const perResultLimit =
    results.length > 1 ? Math.max(1000, Math.floor(maxChars / results.length)) : maxChars;
  const header =
    results.length === 1
      ? 'MCP tool execution result:'
      : `MCP tool execution results (${results.length}):`;
  const blocks = results.map((r) => formatToolResult(r, perResultLimit));
  return `${header}\n\n${blocks.join('\n\n')}`;
}
