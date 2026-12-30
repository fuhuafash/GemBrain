import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type {
  BridgeJobResult,
  BridgeModelOption,
  BridgeWebToolOption,
  HealthResponse,
  ReconnectResponse,
  ReloadResponse,
  StatusResponse,
  ToolCallRequest,
} from '@gemini-mcp/shared';
import type { BridgeManager } from './bridge-manager.js';
import { createBridgeMcpServer } from './mcp-bridge-server.js';
import type { McpManager } from './mcp-manager.js';

function readBuildVersion(): string {
  try {
    const versionPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'version.json');
    const parsed = JSON.parse(fs.readFileSync(versionPath, 'utf-8')) as { version?: unknown };
    if (typeof parsed.version === 'string' && parsed.version.trim()) {
      return parsed.version.trim();
    }
  } catch {
    // Fall back to default version when version.json is unavailable.
  }
  return '0.1.1';
}

const VERSION = readBuildVersion();
const MAX_BODY_BYTES = 5 * 1024 * 1024;
const MAX_FILE_CHUNK_BYTES = 4 * 1024 * 1024;
const SSE_HEARTBEAT_MS = 25000;

export interface ProxyServerOptions {
  authToken?: string;
  reloadFn?: () => Promise<StatusResponse>;
  bridge?: BridgeManager;
  configSourcesFn?: () => string[];
}

function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  if (origin.startsWith('chrome-extension://')) return true;
  if (origin === 'https://gemini.google.com') return true;
  if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) return true;
  return false;
}

function setCorsHeaders(req: http.IncomingMessage, res: http.ServerResponse): void {
  const origin = req.headers.origin;
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, mcp-session-id, mcp-protocol-version');
  res.setHeader('Access-Control-Max-Age', '86400');
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readJsonBody<T>(req: http.IncomingMessage): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;

    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        req.destroy();
        reject(Object.assign(new Error('Request body exceeds 5MB limit.'), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf-8').trim();
      if (!text) {
        resolve({} as T);
        return;
      }
      try {
        resolve(JSON.parse(text) as T);
      } catch {
        reject(Object.assign(new Error('Invalid JSON request body.'), { statusCode: 400 }));
      }
    });

    req.on('error', reject);
  });
}

function sanitizeModelOptions(raw: unknown): BridgeModelOption[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: BridgeModelOption[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.name !== 'string' || !obj.name.trim()) continue;
    out.push({
      ...(typeof obj.id === 'string' && obj.id.trim() ? { id: obj.id.trim() } : {}),
      name: obj.name.trim(),
      ...(typeof obj.description === 'string' && obj.description.trim()
        ? { description: obj.description.trim() }
        : {}),
      ...(typeof obj.selected === 'boolean' ? { selected: obj.selected } : {}),
      ...(typeof obj.disabled === 'boolean' ? { disabled: obj.disabled } : {}),
    });
  }
  return out;
}

function sanitizeWebToolOptions(raw: unknown): BridgeWebToolOption[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: BridgeWebToolOption[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.name !== 'string' || !obj.name.trim()) continue;
    out.push({
      ...(typeof obj.id === 'string' && obj.id.trim() ? { id: obj.id.trim() } : {}),
      name: obj.name.trim(),
      ...(typeof obj.description === 'string' && obj.description.trim()
        ? { description: obj.description.trim() }
        : {}),
      ...(typeof obj.selected === 'boolean' ? { selected: obj.selected } : {}),
      ...(typeof obj.disabled === 'boolean' ? { disabled: obj.disabled } : {}),
      ...(obj.kind === 'tool' || obj.kind === 'toggle' ? { kind: obj.kind } : {}),
    });
  }
  return out;
}

function checkAuth(req: http.IncomingMessage, authToken?: string): boolean {
  if (!authToken) return true;
  const header = req.headers.authorization;
  if (!header) return false;
  return header === `Bearer ${authToken}`;
}

