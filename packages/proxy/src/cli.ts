#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { BridgeManager } from './bridge-manager.js';
import { getAntigravityConfigPath, loadMergedConfig } from './config.js';
import { McpManager } from './mcp-manager.js';
import { createProxyServer } from './server.js';

interface CliOptions {
  configPath: string;
  port: number;
  host: string;
  token?: string;
  watch: boolean;
  includeAntigravity: boolean;
}

function parseArgs(argv: string[]): CliOptions {
  let configPath = process.env.MCP_CONFIG || './config.json';
  let port = Number(process.env.MCP_PROXY_PORT || 3006);
  let host = process.env.MCP_PROXY_HOST || '127.0.0.1';
  let token = process.env.MCP_PROXY_TOKEN || undefined;
  let watch = false;
  let includeAntigravity = process.env.MCP_NO_ANTIGRAVITY_SYNC !== '1';

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--config' || arg === '-c') {
      configPath = argv[++i] ?? configPath;
    } else if (arg === '--port' || arg === '-p') {
      port = Number(argv[++i] ?? port);
    } else if (arg === '--host' || arg === '-H') {
      host = argv[++i] ?? host;
    } else if (arg === '--token' || arg === '-t') {
      token = argv[++i] ?? token;
    } else if (arg === '--watch' || arg === '-w') {
      watch = true;
    } else if (arg === '--no-antigravity-sync') {
      includeAntigravity = false;
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        [
          'Usage: gemini-mcp-proxy [options]',
          '',
          'Options:',
          '  -c, --config <path>     Path to optional local MCP config JSON (default: ./config.json)',
          '  -p, --port <number>     HTTP listen port (default: 3006)',
          '  -H, --host <ip>         HTTP bind host (default: 127.0.0.1)',
          '  -t, --token <string>    Optional Bearer auth token for /api/* and /mcp',
          '  -w, --watch             Auto-reload when config file changes',
          '      --no-antigravity-sync  Do not auto-import ~/.gemini/config/mcp_config.json',
          '  -h, --help              Show help',
        ].join('\n'),
      );
      process.exit(0);
    }
  }

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid port: ${port}`);
  }

  return { configPath: path.resolve(configPath), port, host, token, watch, includeAntigravity };
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  const manager = new McpManager();
  const bridge = new BridgeManager();
  let configSources: string[] = [];

  const reload = async () => {
    const merged = loadMergedConfig({
      configPath: opts.configPath,
      includeAntigravity: opts.includeAntigravity,
      port: opts.port,
    });
    configSources = merged.sources;
    if (merged.sources.length > 0) {
      console.log(`[proxy] Config sources: ${merged.sources.join(', ')}`);
    } else {
      console.log('[proxy] Running in zero-config mode (Antigravity -> Gemini Web bridge active)');
    }
    return manager.loadAndConnect(merged.config);
  };

  const server = createProxyServer(manager, {
    authToken: opts.token,
    reloadFn: reload,
    bridge,
    configSourcesFn: () => configSources,
  });

  // Listen BEFORE connecting external MCP servers so /health, /mcp, and /api/bridge/* come up immediately.
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, opts.host, () => resolve());
  });

  console.log('');
  console.log(`GemBridge Proxy listening on http://${opts.host}:${opts.port}`);
  console.log(`  MCP Bridge : http://${opts.host}:${opts.port}/mcp`);
  console.log(`  AGY Sync   : ${opts.includeAntigravity ? getAntigravityConfigPath() : 'disabled'}`);
  console.log(`  Auth       : ${opts.token ? 'Bearer token enabled' : 'disabled (local only)'}`);
  console.log('  Status     : loading external MCP servers in background...');
  console.log('');

  void reload()
    .then((initialStatus) => {
      const connected = initialStatus.servers.filter((s) => s.state === 'connected').length;
      console.log(
        `[proxy] Ready: ${connected}/${initialStatus.servers.length} servers connected, ${initialStatus.tools.length} tools available`,
      );
    })
    .catch((err) => {
      console.error(`[proxy] Initial MCP sync error: ${(err as Error).message}`);
    });

  const watchers: fs.FSWatcher[] = [];
  let reloadTimer: NodeJS.Timeout | undefined;
  if (opts.watch) {
    const watchTargets = [opts.configPath];
    if (opts.includeAntigravity) watchTargets.push(getAntigravityConfigPath());
    for (const target of watchTargets) {
      if (!fs.existsSync(target)) continue;
      watchers.push(
        fs.watch(target, () => {
          if (reloadTimer) clearTimeout(reloadTimer);
          reloadTimer = setTimeout(() => {
            reload().catch((err) => {
              console.error(`[proxy] Watch reload failed: ${(err as Error).message}`);
            });
          }, 300);
        }),
      );
    }
    console.log('[proxy] Watching config file(s) for changes...');
  }

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log('\n[proxy] Shutting down...');
    if (reloadTimer) clearTimeout(reloadTimer);
    for (const w of watchers) w.close();
    bridge.close();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      if (typeof server.closeAllConnections === 'function') {
        server.closeAllConnections();
      }
    });
    await manager.closeAll();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[proxy] Fatal error:', err);
  process.exit(1);
});
