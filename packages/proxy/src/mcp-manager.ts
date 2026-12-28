import { EventEmitter } from 'node:events';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import {
  makeToolId,
  resolveToolRef,
  type AggregatedTool,
  type McpConfigFile,
  type McpServerConfig,
  type RemoteServerConfig,
  type ServerState,
  type ServerStatus,
  type StatusResponse,
  type StdioServerConfig,
  type ToolCallRequest,
  type ToolCallResult,
  type TransportType,
} from '@gemini-mcp/shared';
import { inferTransport, isStdioConfig } from './config.js';

interface ManagedServer {
  name: string;
  config: McpServerConfig;
  transportType: TransportType;
  state: ServerState;
  client?: Client;
  tools: AggregatedTool[];
  error?: string;
  lastConnectedAt?: number;
}

const DEFAULT_TIMEOUT_MS = 60000;

function mergeEnv(extra?: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === 'string') env[k] = v;
  }
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      env[k] = v;
    }
  }
  return env;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function flattenContent(content: unknown): string {
  if (!Array.isArray(content)) {
    return typeof content === 'string' ? content : JSON.stringify(content ?? '', null, 2);
  }
  const parts: string[] = [];
  for (const item of content) {
    if (!item || typeof item !== 'object') {
      parts.push(String(item));
      continue;
    }
    const record = item as Record<string, unknown>;
    if (record.type === 'text' && typeof record.text === 'string') {
      parts.push(record.text);
    } else if (record.type === 'image') {
      const mime = typeof record.mimeType === 'string' ? record.mimeType : 'image/*';
      const data = typeof record.data === 'string' ? record.data : '';
      const bytes = data ? Math.floor((data.length * 3) / 4) : 0;
      parts.push(`[image: ${mime}, ~${bytes} bytes]`);
    } else if (record.type === 'resource' && record.resource && typeof record.resource === 'object') {
      const res = record.resource as Record<string, unknown>;
      if (typeof res.text === 'string') {
        parts.push(res.text);
      } else if (typeof res.uri === 'string') {
        parts.push(`[resource: ${res.uri}]`);
      } else {
        parts.push(JSON.stringify(res));
      }
    } else {
      parts.push(JSON.stringify(record));
    }
  }
  return parts.join('\n');
}

function buildErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

export class McpManager extends EventEmitter {
  private servers = new Map<string, ManagedServer>();
  private updatedAt = Date.now();
  private logger: (msg: string) => void;

  constructor(options?: { logger?: (msg: string) => void }) {
    super();
    this.logger = options?.logger ?? ((msg) => console.log(msg));
  }

  private emitChange(): void {
    this.updatedAt = Date.now();
    this.emit('change', this.getStatus());
  }

  private createClient(): Client {
    return new Client(
      { name: 'gemini-mcp-proxy', version: '0.1.0' },
      { capabilities: {} },
    );
  }

  private async closeClient(client?: Client): Promise<void> {
    if (!client) return;
    try {
      await client.close();
    } catch {
      // Ignore close errors during cleanup.
    }
  }

