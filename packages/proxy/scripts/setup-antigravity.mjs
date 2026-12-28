import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const pluginSourceDir = path.join(repoRoot, 'plugin', 'gemini-web-advisor');
const stdioEntry = path.resolve(__dirname, '../dist/mcp-stdio.js');

const DEFAULT_PLUGIN_TARGET = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'gemini-web-advisor');
const DEFAULT_LEGACY_TARGET = path.join(os.homedir(), '.gemini', 'config', 'mcp_config.json');

function parseArgs(argv) {
  let target = undefined;
  let mode = 'stdio';
  let port = '3006';
  let uninstall = false;
  let legacyMcp = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--target' && argv[i + 1]) {
      target = path.resolve(argv[++i]);
    } else if (arg === '--mode' && argv[i + 1]) {
      mode = argv[++i].toLowerCase();
    } else if (arg === '--port' && argv[i + 1]) {
      port = argv[++i];
    } else if (arg === '--uninstall') {
      uninstall = true;
    } else if (arg === '--legacy-mcp') {
      legacyMcp = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        [
          'Usage: node setup-antigravity.mjs [options]',
          '',
          'Options:',
          '  --mode <stdio|http>  MCP transport mode (default: stdio, auto-starts proxy)',
          '  --port <number>      Local proxy port (default: 3006)',
          '  --target <path>      Override destination plugin directory (or file with --legacy-mcp)',
          '  --uninstall          Remove the installed gemini-web-advisor plugin',
          '  --legacy-mcp         Merge only gemini-web into ~/.gemini/config/mcp_config.json (no advisor rules)',
          '  -h, --help           Show help',
        ].join('\n'),
      );
      process.exit(0);
    }
  }

  if (mode !== 'stdio' && mode !== 'http') {
    throw new Error(`Invalid --mode "${mode}". Use "stdio" or "http".`);
  }

  return { target, mode, port, uninstall, legacyMcp };
}

function buildMcpServerEntry(mode, port) {
  if (mode === 'stdio') {
    return {
      command: process.execPath,
      args: [stdioEntry],
      env: {
        GEMINI_MCP_PROXY_URL: `http://127.0.0.1:${port}`,
      },
    };
  }
  return {
    url: `http://127.0.0.1:${port}/mcp`,
  };
}

function installPlugin(targetDir, mode, port) {
  if (!fs.existsSync(pluginSourceDir)) {
    throw new Error(`Plugin source directory not found: ${pluginSourceDir}`);
  }

  // Update files in-place so reinstalling succeeds on Windows even while Antigravity watches the directory.
  fs.mkdirSync(path.join(targetDir, 'rules'), { recursive: true });
  fs.mkdirSync(path.join(targetDir, 'skills', 'gemini-advisor'), { recursive: true });

  fs.copyFileSync(
    path.join(pluginSourceDir, 'plugin.json'),
    path.join(targetDir, 'plugin.json'),
  );
  fs.copyFileSync(
    path.join(pluginSourceDir, 'rules', 'GemBridge.md'),
    path.join(targetDir, 'rules', 'GemBridge.md'),
  );
  fs.copyFileSync(
    path.join(pluginSourceDir, 'skills', 'gemini-advisor', 'SKILL.md'),
    path.join(targetDir, 'skills', 'gemini-advisor', 'SKILL.md'),
  );

  const mcpConfig = {
    mcpServers: {
      'gemini-web': buildMcpServerEntry(mode, port),
    },
  };
  fs.writeFileSync(
    path.join(targetDir, 'mcp_config.json'),
    JSON.stringify(mcpConfig, null, 2) + '\n',
    'utf-8',
  );

  console.log(`[setup] Installed Antigravity plugin "gemini-web-advisor" (${mode}) -> ${targetDir}`);
  if (mode === 'stdio') {
    console.log('[setup] Tip: stdio mode auto-starts the local proxy when Antigravity calls Gemini Web.');
  }
  console.log('');
  console.log('[完成] 已成功安装反重力原生插件 gemini-web-advisor！');
  console.log('插件包含：gemini-web MCP 桥接 + 外置大脑路由规则 + 结构化提问技能。');
  console.log('以后可在反重力设置中一键开启 / 关闭该插件。');
  console.log('');
  console.log('下一步：');
  console.log('  1. 重启反重力（或刷新 MCP / Plugins 列表）');
  console.log(`  2. 在 Chrome 打开 chrome://extensions/ 并加载解压扩展：${path.join(repoRoot, 'packages', 'extension', 'dist')}`);
  console.log('  3. 打开 https://gemini.google.com 并保持登录标签页开启');
  console.log('');
}

function uninstallPlugin(targetDir) {
  if (!fs.existsSync(targetDir)) {
    console.log(`[uninstall] Plugin not found at ${targetDir} (nothing to remove).`);
    return;
  }
  try {
    fs.rmSync(targetDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
  } catch (err) {
    if (err && (err.code === 'EPERM' || err.code === 'EBUSY')) {
      console.error(`[uninstall] 目录被占用，无法删除：${targetDir}`);
      console.error('[uninstall] 请先关闭反重力（或在设置中停用 gemini-web-advisor 插件）后再重试卸载。');
      process.exit(1);
    }
    throw err;
  }
  console.log(`[uninstall] Removed Antigravity plugin -> ${targetDir}`);
}

function installLegacyMcp(targetFile, mode, port) {
  fs.mkdirSync(path.dirname(targetFile), { recursive: true });

  let config = { mcpServers: {} };
  if (fs.existsSync(targetFile)) {
    const raw = fs.readFileSync(targetFile, 'utf-8').trim();
    if (raw) {
      config = JSON.parse(raw);
    }
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
      throw new Error(`Existing config is not a JSON object: ${targetFile}`);
    }
    if (!config.mcpServers || typeof config.mcpServers !== 'object' || Array.isArray(config.mcpServers)) {
      config.mcpServers = {};
    }
    const backupPath = `${targetFile}.bak`;
    fs.copyFileSync(targetFile, backupPath);
    console.log(`[setup] Backed up existing config -> ${backupPath}`);
  }

  config.mcpServers['gemini-web'] = buildMcpServerEntry(mode, port);
  fs.writeFileSync(targetFile, JSON.stringify(config, null, 2) + '\n', 'utf-8');
  console.log(`[setup] Registered "gemini-web" (${mode}) in ${targetFile}`);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (opts.uninstall) {
    uninstallPlugin(opts.target ?? DEFAULT_PLUGIN_TARGET);
    return;
  }

  if (opts.legacyMcp) {
    installLegacyMcp(opts.target ?? DEFAULT_LEGACY_TARGET, opts.mode, opts.port);
    return;
  }

  installPlugin(opts.target ?? DEFAULT_PLUGIN_TARGET, opts.mode, opts.port);
}

main();