export function createProxyServer(
  manager: McpManager,
  options?: ProxyServerOptions,
): http.Server {
  const startedAt = Date.now();
  const authToken = options?.authToken?.trim() || undefined;
  const bridge = options?.bridge;
  const sseClients = new Set<http.ServerResponse>();

  const buildStatus = (): StatusResponse => ({
    ...manager.getStatus(),
    ...(bridge ? { bridge: bridge.getStatus() } : {}),
    ...(options?.configSourcesFn ? { configSources: options.configSourcesFn() } : {}),
  });

  const broadcastStatus = () => {
    const data = `event: status\ndata: ${JSON.stringify(buildStatus())}\n\n`;
    for (const res of sseClients) {
      if (!res.writableEnded) {
        res.write(data);
      }
    }
  };

  manager.on('change', broadcastStatus);
  bridge?.on('change', broadcastStatus);

  const heartbeat = setInterval(() => {
    for (const res of sseClients) {
      if (!res.writableEnded) {
        res.write(': ping\n\n');
      }
    }
  }, SSE_HEARTBEAT_MS);
  heartbeat.unref();

  const server = http.createServer(async (req, res) => {
    setCorsHeaders(req, res);

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const pathname = url.pathname;

    try {
      if (req.method === 'GET' && pathname === '/health') {
        const status = buildStatus();
        const health: HealthResponse = {
          ok: true,
          version: VERSION,
          uptimeMs: Date.now() - startedAt,
          authRequired: Boolean(authToken),
          connectedServers: status.servers.filter((s) => s.state === 'connected').length,
          totalServers: status.servers.length,
          toolCount: status.tools.length,
          bridgeConnected: Boolean(status.bridge?.connected),
        };
        sendJson(res, 200, health);
        return;
      }

      // Stateless Streamable HTTP MCP endpoint for Antigravity / external MCP clients.
      if (pathname === '/mcp') {
        if (!checkAuth(req, authToken)) {
          sendJson(res, 401, { ok: false, error: 'Unauthorized: invalid or missing Bearer token.' });
          return;
        }
        if (!bridge) {
          sendJson(res, 503, { ok: false, error: 'Gemini Web bridge is not enabled.' });
          return;
        }
        if (req.method !== 'POST') {
          res.writeHead(405);
          res.end();
          return;
        }
        const mcpServer = createBridgeMcpServer(bridge);
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
        });
        res.on('close', () => {
          void transport.close();
          void mcpServer.close();
        });
        await mcpServer.connect(transport);
        await transport.handleRequest(req, res);
        return;
      }

      if (pathname.startsWith('/api/')) {
        if (!checkAuth(req, authToken)) {
          sendJson(res, 401, { ok: false, error: 'Unauthorized: invalid or missing Bearer token.' });
          return;
        }
      }

      if (req.method === 'GET' && pathname === '/api/status') {
        sendJson(res, 200, buildStatus());
        return;
      }

      if (req.method === 'GET' && pathname === '/api/tools') {
        sendJson(res, 200, { tools: manager.getTools() });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/tools/call') {
        const payload = await readJsonBody<ToolCallRequest>(req);
        if (!payload || typeof payload.tool !== 'string') {
          sendJson(res, 400, { ok: false, error: 'Request must include string field "tool".' });
          return;
        }
        const result = await manager.callTool(payload);
        sendJson(res, 200, result);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/reload') {
        if (!options?.reloadFn) {
          sendJson(res, 400, { ok: false, error: 'Reload is not configured for this server.' });
          return;
        }
        await options.reloadFn();
        const response: ReloadResponse = { ok: true, status: buildStatus() };
        sendJson(res, 200, response);
        return;
      }

      const reconnectMatch = /^\/api\/servers\/([^/]+)\/reconnect$/.exec(pathname);
      if (req.method === 'POST' && reconnectMatch) {
        const name = decodeURIComponent(reconnectMatch[1]);
        const serverStatus = await manager.reconnectServer(name);
        if (!serverStatus) {
          sendJson(res, 404, { ok: false, error: `Server "${name}" not found.` });
          return;
        }
        const response: ReconnectResponse = {
          ok: serverStatus.state === 'connected',
          server: serverStatus,
          status: buildStatus(),
        };
        sendJson(res, 200, response);
        return;
      }

      // Bridge HTTP endpoints.
      if (pathname.startsWith('/api/bridge/')) {
        if (!bridge) {
          sendJson(res, 503, { ok: false, error: 'Gemini Web bridge is not enabled.' });
          return;
        }

        if (req.method === 'GET' && pathname === '/api/bridge/status') {
          sendJson(res, 200, bridge.getStatus());
          return;
        }

        if (req.method === 'POST' && pathname === '/api/bridge/poll') {
          const body = await readJsonBody<{
            tabId?: string;
            url?: string;
            title?: string;
            streaming?: boolean;
            hasDraft?: boolean;
            currentModel?: string;
            availableModels?: unknown;
            currentThinkingLevel?: string;
            availableThinkingLevels?: unknown;
            currentMode?: string;
            availableModes?: unknown;
            activeWebTool?: string;
            availableWebTools?: unknown;
            timeoutMs?: number;
          }>(req);
          const tabId = typeof body.tabId === 'string' && body.tabId.trim() ? body.tabId.trim() : 'default';
          const availableModels = sanitizeModelOptions(body.availableModels);
          const currentModel =
            typeof body.currentModel === 'string' && body.currentModel.trim()
              ? body.currentModel.trim()
              : undefined;
          const availableThinkingLevels = sanitizeModelOptions(body.availableThinkingLevels);
          const currentThinkingLevel =
            typeof body.currentThinkingLevel === 'string'
              ? body.currentThinkingLevel.trim()
              : undefined;
          const availableModes = sanitizeModelOptions(body.availableModes);
          const currentMode =
            typeof body.currentMode === 'string' && body.currentMode.trim()
              ? body.currentMode.trim()
              : undefined;
          const availableWebTools = sanitizeWebToolOptions(body.availableWebTools);
          const activeWebTool =
            typeof body.activeWebTool === 'string' ? body.activeWebTool.trim() : undefined;
          const ac = new AbortController();
          const onClose = () => {
            if (!res.writableEnded) {
              ac.abort();
            }
          };
          res.once('close', onClose);
          try {
            const job = await bridge.waitForNextJob(
              {
                tabId,
                url: typeof body.url === 'string' ? body.url : '',
                title: typeof body.title === 'string' ? body.title : '',
                streaming: Boolean(body.streaming),
                hasDraft: Boolean(body.hasDraft),
                ...(currentModel ? { currentModel } : {}),
                ...(availableModels !== undefined ? { availableModels } : {}),
                ...(currentThinkingLevel !== undefined ? { currentThinkingLevel } : {}),
                ...(availableThinkingLevels !== undefined ? { availableThinkingLevels } : {}),
                ...(currentMode ? { currentMode } : {}),
                ...(availableModes !== undefined ? { availableModes } : {}),
                ...(activeWebTool !== undefined ? { activeWebTool } : {}),
                ...(availableWebTools !== undefined ? { availableWebTools } : {}),
              },
              typeof body.timeoutMs === 'number' ? body.timeoutMs : 20000,
              ac.signal,
            );
            if (!res.writableEnded) {
              sendJson(res, 200, { job });
            }
          } finally {
            res.off('close', onClose);
          }
          return;
        }

        const fileMatch = /^\/api\/bridge\/jobs\/([^/]+)\/files\/([^/]+)$/.exec(pathname);
        if (req.method === 'GET' && fileMatch) {
          const jobId = decodeURIComponent(fileMatch[1]);
          const fileId = decodeURIComponent(fileMatch[2]);
          const staged = bridge.getStagedFile(jobId, fileId);
          if (!staged) {
            sendJson(res, 404, { ok: false, error: 'Staged job file not found or expired.' });
            return;
          }
          const rawOffset = Number(url.searchParams.get('offset') ?? '0');
          const rawLength = Number(url.searchParams.get('length') ?? String(MAX_FILE_CHUNK_BYTES));
          const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;
          const length =
            Number.isFinite(rawLength) && rawLength > 0
              ? Math.min(Math.floor(rawLength), MAX_FILE_CHUNK_BYTES)
              : MAX_FILE_CHUNK_BYTES;

          const fh = await fs.promises.open(staged.localPath, 'r');
          try {
            const stat = await fh.stat();
            const fileSize = stat.size;
            const toRead = offset >= fileSize ? 0 : Math.min(length, fileSize - offset);
            const buf = Buffer.alloc(toRead);
            let bytesRead = 0;
            if (toRead > 0) {
              const readRes = await fh.read(buf, 0, toRead, offset);
              bytesRead = readRes.bytesRead;
            }
            const slice = bytesRead === toRead ? buf : buf.subarray(0, bytesRead);
            const eof = offset + bytesRead >= fileSize;
            res.writeHead(200, {
              'Content-Type': 'application/octet-stream',
              'Content-Length': String(slice.length),
              'Cache-Control': 'no-store',
              'X-File-Size': String(fileSize),
              'X-File-Offset': String(offset),
              'X-File-EOF': eof ? '1' : '0',
            });
            res.end(slice);
          } finally {
            await fh.close();
          }
          return;
        }

        const progressMatch = /^\/api\/bridge\/jobs\/([^/]+)\/progress$/.exec(pathname);
        if (req.method === 'POST' && progressMatch) {
          const jobId = decodeURIComponent(progressMatch[1]);
          const body = await readJsonBody<{ phase?: string }>(req);
          const ok = bridge.reportProgress(jobId, typeof body.phase === 'string' ? body.phase : '');
          sendJson(res, 200, { ok });
          return;
        }

        const completeMatch = /^\/api\/bridge\/jobs\/([^/]+)\/complete$/.exec(pathname);
        if (req.method === 'POST' && completeMatch) {
          const jobId = decodeURIComponent(completeMatch[1]);
          const body = await readJsonBody<BridgeJobResult>(req);
          const ok = bridge.completeJob(jobId, body);
          sendJson(res, 200, { ok });
          return;
        }

        if (req.method === 'POST' && pathname === '/api/bridge/ask') {
          const body = await readJsonBody<{
            prompt?: string;
            newChat?: boolean;
            model?: string;
            thinkingLevel?: string;
            mode?: string;
            webTool?: string;
            files?: unknown;
            timeoutMs?: number;
          }>(req);
          const files = Array.isArray(body.files)
            ? body.files.filter((item): item is string => typeof item === 'string')
            : undefined;
          const result = await bridge.enqueueAsk({
            prompt: typeof body.prompt === 'string' ? body.prompt : '',
            newChat: Boolean(body.newChat),
            model: typeof body.model === 'string' ? body.model : undefined,
            thinkingLevel: typeof body.thinkingLevel === 'string' ? body.thinkingLevel : undefined,
            mode: typeof body.mode === 'string' ? body.mode : undefined,
            webTool: typeof body.webTool === 'string' ? body.webTool : undefined,
            ...(files && files.length > 0 ? { files } : {}),
            timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined,
          });
          sendJson(res, 200, result);
          return;
        }

        if (req.method === 'POST' && pathname === '/api/bridge/models') {
          const result = await bridge.enqueueListModels();
          sendJson(res, 200, result);
          return;
        }

        if (req.method === 'POST' && pathname === '/api/bridge/new-chat') {
          const result = await bridge.enqueueNewChat();
          sendJson(res, 200, result);
          return;
        }
      }

      if (req.method === 'GET' && pathname === '/api/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        });
        sseClients.add(res);
        res.write(`event: status\ndata: ${JSON.stringify(buildStatus())}\n\n`);
        req.on('close', () => {
          sseClients.delete(res);
        });
        return;
      }

      sendJson(res, 404, { ok: false, error: `Not found: ${req.method} ${pathname}` });
    } catch (err) {
      const statusCode =
        err && typeof err === 'object' && 'statusCode' in err && typeof err.statusCode === 'number'
          ? err.statusCode
          : 500;
      if (!res.headersSent) {
        sendJson(res, statusCode, {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  });

  server.on('close', () => {
    clearInterval(heartbeat);
    manager.off('change', broadcastStatus);
    bridge?.off('change', broadcastStatus);
    for (const res of sseClients) {
      if (!res.writableEnded) res.end();
    }
    sseClients.clear();
  });

  return server;
}
