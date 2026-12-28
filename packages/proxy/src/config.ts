import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  McpConfigFile,
  McpServerConfig,
  RemoteServerConfig,
  StdioServerConfig,
  TransportType,
} from '@gemini-mcp/shared';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asStringRecord(value: unknown, field: string, name: string): Record<string, string> | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) {
    throw new Error(`Server "${name}": "${field}" must be an object of string key/value pairs.`);
  }
  const result: Record<string, string> = {};
  for (const [k, v] of Object.entries(value)) {
    if (typeof v !== 'string') {
      throw new Error(`Server "${name}": "${field}.${k}" must be a string.`);
    }
    result[k] = v;
  }
  return result;
}

export function inferTransport(config: McpServerConfig): TransportType {
  if (config.type) return config.type;
  if ('command' in config && typeof config.command === 'string') return 'stdio';
  return 'http';
}

export function isStdioConfig(config: McpServerConfig): config is StdioServerConfig {
  return inferTransport(config) === 'stdio';
}

export function validateConfig(raw: unknown): McpConfigFile {
  if (!isRecord(raw) || !isRecord(raw.mcpServers)) {
    throw new Error('Invalid config: root object must contain an "mcpServers" object.');
  }

  const normalized: Record<string, McpServerConfig> = {};

  for (const [name, entry] of Object.entries(raw.mcpServers)) {
    if (!name.trim()) {
      throw new Error('Invalid config: server name cannot be empty.');
    }
    if (!isRecord(entry)) {
      throw new Error(`Server "${name}": configuration must be an object.`);
    }

    const enabled = entry.enabled === undefined ? true : Boolean(entry.enabled);
    const timeoutMs =
      entry.timeoutMs === undefined
        ? 60000
        : typeof entry.timeoutMs === 'number' && entry.timeoutMs > 0
          ? entry.timeoutMs
          : (() => {
              throw new Error(`Server "${name}": "timeoutMs" must be a positive number.`);
            })();

    const rawType = typeof entry.type === 'string' ? entry.type.trim().toLowerCase() : undefined;
    const rawUrl =
      typeof entry.url === 'string' && entry.url.trim().length > 0
        ? entry.url.trim()
        : typeof entry.serverUrl === 'string' && entry.serverUrl.trim().length > 0
          ? entry.serverUrl.trim()
          : '';
    const hasCommand = typeof entry.command === 'string' && entry.command.trim().length > 0;
    const hasUrl = rawUrl.length > 0;

    let transport: TransportType;
    if (rawType === 'stdio' || rawType === 'streamable-http' || rawType === 'sse' || rawType === 'http') {
      transport = rawType;
    } else if (rawType === undefined) {
      if (hasCommand) transport = 'stdio';
      else if (hasUrl) transport = 'http';
      else throw new Error(`Server "${name}": specify either "command" (stdio) or "url" (http/sse).`);
    } else {
      throw new Error(
        `Server "${name}": unsupported type "${rawType}". Expected "stdio", "streamable-http", "sse", or "http".`,
      );
    }

    if (transport === 'stdio') {
      if (!hasCommand) {
        throw new Error(`Server "${name}": stdio server requires a non-empty "command".`);
      }
      let args: string[] | undefined;
      if (entry.args !== undefined) {
        if (!Array.isArray(entry.args) || !entry.args.every((a) => typeof a === 'string')) {
          throw new Error(`Server "${name}": "args" must be an array of strings.`);
        }
        args = entry.args;
      }
      const cwd =
        entry.cwd === undefined
          ? undefined
          : typeof entry.cwd === 'string'
            ? entry.cwd
            : (() => {
                throw new Error(`Server "${name}": "cwd" must be a string.`);
              })();

      normalized[name] = {
        type: 'stdio',
        command: (entry.command as string).trim(),
        args,
        env: asStringRecord(entry.env, 'env', name),
        cwd,
        enabled,
        timeoutMs,
      } satisfies StdioServerConfig;
    } else {
      if (!hasUrl) {
        throw new Error(`Server "${name}": "${transport}" server requires a non-empty "url".`);
      }
      try {
        // Validate URL syntax eagerly.
        new URL(rawUrl);
      } catch {
        throw new Error(`Server "${name}": invalid URL "${rawUrl}".`);
      }

      normalized[name] = {
        type: transport,
        url: rawUrl,
        headers: asStringRecord(entry.headers, 'headers', name),
        enabled,
        timeoutMs,
      } satisfies RemoteServerConfig;
    }
  }

  return { mcpServers: normalized };
}

export function loadConfig(configPath: string): McpConfigFile {
  const resolved = path.resolve(configPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Config file not found: ${resolved}`);
  }
  const rawText = fs.readFileSync(resolved, 'utf-8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    throw new Error(`Failed to parse JSON config (${resolved}): ${(err as Error).message}`);
  }
  return validateConfig(parsed);
}

export function getAntigravityConfigPath(): string {
  return path.join(os.homedir(), '.gemini', 'config', 'mcp_config.json');
}

export function isSelfServerEntry(
  name: string,
  config: McpServerConfig,
  port = 3006,
): boolean {
  if (name.trim().toLowerCase() === 'gemini-web') {
    return true;
  }
  if (isStdioConfig(config)) {
    const args = config.args ?? [];
    if (args.some((arg) => /(?:^|[\\/])mcp-stdio\.js$/i.test(arg))) {
      return true;
    }
    return false;
  }
  try {
    const parsed = new URL(config.url);
    const isLocalHost = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
    const effectivePort = parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80;
    if (isLocalHost && effectivePort === port && parsed.pathname.replace(/\/+$/, '') === '/mcp') {
      return true;
    }
  } catch {
    // Ignore malformed URLs here.
  }
  return false;
}

export interface MergedConfigOptions {
  configPath?: string;
  includeAntigravity?: boolean;
  antigravityConfigPath?: string;
  port?: number;
}

export interface MergedConfigResult {
  config: McpConfigFile;
  sources: string[];
}

export function loadMergedConfig(options: MergedConfigOptions = {}): MergedConfigResult {
  const port = options.port ?? 3006;
  const includeAntigravity = options.includeAntigravity !== false;
  const merged: Record<string, McpServerConfig> = {};
  const sources: string[] = [];

  if (includeAntigravity) {
    const agPath = options.antigravityConfigPath ?? getAntigravityConfigPath();
    if (fs.existsSync(agPath)) {
      try {
        const agConfig = loadConfig(agPath);
        for (const [name, entry] of Object.entries(agConfig.mcpServers)) {
          if (isSelfServerEntry(name, entry, port)) continue;
          merged[name] = entry;
        }
        sources.push(agPath);
      } catch (err) {
        console.warn(`[config] Skipping unreadable Antigravity config (${agPath}): ${(err as Error).message}`);
      }
    }
  }

  if (options.configPath) {
    const resolvedLocal = path.resolve(options.configPath);
    if (fs.existsSync(resolvedLocal)) {
      const localConfig = loadConfig(resolvedLocal);
      for (const [name, entry] of Object.entries(localConfig.mcpServers)) {
        if (isSelfServerEntry(name, entry, port)) continue;
        merged[name] = entry;
      }
      sources.push(resolvedLocal);
    }
  }

  return { config: { mcpServers: merged }, sources };
}