  private async connectStdio(
    name: string,
    config: StdioServerConfig,
    client = this.createClient(),
  ): Promise<Client> {
    const transport = new StdioClientTransport({
      command: config.command,
      args: config.args,
      env: mergeEnv(config.env),
      cwd: config.cwd,
      stderr: 'pipe',
    });

    if (transport.stderr) {
      transport.stderr.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf-8').trim();
        if (text) {
          this.logger(`[${name}:stderr] ${text}`);
        }
      });
    }

    await client.connect(transport);
    return client;
  }

  private async connectStreamableHttp(
    config: RemoteServerConfig,
    client = this.createClient(),
  ): Promise<Client> {
    const url = new URL(config.url);
    const transport = new StreamableHTTPClientTransport(
      url,
      config.headers ? { requestInit: { headers: config.headers } } : undefined,
    );
    await client.connect(transport);
    return client;
  }

  private async connectSse(
    config: RemoteServerConfig,
    client = this.createClient(),
  ): Promise<Client> {
    const url = new URL(config.url);
    const options: { requestInit?: RequestInit } = {};
    if (config.headers && Object.keys(config.headers).length > 0) {
      options.requestInit = { headers: config.headers };
    }
    const transport = new SSEClientTransport(url, options);
    await client.connect(transport);
    return client;
  }

  async connectServer(name: string, config: McpServerConfig): Promise<ServerStatus> {
    const existing = this.servers.get(name);
    if (existing?.client) {
      await this.closeClient(existing.client);
    }

    const transportType = inferTransport(config);
    const managed: ManagedServer = {
      name,
      config,
      transportType,
      state: config.enabled === false ? 'disabled' : 'connecting',
      tools: [],
    };
    this.servers.set(name, managed);
    this.emitChange();

    if (config.enabled === false) {
      return this.toServerStatus(managed);
    }

    const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    let client: Client | undefined;
    try {
      if (isStdioConfig(config)) {
        client = this.createClient();
        await withTimeout(
          this.connectStdio(name, config, client),
          timeoutMs,
          `Connecting to stdio server "${name}"`,
        );
        managed.transportType = 'stdio';
      } else if (transportType === 'streamable-http') {
        client = this.createClient();
        await withTimeout(
          this.connectStreamableHttp(config, client),
          timeoutMs,
          `Connecting to streamable-http server "${name}"`,
        );
        managed.transportType = 'streamable-http';
      } else if (transportType === 'sse') {
        client = this.createClient();
        await withTimeout(
          this.connectSse(config, client),
          timeoutMs,
          `Connecting to sse server "${name}"`,
        );
        managed.transportType = 'sse';
      } else {
        // Auto-detect remote transport: try Streamable HTTP first, fall back to legacy SSE.
        const streamClient = this.createClient();
        client = streamClient;
        try {
          await withTimeout(
            this.connectStreamableHttp(config, streamClient),
            timeoutMs,
            `Connecting to streamable-http server "${name}"`,
          );
          managed.transportType = 'streamable-http';
        } catch (streamErr) {
          await this.closeClient(streamClient);
          this.logger(
            `[${name}] Streamable HTTP failed (${buildErrorMessage(streamErr)}), falling back to SSE...`,
          );
          client = this.createClient();
          await withTimeout(
            this.connectSse(config, client),
            timeoutMs,
            `Connecting to sse server "${name}"`,
          );
          managed.transportType = 'sse';
        }
      }

      const listed = await withTimeout(
        client.listTools(),
        timeoutMs,
        `Listing tools for "${name}"`,
      );

      managed.client = client;
      managed.state = 'connected';
      managed.lastConnectedAt = Date.now();
      managed.error = undefined;
      managed.tools = (listed.tools ?? []).map((t) => ({
        id: makeToolId(name, t.name),
        serverName: name,
        toolName: t.name,
        description: t.description ?? '',
        inputSchema:
          t.inputSchema && typeof t.inputSchema === 'object'
            ? (t.inputSchema as Record<string, unknown>)
            : { type: 'object', properties: {} },
      }));

      this.logger(
        `[${name}] connected via ${managed.transportType} (${managed.tools.length} tools)`,
      );
    } catch (err) {
      await this.closeClient(client);
      managed.client = undefined;
      managed.state = 'error';
      managed.error = buildErrorMessage(err);
      managed.tools = [];
      this.logger(`[${name}] connection error: ${managed.error}`);
    }

    this.emitChange();
    return this.toServerStatus(managed);
  }

  async loadAndConnect(configFile: McpConfigFile): Promise<StatusResponse> {
    await this.closeAll();
    const entries = Object.entries(configFile.mcpServers);
    await Promise.all(entries.map(([name, cfg]) => this.connectServer(name, cfg)));
    return this.getStatus();
  }

  async reconnectServer(name: string): Promise<ServerStatus | undefined> {
    const existing = this.servers.get(name);
    if (!existing) return undefined;
    return this.connectServer(name, existing.config);
  }

  async closeAll(): Promise<void> {
    const closers = [...this.servers.values()].map((s) => this.closeClient(s.client));
    await Promise.all(closers);
    this.servers.clear();
    this.emitChange();
  }

  private toServerStatus(server: ManagedServer): ServerStatus {
    return {
      name: server.name,
      transport: server.transportType,
      state: server.state,
      toolCount: server.tools.length,
      error: server.error,
      lastConnectedAt: server.lastConnectedAt,
    };
  }

  getTools(): AggregatedTool[] {
    const tools: AggregatedTool[] = [];
    for (const server of this.servers.values()) {
      if (server.state === 'connected') {
        tools.push(...server.tools);
      }
    }
    return tools.sort((a, b) => a.id.localeCompare(b.id));
  }

  getStatus(): StatusResponse {
    const servers = [...this.servers.values()]
      .map((s) => this.toServerStatus(s))
      .sort((a, b) => a.name.localeCompare(b.name));
    return {
      servers,
      tools: this.getTools(),
      updatedAt: this.updatedAt,
    };
  }

  async callTool(req: ToolCallRequest): Promise<ToolCallResult> {
    const startedAt = Date.now();
    const callId = req.callId?.trim() || `call_${startedAt}`;
    const rawTool = req.tool?.trim() ?? '';

    if (!rawTool) {
      return {
        ok: false,
        callId,
        server: req.server ?? '',
        tool: '',
        toolId: '',
        isError: true,
        content: '',
        durationMs: Date.now() - startedAt,
        error: 'Missing required field "tool".',
      };
    }

    let serverName = req.server?.trim() || undefined;
    let toolName = rawTool;
    if (!serverName) {
      const sepIdx = rawTool.indexOf('__');
      if (sepIdx > 0 && sepIdx < rawTool.length - 2) {
        serverName = rawTool.slice(0, sepIdx);
        toolName = rawTool.slice(sepIdx + 2);
      }
    } else if (toolName.startsWith(`${serverName}__`)) {
      toolName = toolName.slice(serverName.length + 2);
    }

    const resolved = resolveToolRef({ serverName, toolName, rawTool }, this.getTools());
    if (!resolved.tool) {
      return {
        ok: false,
        callId,
        server: serverName ?? '',
        tool: toolName,
        toolId: serverName ? makeToolId(serverName, toolName) : rawTool,
        isError: true,
        content: '',
        durationMs: Date.now() - startedAt,
        error: resolved.error ?? `Tool "${rawTool}" not found.`,
      };
    }

    const target = this.servers.get(resolved.tool.serverName);
    if (!target || target.state !== 'connected' || !target.client) {
      return {
        ok: false,
        callId,
        server: resolved.tool.serverName,
        tool: resolved.tool.toolName,
        toolId: resolved.tool.id,
        isError: true,
        content: '',
        durationMs: Date.now() - startedAt,
        error: `Server "${resolved.tool.serverName}" is not connected.`,
      };
    }

    const timeoutMs = target.config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    try {
      const result = await withTimeout(
        target.client.callTool({
          name: resolved.tool.toolName,
          arguments: req.arguments ?? {},
        }),
        timeoutMs,
        `Calling tool "${resolved.tool.id}"`,
      );

      const content = flattenContent(result.content);
      const isError = Boolean(result.isError);
      return {
        ok: true,
        callId,
        server: resolved.tool.serverName,
        tool: resolved.tool.toolName,
        toolId: resolved.tool.id,
        isError,
        content,
        durationMs: Date.now() - startedAt,
        ...(isError ? { error: content } : {}),
      };
    } catch (err) {
      return {
        ok: false,
        callId,
        server: resolved.tool.serverName,
        tool: resolved.tool.toolName,
        toolId: resolved.tool.id,
        isError: true,
        content: '',
        durationMs: Date.now() - startedAt,
        error: buildErrorMessage(err),
      };
    }
  }
}
