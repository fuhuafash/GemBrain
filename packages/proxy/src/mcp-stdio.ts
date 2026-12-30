#!/usr/bin/env node
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  classifyChatMode,
  classifyWebTool,
  type BridgeJobResult,
  type BridgeStatus,
} from '@gemini-mcp/shared';
import { createMcpServerFromBackend } from './mcp-bridge-server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PROXY_URL = 'http://127.0.0.1:3006';

const proxyUrl = (process.env.GEMINI_MCP_PROXY_URL || DEFAULT_PROXY_URL).trim().replace(/\/+$/, '');
const authToken = process.env.GEMINI_MCP_PROXY_TOKEN?.trim() || '';

function buildHeaders(hasBody = false): Record<string, string> {
  const headers: Record<string, string> = {};
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  if (hasBody) headers['Content-Type'] = 'application/json';
  return headers;
}

async function isProxyHealthy(): Promise<boolean> {
  try {
    const res = await fetch(`${proxyUrl}/health`, {
      signal: AbortSignal.timeout(1500),
    });
    return res.ok;
  } catch {
    return false;
  }
}

let startingProxyPromise: Promise<void> | null = null;

async function startProxyAndWait(): Promise<void> {
  if (await isProxyHealthy()) return;

  const parsed = new URL(proxyUrl);
  const isLocal = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
  if (!isLocal) {
    throw new Error(`Remote GemBridge Proxy is unreachable: ${proxyUrl}`);
  }

  const cliPath = path.join(__dirname, 'cli.js');
  const repoRoot = path.resolve(__dirname, '../../..');
  const port = parsed.port || '3006';
  const args = [cliPath, '--host', parsed.hostname, '--port', port];
  if (authToken) {
    args.push('--token', authToken);
  }

  console.error(`[gemini-web-mcp] Starting local proxy at ${proxyUrl}...`);
  const child = spawn(process.execPath, args, {
    cwd: repoRoot,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();

  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 250));
    if (await isProxyHealthy()) return;
  }
  throw new Error(`Timed out waiting for GemBridge Proxy to start at ${proxyUrl}`);
}

async function ensureProxyRunning(): Promise<void> {
  if (await isProxyHealthy()) return;
  if (!startingProxyPromise) {
    startingProxyPromise = startProxyAndWait().finally(() => {
      startingProxyPromise = null;
    });
  }
  return startingProxyPromise;
}

async function callProxy<T>(
  endpoint: string,
  options?: { method?: string; body?: unknown; timeoutMs?: number },
): Promise<T> {
  await ensureProxyRunning();
  const res = await fetch(`${proxyUrl}${endpoint}`, {
    method: options?.method ?? 'GET',
    headers: buildHeaders(options?.body !== undefined),
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(options?.timeoutMs ?? 200000),
  });
  const text = await res.text();
  let parsed: unknown = {};
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(
        `Unexpected non-JSON response from ${proxyUrl}${endpoint} (HTTP ${res.status}): ${text.slice(0, 160)}`,
      );
    }
  }
  if (!res.ok) {
    const errMsg =
      parsed && typeof parsed === 'object' && 'error' in parsed && typeof parsed.error === 'string'
        ? parsed.error
        : `HTTP ${res.status}`;
    throw new Error(errMsg);
  }
  return parsed as T;
}

const server = createMcpServerFromBackend({
  getStatus: async (opts) => {
    try {
      if (opts?.refreshModels) {
        await callProxy<BridgeJobResult>('/api/bridge/models', {
          method: 'POST',
          body: {},
          timeoutMs: 20000,
        }).catch((err) => {
          console.error(`[gemini-web-mcp] Model refresh error: ${(err as Error).message}`);
        });
      }
      return await callProxy<BridgeStatus>('/api/bridge/status', { timeoutMs: 10000 });
    } catch (err) {
      console.error(`[gemini-web-mcp] Status check error: ${(err as Error).message}`);
      return {
        connected: false,
        activeTabs: 0,
        busy: false,
      };
    }
  },
  ask: async (opts) => {
    const isLongRunning =
      (opts.mode ? classifyChatMode(opts.mode) === 'task' : false) ||
      (opts.webTool ? classifyWebTool(opts.webTool) === 'deep-research' : false);
    const effectiveTimeoutMs = opts.timeoutMs ?? (isLongRunning ? 300000 : 180000);
    try {
      return await callProxy<BridgeJobResult>('/api/bridge/ask', {
        method: 'POST',
        body: {
          prompt: opts.prompt,
          newChat: opts.newChat,
          ...(opts.model ? { model: opts.model } : {}),
          ...(opts.thinkingLevel ? { thinkingLevel: opts.thinkingLevel } : {}),
          ...(opts.mode ? { mode: opts.mode } : {}),
          ...(opts.webTool ? { webTool: opts.webTool } : {}),
          ...(opts.files && opts.files.length > 0 ? { files: opts.files } : {}),
          ...(opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
        },
        timeoutMs: effectiveTimeoutMs + 15000,
      });
    } catch (err) {
      return {
        ok: false,
        error: (err as Error).message,
        durationMs: 0,
      };
    }
  },
  newChat: async (timeoutMs = 30000) => {
    try {
      return await callProxy<BridgeJobResult>('/api/bridge/new-chat', {
        method: 'POST',
        body: {},
        timeoutMs: timeoutMs + 10000,
      });
    } catch (err) {
      return {
        ok: false,
        error: (err as Error).message,
        durationMs: 0,
      };
    }
  },
});

const transport = new StdioServerTransport();
await server.connect(transport);
console.error('[gemini-web-mcp] Stdio MCP bridge ready.');
