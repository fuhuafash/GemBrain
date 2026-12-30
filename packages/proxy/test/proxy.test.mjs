import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { BridgeManager, McpManager, createProxyServer, loadMergedConfig } from '../dist/index.js';
import {
  GEMINI_WEB_URL,
  buildBrowserOpenCommand,
  maybeOpenGeminiWeb,
  openInDefaultBrowser,
  parseArgs as parseStartArgs,
  waitForProxyReady,
} from '../scripts/start-gemini-mcp.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mockStdioPath = path.join(__dirname, 'mock-stdio-server.mjs');
const setupScriptPath = path.resolve(__dirname, '../scripts/setup-antigravity.mjs');
const startScriptPath = path.resolve(__dirname, '../scripts/start-gemini-mcp.mjs');

function createMockHttpMcpServer() {
  const mcpServer = new Server(
    { name: 'mock-http', version: '1.0.0' },
    { capabilities: { tools: {} } },
  );

  mcpServer.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      {
        name: 'greet',
        description: 'Greet someone over Streamable HTTP',
        inputSchema: {
          type: 'object',
          properties: { name: { type: 'string' } },
          required: ['name'],
        },
      },
    ],
  }));

  mcpServer.setRequestHandler(CallToolRequestSchema, async (req) => {
    if (req.params.name === 'greet') {
      const name = String((req.params.arguments ?? {}).name ?? 'world');
      return { content: [{ type: 'text', text: `hello:${name}` }] };
    }
    return { isError: true, content: [{ type: 'text', text: 'Unknown tool' }] };
  });

  return mcpServer;
}

async function startMockStreamableHttpServer() {
  const httpServer = http.createServer(async (req, res) => {
    if (req.url === '/mcp') {
      if (req.method !== 'POST') {
        res.writeHead(405);
        res.end();
        return;
      }
      const mcpServer = createMockHttpMcpServer();
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
      });
      res.on('close', () => {
        void transport.close();
        void mcpServer.close();
      });
      try {
        await mcpServer.connect(transport);
        await transport.handleRequest(req, res);
      } catch (err) {
        if (!res.headersSent) {
          res.writeHead(500);
          res.end(String(err));
        }
      }
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const addr = httpServer.address();
  const url = `http://127.0.0.1:${addr.port}/mcp`;

  return {
    url,
    close: async () => {
      await new Promise((resolve) => httpServer.close(resolve));
    },
  };
}

test('McpProxy aggregates stdio and streamable-http servers, enforces auth, and reloads', async () => {
  const remote = await startMockStreamableHttpServer();
  const manager = new McpManager({ logger: () => {} });
  const bridge = new BridgeManager();
  let reloadCount = 0;

  const config = {
    mcpServers: {
      local: {
        type: 'stdio',
        command: process.execPath,
        args: [mockStdioPath],
        enabled: true,
        timeoutMs: 15000,
      },
      remote: {
        type: 'streamable-http',
        url: remote.url,
        enabled: true,
        timeoutMs: 15000,
      },
      disabledOne: {
        type: 'stdio',
        command: process.execPath,
        args: [mockStdioPath],
        enabled: false,
      },
    },
  };

  const proxyServer = createProxyServer(manager, {
    authToken: 'secret-token',
    bridge,
    reloadFn: async () => {
      reloadCount += 1;
      return manager.loadAndConnect(config);
    },
  });

  await manager.loadAndConnect(config);
  await new Promise((resolve) => proxyServer.listen(0, '127.0.0.1', resolve));
  const addr = proxyServer.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.authRequired, true);
    assert.equal(health.connectedServers, 2);
    assert.equal(health.totalServers, 3);
    assert.equal(health.toolCount, 3);
    assert.equal(health.bridgeConnected, false);

    const unauthRes = await fetch(`${baseUrl}/api/status`);
    assert.equal(unauthRes.status, 401);

    const headers = {
      Authorization: 'Bearer secret-token',
      'Content-Type': 'application/json',
    };

    const statusRes = await fetch(`${baseUrl}/api/status`, { headers });
    assert.equal(statusRes.status, 200);
    const status = await statusRes.json();
    assert.equal(status.tools.length, 3);
    assert.ok(status.tools.some((t) => t.id === 'local__echo'));
    assert.ok(status.tools.some((t) => t.id === 'local__add'));
    assert.ok(status.tools.some((t) => t.id === 'remote__greet'));

    const echoRes = await fetch(`${baseUrl}/api/tools/call`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ callId: 'c1', tool: 'local__echo', arguments: { text: 'ping' } }),
    });
    assert.equal(echoRes.status, 200);
    const echoData = await echoRes.json();
    assert.equal(echoData.ok, true);
    assert.equal(echoData.content, 'stdio:ping');

    const greetRes = await fetch(`${baseUrl}/api/tools/call`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ callId: 'c2', tool: 'remote__greet', arguments: { name: 'Gemini' } }),
    });
    assert.equal(greetRes.status, 200);
    const greetData = await greetRes.json();
    assert.equal(greetData.ok, true);
    assert.equal(greetData.content, 'hello:Gemini');

    const missingRes = await fetch(`${baseUrl}/api/tools/call`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ callId: 'c3', tool: 'local__missing', arguments: {} }),
    });
    assert.equal(missingRes.status, 200);
    const missingData = await missingRes.json();
    assert.equal(missingData.ok, false);
    assert.match(missingData.error, /not found/i);

    const reloadRes = await fetch(`${baseUrl}/api/reload`, {
      method: 'POST',
      headers,
    });
    assert.equal(reloadRes.status, 200);
    const reloadData = await reloadRes.json();
    assert.equal(reloadData.ok, true);
    assert.equal(reloadCount, 1);
    assert.equal(reloadData.status.tools.length, 3);
  } finally {
    bridge.close();
    await new Promise((resolve) => {
      proxyServer.close(resolve);
      proxyServer.closeAllConnections?.();
    });
    await manager.closeAll();
    await remote.close();
  }
});

test('Antigravity MCP client calls Gemini Web via /mcp and extension long-poll bridge', async () => {
  const manager = new McpManager({ logger: () => {} });
  const bridge = new BridgeManager();
  const proxyServer = createProxyServer(manager, { bridge });

  await new Promise((resolve) => proxyServer.listen(0, '127.0.0.1', resolve));
  const addr = proxyServer.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const agyClient = new Client({ name: 'test-antigravity', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`));

  // Simulated Gemini Web content script long-poll worker (handles refreshModels + ask).
  const pollPromise = (async () => {
    const initialModels = [
      { id: 'bard-mode-option-h', name: 'Helium', description: '日常帮助', selected: true, disabled: false },
      { id: 'bard-mode-option-n', name: 'Neon', description: '更深入的分析', selected: false, disabled: false },
    ];
    const initialThinkingLevels = [
      { name: '低', description: '快速、高效', selected: true, disabled: false },
      { name: '中', description: '深度适中', selected: false, disabled: false },
      { name: '高', description: '超级详尽', selected: false, disabled: false },
    ];

    // Job 1: list_models triggered by gemini_web_status({ refreshModels: true })
    const res1 = await fetch(`${baseUrl}/api/bridge/poll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tabId: 'tab_test',
        url: 'https://gemini.google.com/app',
        title: 'Gemini',
        streaming: false,
        hasDraft: false,
        currentModel: 'Helium',
        timeoutMs: 8000,
      }),
    });
    const { job: job1 } = await res1.json();
    assert.ok(job1, 'Expected simulated extension to receive list_models job');
    assert.equal(job1.type, 'list_models');

    await fetch(`${baseUrl}/api/bridge/jobs/${job1.id}/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ok: true,
        currentModel: 'Helium',
        availableModels: initialModels,
        currentThinkingLevel: '低',
        availableThinkingLevels: initialThinkingLevels,
        durationMs: 120,
      }),
    });

    // Job 2: ask with model switch to Neon and thinkingLevel xhigh
    const res2 = await fetch(`${baseUrl}/api/bridge/poll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tabId: 'tab_test',
        url: 'https://gemini.google.com/app',
        title: 'Gemini',
        streaming: false,
        hasDraft: false,
        currentModel: 'Helium',
        timeoutMs: 8000,
      }),
    });
    const { job: job2 } = await res2.json();
    assert.ok(job2, 'Expected simulated extension to receive ask job');
    assert.equal(job2.type, 'ask');
    assert.equal(job2.prompt, 'Review this design');
    assert.equal(job2.model, 'Neon');
    assert.equal(job2.thinkingLevel, 'xhigh');

    await fetch(`${baseUrl}/api/bridge/jobs/${job2.id}/progress`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phase: 'Gemini 生成中…' }),
    });

    await fetch(`${baseUrl}/api/bridge/jobs/${job2.id}/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ok: true,
        reply: '## Looks great\n\nAll clean.',
        currentModel: 'Neon',
        modelWarning: 'test fallback notice',
        currentThinkingLevel: '高',
        thinkingWarning: '请求思考等级「xhigh」不可用，已自动降级为「高」继续提问',
        durationMs: 420,
      }),
    });
  })();

  try {
    // Wait briefly so the poll registers tab_test as connected.
    await new Promise((r) => setTimeout(r, 80));

    await agyClient.connect(transport);
    const instructions = agyClient.getInstructions();
    assert.ok(typeof instructions === 'string' && instructions.length > 0 && instructions.length < 1500);
    assert.match(instructions, /gemini_web_status/);
    assert.doesNotMatch(instructions, /AGENTS\.md|SKILL\.md|Gate [ABC]/);

    const listed = await agyClient.listTools();
    const statusTool = listed.tools.find((t) => t.name === 'gemini_web_status');
    const askTool = listed.tools.find((t) => t.name === 'gemini_web_ask');
    const newChatTool = listed.tools.find((t) => t.name === 'gemini_web_new_chat');
    assert.ok(statusTool);
    assert.ok(askTool);
    assert.ok(newChatTool);
    assert.equal(statusTool.annotations?.readOnlyHint, true);
    assert.equal(statusTool.annotations?.destructiveHint, false);
    assert.equal(statusTool.annotations?.idempotentHint, true);
    assert.equal(askTool.annotations?.destructiveHint, false);
    assert.equal(newChatTool.annotations?.destructiveHint, false);

    const statusCall = await agyClient.callTool({
      name: 'gemini_web_status',
      arguments: { refreshModels: true },
    });
    const parsedStatus = JSON.parse(statusCall.content[0].text);
    assert.equal(parsedStatus.connected, true);
    assert.equal(parsedStatus.activeTabs, 1);
    assert.equal(parsedStatus.currentModel, 'Helium');
    assert.equal(parsedStatus.availableModels.length, 2);
    assert.equal(parsedStatus.availableModels[1].name, 'Neon');
    assert.equal(parsedStatus.currentThinkingLevel, '低');
    assert.equal(parsedStatus.availableThinkingLevels.length, 3);
    assert.equal(parsedStatus.availableThinkingLevels[2].name, '高');

    const askCall = await agyClient.callTool({
      name: 'gemini_web_ask',
      arguments: {
        prompt: 'Review this design',
        model: 'Neon',
        thinkingLevel: 'xhigh',
        timeoutSec: 15,
      },
    });
    assert.equal(askCall.isError, undefined);
    assert.match(askCall.content[0].text, /\[GemBridge\] test fallback notice/);
    assert.match(askCall.content[0].text, /\[GemBridge\] 思考等级提示：请求思考等级「xhigh」不可用/);
    assert.match(askCall.content[0].text, /Looks great/);

    await pollPromise;

    const afterStatusCall = await agyClient.callTool({ name: 'gemini_web_status', arguments: {} });
    const afterStatus = JSON.parse(afterStatusCall.content[0].text);
    assert.equal(afterStatus.currentModel, 'Neon');
    assert.equal(afterStatus.currentThinkingLevel, '高');
  } finally {
    await agyClient.close().catch(() => {});
    bridge.close();
    await new Promise((resolve) => {
      proxyServer.close(resolve);
      proxyServer.closeAllConnections?.();
    });
    await manager.closeAll();
  }
});

test('loadMergedConfig syncs Antigravity config, supports serverUrl, and filters self-entries', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-mcp-cfg-'));
  const agPath = path.join(tmpDir, 'mcp_config.json');
  const localPath = path.join(tmpDir, 'config.json');

  try {
    fs.writeFileSync(
      agPath,
      JSON.stringify({
        mcpServers: {
          'gemini-web': { command: 'node', args: ['packages/proxy/dist/mcp-stdio.js'] },
          'self-by-arg': { command: 'node', args: ['C:\\path\\to\\gemini-mcp\\packages\\proxy\\dist\\mcp-stdio.js'] },
          'self-by-url': { serverUrl: 'http://127.0.0.1:3006/mcp' },
          'external-http': { serverUrl: 'https://example.com/mcp' },
        },
      }),
    );

    fs.writeFileSync(
      localPath,
      JSON.stringify({
        mcpServers: {
          'local-fs': { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '.'] },
        },
      }),
    );

    const merged = loadMergedConfig({
      configPath: localPath,
      antigravityConfigPath: agPath,
      includeAntigravity: true,
      port: 3006,
    });

    assert.deepEqual(Object.keys(merged.config.mcpServers).sort(), ['external-http', 'local-fs']);
    assert.equal(merged.config.mcpServers['external-http'].url, 'https://example.com/mcp');
    assert.equal(merged.sources.length, 2);

    // Zero-config fallback when files do not exist.
    const empty = loadMergedConfig({
      configPath: path.join(tmpDir, 'missing.json'),
      antigravityConfigPath: path.join(tmpDir, 'missing-ag.json'),
      includeAntigravity: true,
    });
    assert.deepEqual(empty.config.mcpServers, {});
    assert.deepEqual(empty.sources, []);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('setup-antigravity.mjs installs and uninstalls native Antigravity plugin cleanly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-mcp-plugin-'));
  const targetDir = path.join(tmpDir, 'plugins', 'gemini-web-advisor');

  try {
    const installOutput = execFileSync(
      process.execPath,
      [setupScriptPath, '--target', targetDir, '--mode', 'stdio', '--port', '3098'],
      { encoding: 'utf-8' },
    );
    assert.match(installOutput, /gemini-web-advisor_gemini-web\/\*/);

    assert.ok(fs.existsSync(path.join(targetDir, 'plugin.json')));
    assert.ok(fs.existsSync(path.join(targetDir, 'mcp_config.json')));
    assert.ok(fs.existsSync(path.join(targetDir, 'rules', 'AGENTS.md')));
    assert.ok(fs.existsSync(path.join(targetDir, 'skills', 'gemini-advisor', 'SKILL.md')));

    const mcpConfig = JSON.parse(fs.readFileSync(path.join(targetDir, 'mcp_config.json'), 'utf-8'));
    assert.ok(mcpConfig.mcpServers['gemini-web']);
    assert.equal(mcpConfig.mcpServers['gemini-web'].env.GEMINI_MCP_PROXY_URL, 'http://127.0.0.1:3098');
    assert.match(mcpConfig.mcpServers['gemini-web'].args[0], /mcp-stdio\.js$/);

    const rulesPath = path.join(targetDir, 'rules', 'AGENTS.md');
    const rulesText = fs.readFileSync(rulesPath, 'utf-8');
    const rulesBytes = Buffer.byteLength(rulesText.replace(/\r\n/g, '\n'), 'utf-8');
    assert.ok(rulesBytes > 200 && rulesBytes < 3500, `Expected slim rules/AGENTS.md, got ${rulesBytes} bytes`);
    assert.match(rulesText, /gemini-advisor/);
    assert.doesNotMatch(rulesText, /timeoutSec|deep-research|availableThinkingLevels/);

    const skillText = fs.readFileSync(
      path.join(targetDir, 'skills', 'gemini-advisor', 'SKILL.md'),
      'utf-8',
    ).replace(/\r\n/g, '\n');
    const fmMatch = skillText.match(/^---\n([\s\S]*?)\n---\n/);
    assert.ok(fmMatch, 'Expected YAML frontmatter in SKILL.md');
    const fm = fmMatch[1];
    assert.match(fm, /^name:\s*gemini-advisor$/m);
    const descMatch = fm.match(/^description:\s*(?:>-\s*\n((?:[ \t]+.*\n?)+)|(.+))$/m);
    assert.ok(descMatch, 'Expected description in SKILL.md frontmatter');
    const descText = (descMatch[1] ?? descMatch[2]).replace(/\s+/g, ' ').trim();
    assert.ok(descText.length > 0 && descText.length < 320, `Expected concise SKILL.md description, got ${descText.length} chars`);
    for (const step of ['Step 1', 'Step 2', 'Step 3', 'Step 4']) {
      assert.ok(skillText.includes(step), `Expected ${step} in SKILL.md`);
    }

    const pluginManifest = JSON.parse(fs.readFileSync(path.join(targetDir, 'plugin.json'), 'utf-8'));
    assert.equal(pluginManifest.displayName, 'GemBridge');
    assert.ok(Array.isArray(pluginManifest.suggestedPrompts) && pluginManifest.suggestedPrompts.length === 3);

    // Reinstall updates files in-place without deleting targetDir (avoids Windows EPERM when watched).
    const sentinel = path.join(targetDir, '.keep-sentinel');
    fs.writeFileSync(sentinel, 'keep', 'utf-8');
    execFileSync(process.execPath, [setupScriptPath, '--target', targetDir, '--mode', 'stdio', '--port', '3097']);
    assert.ok(fs.existsSync(sentinel));
    const updatedMcp = JSON.parse(fs.readFileSync(path.join(targetDir, 'mcp_config.json'), 'utf-8'));
    assert.equal(updatedMcp.mcpServers['gemini-web'].env.GEMINI_MCP_PROXY_URL, 'http://127.0.0.1:3097');

    execFileSync(process.execPath, [setupScriptPath, '--uninstall', '--target', targetDir]);
    assert.equal(fs.existsSync(targetDir), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('setup-antigravity.mjs --check detects stale and current plugin installs', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-mcp-plugin-check-'));
  const targetDir = path.join(tmpDir, 'plugins', 'gemini-web-advisor');
  const requiredDist = [
    path.resolve(__dirname, '../dist/cli.js'),
    path.resolve(__dirname, '../dist/mcp-stdio.js'),
    path.resolve(__dirname, '../dist/version.json'),
    path.resolve(__dirname, '../../extension/dist/background.js'),
    path.resolve(__dirname, '../../extension/dist/content.js'),
    path.resolve(__dirname, '../../extension/dist/popup.js'),
    path.resolve(__dirname, '../../extension/dist/manifest.json'),
  ];

  try {
    if (requiredDist.some((filePath) => !fs.existsSync(filePath))) {
      const repoRoot = path.resolve(__dirname, '../../..');
      const buildRes =
        process.platform === 'win32'
          ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm run build'], {
              cwd: repoRoot,
              stdio: 'inherit',
            })
          : spawnSync('npm', ['run', 'build'], {
              cwd: repoRoot,
              stdio: 'inherit',
            });
      assert.equal(buildRes.status, 0);
    }

    let staleStatus = 0;
    try {
      execFileSync(process.execPath, [setupScriptPath, '--check', '--target', targetDir, '--mode', 'stdio', '--port', '3096'], {
        encoding: 'utf-8',
      });
    } catch (err) {
      staleStatus = err.status;
    }
    assert.equal(staleStatus, 2);

    execFileSync(process.execPath, [setupScriptPath, '--target', targetDir, '--mode', 'stdio', '--port', '3096']);
    const fresh = execFileSync(
      process.execPath,
      [setupScriptPath, '--check', '--target', targetDir, '--mode', 'stdio', '--port', '3096'],
      { encoding: 'utf-8' },
    );
    assert.match(fresh, /已是最新/);

    fs.writeFileSync(
      path.join(targetDir, 'plugin.json'),
      '{"name":"gemini-web-advisor","version":"0.0.1"}\n',
      'utf-8',
    );
    const mismatchRes = spawnSync(
      process.execPath,
      [setupScriptPath, '--check', '--target', targetDir, '--mode', 'stdio', '--port', '3096'],
      { encoding: 'utf-8' },
    );
    assert.equal(mismatchRes.status, 2);
    assert.match(mismatchRes.stdout, /已安装插件版本（0\.0\.1）/);

    fs.writeFileSync(
      path.join(targetDir, 'plugin.json'),
      '{"name":"gemini-web-advisor"}\n',
      'utf-8',
    );
    const missingVersionRes = spawnSync(
      process.execPath,
      [setupScriptPath, '--check', '--target', targetDir, '--mode', 'stdio', '--port', '3096'],
      { encoding: 'utf-8' },
    );
    assert.equal(missingVersionRes.status, 2);
    assert.match(missingVersionRes.stdout, /已安装插件版本（未知）/);

    execFileSync(process.execPath, [setupScriptPath, '--target', targetDir, '--mode', 'stdio', '--port', '3096']);
    execFileSync(process.execPath, [setupScriptPath, '--check', '--target', targetDir, '--mode', 'stdio', '--port', '3096']);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('start-gemini-mcp.mjs installs plugin with --no-start --yes and passes --check without DEP0190', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-mcp-start-'));
  const targetDir = path.join(tmpDir, 'plugins', 'gemini-web-advisor');

  try {
    const invalidPortRes = spawnSync(process.execPath, [startScriptPath, '--port', 'abc'], {
      encoding: 'utf-8',
    });
    assert.notEqual(invalidPortRes.status, 0);
    assert.match(invalidPortRes.stderr, /Invalid --port/);

    const missingPortRes = spawnSync(process.execPath, [startScriptPath, '--port'], {
      encoding: 'utf-8',
    });
    assert.notEqual(missingPortRes.status, 0);
    assert.match(missingPortRes.stderr, /Missing value for --port/);

    const missingCheckRes = spawnSync(
      process.execPath,
      [startScriptPath, '--target', targetDir, '--mode', 'stdio', '--port', '3095', '--check'],
      { encoding: 'utf-8' },
    );
    assert.equal(missingCheckRes.status, 2);
    assert.equal(fs.existsSync(targetDir), false);

    const installRes = spawnSync(
      process.execPath,
      [startScriptPath, '--target', targetDir, '--mode', 'stdio', '--port', '3095', '--no-start', '--yes'],
      {
        encoding: 'utf-8',
        env: { ...process.env, GEMBRIDGE_NO_PAUSE: '1' },
      },
    );
    assert.equal(installRes.status, 0, installRes.stderr || installRes.stdout);
    assert.doesNotMatch(installRes.stderr, /DEP0190/);
    assert.ok(fs.existsSync(path.join(targetDir, 'plugin.json')));
    assert.ok(fs.existsSync(path.join(targetDir, 'mcp_config.json')));
    assert.ok(fs.existsSync(path.join(targetDir, 'rules', 'AGENTS.md')));
    assert.ok(fs.existsSync(path.join(targetDir, 'skills', 'gemini-advisor', 'SKILL.md')));

    const checkRes = spawnSync(
      process.execPath,
      [startScriptPath, '--target', targetDir, '--mode', 'stdio', '--port', '3095', '--check'],
      { encoding: 'utf-8' },
    );
    assert.equal(checkRes.status, 0, checkRes.stderr || checkRes.stdout);
    assert.doesNotMatch(checkRes.stderr, /DEP0190/);
    assert.match(checkRes.stdout, /已是最新/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('setup-antigravity.mjs --legacy-mcp safely merges and backs up target mcp_config.json', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-mcp-setup-'));
  const targetPath = path.join(tmpDir, 'nested', 'mcp_config.json');

  try {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(
      targetPath,
      JSON.stringify({ mcpServers: { existing: { url: 'https://example.com/mcp' } } }),
    );

    execFileSync(process.execPath, [
      setupScriptPath,
      '--legacy-mcp',
      '--target',
      targetPath,
      '--mode',
      'stdio',
      '--port',
      '3099',
    ]);

    assert.ok(fs.existsSync(`${targetPath}.bak`));
    const updated = JSON.parse(fs.readFileSync(targetPath, 'utf-8'));
    assert.ok(updated.mcpServers.existing);
    assert.ok(updated.mcpServers['gemini-web']);
    assert.equal(updated.mcpServers['gemini-web'].env.GEMINI_MCP_PROXY_URL, 'http://127.0.0.1:3099');
    assert.match(updated.mcpServers['gemini-web'].args[0], /mcp-stdio\.js$/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('BridgeManager aborts stale poll waiters and keeps busy tabs alive', async () => {
  const bridge = new BridgeManager();

  // Aborted waiter should immediately resolve null and NOT swallow the next job.
  const ac = new AbortController();
  const staleWaiter = bridge.waitForNextJob(
    { tabId: 'tab_stale', url: 'https://gemini.google.com/app', title: 'Old', streaming: false, hasDraft: false },
    10000,
    ac.signal,
  );
  ac.abort();
  assert.equal(await staleWaiter, null);

  // Duplicate waiter for same tab replaces the earlier one cleanly.
  const firstWaiter = bridge.waitForNextJob(
    { tabId: 'tab_live', url: 'https://gemini.google.com/app', title: 'Live', streaming: false, hasDraft: false },
    10000,
  );
  const secondWaiter = bridge.waitForNextJob(
    { tabId: 'tab_live', url: 'https://gemini.google.com/app', title: 'Live', streaming: false, hasDraft: false },
    10000,
  );
  assert.equal(await firstWaiter, null);

  const askPromise = bridge.enqueueAsk({ prompt: 'Keep alive test', timeoutMs: 10000 });
  const job = await secondWaiter;
  assert.ok(job);
  assert.equal(job.prompt, 'Keep alive test');

  // Even after reporting progress, tab remains connected while busy.
  assert.equal(bridge.reportProgress(job.id, 'Gemini 生成中…'), true);
  assert.equal(bridge.getStatus().connected, true);
  assert.equal(bridge.getStatus().busy, true);

  assert.equal(bridge.completeJob(job.id, { ok: true, reply: 'done', durationMs: 50 }), true);
  const result = await askPromise;
  assert.equal(result.ok, true);
  assert.equal(result.reply, 'done');
  assert.equal(bridge.getStatus().busy, false);

  bridge.close();
});

test('McpManager cleans up failing/timed-out stdio server without hanging', async () => {
  const manager = new McpManager({ logger: () => {} });
  const status = await manager.connectServer('hang', {
    type: 'stdio',
    // A node script that never responds to MCP initialize.
    command: process.execPath,
    args: ['-e', 'setInterval(() => {}, 10000)'],
    enabled: true,
    timeoutMs: 300,
  });

  assert.equal(status.state, 'error');
  assert.match(status.error ?? '', /timed out/i);
  await manager.closeAll();
});

test('BridgeManager keeps availableThinkingLevels.selected synced with currentThinkingLevel', async () => {
  const bridge = new BridgeManager();
  const initialLevels = [
    { name: '低', description: '快速、高效', selected: true, disabled: false },
    { name: '中', description: '深度适中', selected: false, disabled: false },
    { name: '高', description: '超级详尽', selected: false, disabled: false },
  ];

  // Seed tab with Neon / 低 and full thinking level list.
  const firstWaiter = bridge.waitForNextJob(
    {
      tabId: 'tab_think',
      url: 'https://gemini.google.com/app',
      title: 'Gemini',
      streaming: false,
      hasDraft: false,
      currentModel: 'Neon',
      currentThinkingLevel: '低',
      availableThinkingLevels: initialLevels,
    },
    10000,
  );

  const askPromise = bridge.enqueueAsk({ prompt: 'switch high', thinkingLevel: 'high', timeoutMs: 10000 });
  const job = await firstWaiter;
  assert.ok(job);

  // Simulate completeJob reporting only currentThinkingLevel = '高' without a fresh list.
  bridge.completeJob(job.id, {
    ok: true,
    reply: 'OK',
    currentModel: 'Neon',
    currentThinkingLevel: '高',
    durationMs: 40,
  });
  await askPromise;

  const afterHigh = bridge.getStatus();
  assert.equal(afterHigh.currentThinkingLevel, '高');
  assert.deepEqual(
    afterHigh.availableThinkingLevels.map((opt) => [opt.name, opt.selected]),
    [
      ['低', false],
      ['中', false],
      ['高', true],
    ],
  );

  // Poll reporting only currentThinkingLevel = '低' also updates selected flags.
  const ac = new AbortController();
  const secondWaiter = bridge.waitForNextJob(
    {
      tabId: 'tab_think',
      url: 'https://gemini.google.com/app',
      title: 'Gemini',
      streaming: false,
      hasDraft: false,
      currentModel: 'Neon',
      currentThinkingLevel: '低',
    },
    10000,
    ac.signal,
  );
  const afterLow = bridge.getStatus();
  assert.equal(afterLow.currentThinkingLevel, '低');
  assert.deepEqual(
    afterLow.availableThinkingLevels.map((opt) => [opt.name, opt.selected]),
    [
      ['低', true],
      ['中', false],
      ['高', false],
    ],
  );

  // Switching models without thinking metadata clears stale thinking state.
  const thirdWaiter = bridge.waitForNextJob(
    {
      tabId: 'tab_think',
      url: 'https://gemini.google.com/app',
      title: 'Gemini',
      streaming: false,
      hasDraft: false,
      currentModel: 'Helium',
    },
    10000,
    ac.signal,
  );
  const afterModelSwitch = bridge.getStatus();
  assert.equal(afterModelSwitch.currentModel, 'Helium');
  assert.equal(afterModelSwitch.currentThinkingLevel, undefined);
  assert.equal(afterModelSwitch.availableThinkingLevels, undefined);

  ac.abort();
  await secondWaiter;
  await thirdWaiter;
  bridge.close();
});

test('BridgeManager keeps availableModels.selected synced with currentModel', async () => {
  const bridge = new BridgeManager();
  const initialModels = [
    { id: 'm-auto', name: '自动', selected: false, disabled: false },
    { id: 'm-helium', name: 'Helium', selected: false, disabled: false },
    { id: 'm-neon', name: 'Neon', selected: true, disabled: false },
  ];

  const ac = new AbortController();
  const firstWaiter = bridge.waitForNextJob(
    {
      tabId: 'tab_model',
      url: 'https://gemini.google.com/app',
      title: 'Gemini',
      streaming: false,
      hasDraft: false,
      currentModel: 'Neon',
      availableModels: initialModels,
    },
    10000,
    ac.signal,
  );

  // Poll updates only currentModel -> 自动 without sending a new availableModels list.
  const secondWaiter = bridge.waitForNextJob(
    {
      tabId: 'tab_model',
      url: 'https://gemini.google.com/app',
      title: 'Gemini',
      streaming: false,
      hasDraft: false,
      currentModel: '自动',
    },
    10000,
    ac.signal,
  );

  const afterPoll = bridge.getStatus();
  assert.equal(afterPoll.currentModel, '自动');
  assert.deepEqual(
    afterPoll.availableModels.map((opt) => [opt.name, opt.selected]),
    [
      ['自动', true],
      ['Helium', false],
      ['Neon', false],
    ],
  );

  // completeJob updates only currentModel -> Helium without sending availableModels.
  const askPromise = bridge.enqueueAsk({ prompt: 'model sync', timeoutMs: 10000 });
  const job = await secondWaiter;
  assert.ok(job);
  bridge.completeJob(job.id, {
    ok: true,
    reply: 'OK',
    currentModel: 'Helium',
    durationMs: 25,
  });
  await askPromise;

  const afterComplete = bridge.getStatus();
  assert.equal(afterComplete.currentModel, 'Helium');
  assert.deepEqual(
    afterComplete.availableModels.map((opt) => [opt.name, opt.selected]),
    [
      ['自动', false],
      ['Helium', true],
      ['Neon', false],
    ],
  );

  ac.abort();
  await firstWaiter;
  bridge.close();
});

test('BridgeManager.completeJob clears stale thinking state when model switches without thinking payload', async () => {
  const bridge = new BridgeManager();
  const initialModels = [
    { id: 'm-helium', name: 'Helium', selected: false, disabled: false },
    { id: 'm-neon', name: 'Neon', selected: true, disabled: false },
  ];
  const initialLevels = [
    { name: '低', selected: false, disabled: false },
    { name: '高', selected: true, disabled: false },
  ];

  const waiter = bridge.waitForNextJob(
    {
      tabId: 'tab_switch_complete',
      url: 'https://gemini.google.com/app',
      title: 'Gemini',
      streaming: false,
      hasDraft: false,
      currentModel: 'Neon',
      availableModels: initialModels,
      currentThinkingLevel: '高',
      availableThinkingLevels: initialLevels,
    },
    10000,
  );

  const askPromise = bridge.enqueueAsk({ prompt: 'switch via completeJob', timeoutMs: 10000 });
  const job = await waiter;
  assert.ok(job);

  // completeJob switches model to Helium without providing thinking fields and with empty availableModels.
  bridge.completeJob(job.id, {
    ok: true,
    reply: 'done',
    currentModel: 'Helium',
    availableModels: [],
    durationMs: 20,
  });
  await askPromise;

  const status = bridge.getStatus();
  assert.equal(status.currentModel, 'Helium');
  assert.equal(status.currentThinkingLevel, undefined);
  assert.equal(status.availableThinkingLevels, undefined);
  assert.deepEqual(
    status.availableModels.map((opt) => [opt.name, opt.selected]),
    [
      ['Helium', true],
      ['Neon', false],
    ],
  );

  bridge.close();
});

test('BridgeManager.recordTab respects explicit empty thinking clear without clobbering availableModels', async () => {
  const bridge = new BridgeManager();
  const initialModels = [
    { id: 'm-auto', name: '自动', selected: true, disabled: false },
    { id: 'm-neon', name: 'Neon', selected: false, disabled: false },
  ];

  const ac = new AbortController();
  const w1 = bridge.waitForNextJob(
    {
      tabId: 'tab_clear_thinking',
      url: 'https://gemini.google.com/app',
      title: 'Gemini',
      streaming: false,
      hasDraft: false,
      currentModel: '自动',
      availableModels: initialModels,
      currentThinkingLevel: '低',
      availableThinkingLevels: [{ name: '低', selected: true, disabled: false }],
    },
    10000,
    ac.signal,
  );

  const w2 = bridge.waitForNextJob(
    {
      tabId: 'tab_clear_thinking',
      url: 'https://gemini.google.com/app',
      title: 'Gemini',
      streaming: false,
      hasDraft: false,
      currentModel: '自动',
      availableModels: [],
      currentThinkingLevel: '',
      availableThinkingLevels: [],
    },
    10000,
    ac.signal,
  );

  const status = bridge.getStatus();
  assert.equal(status.currentModel, '自动');
  assert.equal(status.availableModels.length, 2);
  assert.equal(status.availableModels[0].selected, true);
  assert.equal(status.currentThinkingLevel, undefined);
  assert.deepEqual(status.availableThinkingLevels, []);

  ac.abort();
  await w1;
  await w2;
  bridge.close();
});

test('start-gemini-mcp.mjs builds cross-platform browser launch commands and handles open lifecycle', async () => {
  assert.equal(parseStartArgs([], {}).noOpen, false);
  assert.equal(parseStartArgs(['--no-open'], {}).noOpen, true);
  assert.equal(parseStartArgs([], { GEMBRIDGE_NO_OPEN: '1' }).noOpen, true);

  assert.deepEqual(
    buildBrowserOpenCommand(GEMINI_WEB_URL, {
      platform: 'win32',
      env: { ComSpec: 'C:\\Windows\\System32\\cmd.exe' },
    }),
    {
      command: 'C:\\Windows\\System32\\cmd.exe',
      args: ['/d', '/c', 'start', '', GEMINI_WEB_URL],
    },
  );
  assert.deepEqual(buildBrowserOpenCommand(GEMINI_WEB_URL, { platform: 'darwin', env: {} }), {
    command: 'open',
    args: [GEMINI_WEB_URL],
  });
  assert.deepEqual(
    buildBrowserOpenCommand(GEMINI_WEB_URL, { platform: 'linux', env: { DISPLAY: ':0' } }),
    {
      command: 'xdg-open',
      args: [GEMINI_WEB_URL],
    },
  );
  assert.equal(buildBrowserOpenCommand(GEMINI_WEB_URL, { platform: 'linux', env: {} }), null);
  assert.deepEqual(
    buildBrowserOpenCommand(GEMINI_WEB_URL, {
      platform: 'linux',
      env: { WSL_DISTRO_NAME: 'Ubuntu' },
    }),
    {
      command: 'cmd.exe',
      args: ['/d', '/c', 'start', '', GEMINI_WEB_URL],
    },
  );
  assert.throws(() => buildBrowserOpenCommand('file:///etc/passwd', { platform: 'darwin', env: {} }), /Unsupported URL protocol/);

  // Successful spawn calls unref() and resolves ok.
  let unrefCalled = false;
  let spawnedArgs = null;
  const openOk = await openInDefaultBrowser(GEMINI_WEB_URL, {
    platform: 'darwin',
    env: {},
    spawnImpl: (command, args, opts) => {
      spawnedArgs = { command, args, opts };
      const fakeChild = new EventEmitter();
      fakeChild.unref = () => {
        unrefCalled = true;
      };
      queueMicrotask(() => fakeChild.emit('spawn'));
      return fakeChild;
    },
  });
  assert.equal(openOk.ok, true);
  assert.equal(unrefCalled, true);
  assert.equal(spawnedArgs.command, 'open');
  assert.deepEqual(spawnedArgs.args, [GEMINI_WEB_URL]);
  assert.equal(spawnedArgs.opts.detached, true);
  assert.equal(spawnedArgs.opts.windowsHide, true);

  // Missing launcher resolves gracefully instead of throwing.
  const openErr = await openInDefaultBrowser(GEMINI_WEB_URL, {
    platform: 'linux',
    env: { DISPLAY: ':0' },
    spawnImpl: () => {
      const fakeChild = new EventEmitter();
      queueMicrotask(() => fakeChild.emit('error', new Error('spawn xdg-open ENOENT')));
      return fakeChild;
    },
  });
  assert.equal(openErr.ok, false);
  assert.equal(openErr.skipped, false);
  assert.match(openErr.reason, /ENOENT/);

  // Headless Linux skips spawn cleanly.
  let headlessSpawned = false;
  const openHeadless = await openInDefaultBrowser(GEMINI_WEB_URL, {
    platform: 'linux',
    env: {},
    spawnImpl: () => {
      headlessSpawned = true;
      return new EventEmitter();
    },
  });
  assert.equal(headlessSpawned, false);
  assert.equal(openHeadless.ok, false);
  assert.equal(openHeadless.skipped, true);

  // maybeOpenGeminiWeb respects --no-open and bridgeConnected.
  const logs = [];
  let openCalls = 0;
  const mockOpen = async () => {
    openCalls += 1;
    return { ok: true, skipped: false };
  };
  const disabledRes = await maybeOpenGeminiWeb({
    noOpen: true,
    bridgeConnected: false,
    openBrowser: mockOpen,
    log: (msg) => logs.push(msg),
  });
  assert.equal(disabledRes.attempted, false);
  assert.equal(openCalls, 0);

  const connectedRes = await maybeOpenGeminiWeb({
    noOpen: false,
    bridgeConnected: true,
    openBrowser: mockOpen,
    log: (msg) => logs.push(msg),
  });
  assert.equal(connectedRes.attempted, false);
  assert.equal(openCalls, 0);
  assert.match(logs.join('\n'), /已在线/);

  const openedRes = await maybeOpenGeminiWeb({
    noOpen: false,
    bridgeConnected: false,
    openBrowser: mockOpen,
    log: (msg) => logs.push(msg),
  });
  assert.equal(openedRes.attempted, true);
  assert.equal(openedRes.ok, true);
  assert.equal(openCalls, 1);

  // waitForProxyReady polls until healthy and aborts early if child exited.
  let attempts = 0;
  const readyHealth = await waitForProxyReady('3095', {
    timeoutMs: 500,
    intervalMs: 10,
    checkHealth: async () => {
      attempts += 1;
      return attempts >= 2 ? { version: '0.1.0', bridgeConnected: false } : null;
    },
  });
  assert.deepEqual(readyHealth, { version: '0.1.0', bridgeConnected: false });

  const exitedHealth = await waitForProxyReady('3095', {
    child: { exitCode: 1, killed: false },
    timeoutMs: 500,
    intervalMs: 10,
    checkHealth: async () => {
      throw new Error('should not poll after child exit');
    },
  });
  assert.equal(exitedHealth, null);
});

test('BridgeManager & /mcp support mode, webTool, and chunked staged file transfer with auth & cleanup', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gembridge-files-test-'));
  const binPath = path.join(tmpDir, 'sample.png');
  const txtPath = path.join(tmpDir, 'notes.md');
  const binContent = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  const txtContent = Buffer.from('# Design\nHello GemBridge!\n', 'utf-8');
  fs.writeFileSync(binPath, binContent);
  fs.writeFileSync(txtPath, txtContent);

  const manager = new McpManager({ logger: () => {} });
  const bridge = new BridgeManager();
  const token = 'file-secret-token';
  const proxyServer = createProxyServer(manager, { authToken: token, bridge });

  await new Promise((resolve) => proxyServer.listen(0, '127.0.0.1', resolve));
  const addr = proxyServer.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const authHeaders = { Authorization: `Bearer ${token}` };

  const agyClient = new Client({ name: 'test-antigravity-files', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
    requestInit: { headers: authHeaders },
  });

  let stagedJobId = '';
  const fetchedBuffers = new Map();

  const pollPromise = (async () => {
    const pollRes = await fetch(`${baseUrl}/api/bridge/poll`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tabId: 'tab-files',
        url: 'https://gemini.google.com/app',
        title: 'Gemini',
        streaming: false,
        hasDraft: false,
        currentModel: 'Neon',
        currentMode: '对话',
        availableModes: [
          { name: '对话', selected: true, disabled: false },
          { name: '任务', selected: false, disabled: false },
        ],
        timeoutMs: 10000,
      }),
    });
    const { job } = await pollRes.json();
    assert.ok(job);
    assert.equal(job.type, 'ask');
    assert.equal(job.mode, 'task');
    assert.equal(job.webTool, 'canvas');
    assert.equal(job.files.length, 2);
    assert.equal(job.files[0].name, 'sample.png');
    assert.equal(job.files[0].mimeType, 'image/png');
    assert.equal(job.files[0].size, binContent.length);
    assert.equal(job.files[1].name, 'notes.md');
    assert.equal(job.files[1].mimeType, 'text/markdown');
    stagedJobId = job.id;

    // Unauthenticated chunk download must be rejected with 401.
    const unauthFileRes = await fetch(
      `${baseUrl}/api/bridge/jobs/${job.id}/files/${job.files[0].id}`,
    );
    assert.equal(unauthFileRes.status, 401);

    // Fetch each file in tiny 7-byte chunks to verify offset/length/EOF framing.
    for (const fileMeta of job.files) {
      const chunks = [];
      let offset = 0;
      let eof = false;
      while (!eof) {
        const res = await fetch(
          `${baseUrl}/api/bridge/jobs/${job.id}/files/${fileMeta.id}?offset=${offset}&length=7`,
          { headers: authHeaders },
        );
        assert.equal(res.status, 200);
        const part = Buffer.from(await res.arrayBuffer());
        chunks.push(part);
        offset += part.length;
        eof = res.headers.get('x-file-eof') === '1';
      }
      fetchedBuffers.set(fileMeta.name, Buffer.concat(chunks));
    }

    await fetch(`${baseUrl}/api/bridge/jobs/${job.id}/complete`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ok: true,
        reply: 'Analyzed both attachments in task mode.',
        currentModel: 'Neon',
        currentMode: '任务',
        availableModes: [
          { name: '对话', selected: false, disabled: false },
          { name: '任务', selected: true, disabled: false },
        ],
        activeWebTool: 'Canvas',
        availableWebTools: [
          { name: 'Canvas', kind: 'tool', selected: true, disabled: false },
          { name: 'Deep Research', kind: 'tool', selected: false, disabled: false },
        ],
        uploadedFiles: ['sample.png', 'notes.md'],
        modeWarning: '已自动切换到任务模式',
        durationMs: 420,
      }),
    });
  })();

  try {
    await agyClient.connect(transport);
    await new Promise((r) => setTimeout(r, 80));

    const askRes = await agyClient.callTool({
      name: 'gemini_web_ask',
      arguments: {
        prompt: 'Inspect the image and notes.',
        newChat: true,
        mode: 'task',
        webTool: 'canvas',
        files: [binPath, txtPath],
      },
    });
    await pollPromise;

    assert.equal(askRes.isError, undefined);
    const replyText = askRes.content[0].text;
    assert.match(replyText, /\[GemBridge\] 模式提示：已自动切换到任务模式/);
    assert.match(replyText, /Analyzed both attachments in task mode\./);

    assert.deepEqual(fetchedBuffers.get('sample.png'), binContent);
    assert.deepEqual(fetchedBuffers.get('notes.md'), txtContent);

    // Staged files must be purged immediately upon job completion.
    const afterCompleteRes = await fetch(
      `${baseUrl}/api/bridge/jobs/${stagedJobId}/files/file_0`,
      { headers: authHeaders },
    );
    assert.equal(afterCompleteRes.status, 404);

    // Status reflects updated mode and active web tool.
    const statusRes = await agyClient.callTool({
      name: 'gemini_web_status',
      arguments: {},
    });
    const status = JSON.parse(statusRes.content[0].text);
    assert.equal(status.currentMode, '任务');
    assert.equal(status.activeWebTool, 'Canvas');
    assert.equal(status.availableWebTools.length, 2);
  } finally {
    await agyClient.close().catch(() => {});
    bridge.close();
    await new Promise((resolve) => {
      proxyServer.close(resolve);
      proxyServer.closeAllConnections?.();
    });
    await manager.closeAll();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('BridgeManager.enqueueAsk validates file existence, regular file type, count, and size limits', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gembridge-limit-test-'));
  const small1 = path.join(tmpDir, 'a.txt');
  const small2 = path.join(tmpDir, 'b.txt');
  const small3 = path.join(tmpDir, 'c.txt');
  const big = path.join(tmpDir, 'big.bin');
  fs.writeFileSync(small1, Buffer.alloc(12, 65));
  fs.writeFileSync(small2, Buffer.alloc(14, 66));
  fs.writeFileSync(small3, Buffer.alloc(4, 67));
  fs.writeFileSync(big, Buffer.alloc(20, 68));

  const bridge = new BridgeManager({
    fileLimits: { maxFiles: 2, maxFileBytes: 16, maxTotalBytes: 24 },
  });

  // Register a tab so enqueueAsk reaches file validation cleanly.
  const ac = new AbortController();
  const waitP = bridge.waitForNextJob(
    { tabId: 'tab-limits', url: 'https://gemini.google.com/app', title: 'Gemini', streaming: false, hasDraft: false },
    5000,
    ac.signal,
  );

  try {
    const missing = await bridge.enqueueAsk({
      prompt: 'hi',
      files: [path.join(tmpDir, 'missing.txt')],
    });
    assert.equal(missing.ok, false);
    assert.match(missing.error, /File not found/i);

    const dirErr = await bridge.enqueueAsk({ prompt: 'hi', files: [tmpDir] });
    assert.equal(dirErr.ok, false);
    assert.match(dirErr.error, /not a regular file/i);

    const tooMany = await bridge.enqueueAsk({
      prompt: 'hi',
      files: [small1, small2, small3],
    });
    assert.equal(tooMany.ok, false);
    assert.match(tooMany.error, /Too many files/i);

    const tooBig = await bridge.enqueueAsk({ prompt: 'hi', files: [big] });
    assert.equal(tooBig.ok, false);
    assert.match(tooBig.error, /per-file limit/i);

    const totalBig = await bridge.enqueueAsk({ prompt: 'hi', files: [small1, small2] });
    assert.equal(totalBig.ok, false);
    assert.match(totalBig.error, /Total attachment size/i);
  } finally {
    ac.abort();
    await waitP;
    bridge.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
