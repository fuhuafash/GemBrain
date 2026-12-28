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

const PLUGIN_TEXT_FILES = [
  'plugin.json',
  path.join('rules', 'GemBridge.md'),
  path.join('skills', 'gemini-advisor', 'SKILL.md'),
];

function parseArgs(argv) {
  let target = undefined;
  let mode = 'stdio';
  let port = '3006';
  let uninstall = false;
  let legacyMcp = false;
  let check = false;
  let yes = false;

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
    } else if (arg === '--check') {
      check = true;
    } else if (arg === '--yes') {
      yes = true;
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
          '  --check              Check whether the installed plugin and local dist are current',
          '  --yes                Skip confirmation when used by the start script',
          '  -h, --help           Show help',
        ].join('\n'),
      );
      process.exit(0);
    }
  }

  if (mode !== 'stdio' && mode !== 'http') {
    throw new Error(`Invalid --mode "${mode}". Use "stdio" or "http".`);
  }

  return { target, mode, port, uninstall, legacyMcp, check, yes };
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

function expectedMcpConfig(mode, port) {
  return {
    mcpServers: {
      'gemini-web': buildMcpServerEntry(mode, port),
    },
  };
}

function normalizeText(value) {
  return String(value).replace(/\r\n/g, '\n');
}

function normalizeFsPath(value) {
  return path.resolve(String(value)).replace(/\\/g, '/').toLowerCase();
}

function readTextIfExists(filePath) {
  if (!fs.existsSync(filePath)) return null;
  return fs.readFileSync(filePath, 'utf-8');
}

function collectFiles(dirPath, files = []) {
  if (!fs.existsSync(dirPath)) return files;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      collectFiles(fullPath, files);
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }
  return files;
}

function newestMtime(filePaths) {
  let newest = 0;
  for (const filePath of filePaths) {
    if (!fs.existsSync(filePath)) continue;
    newest = Math.max(newest, fs.statSync(filePath).mtimeMs);
  }
  return newest;
}

function oldestMtime(filePaths) {
  let oldest = Number.POSITIVE_INFINITY;
  for (const filePath of filePaths) {
    if (!fs.existsSync(filePath)) return 0;
    oldest = Math.min(oldest, fs.statSync(filePath).mtimeMs);
  }
  return oldest === Number.POSITIVE_INFINITY ? 0 : oldest;
}

function inspectDistFreshness() {
  const issues = [];
  const proxyDistFiles = [
    path.join(repoRoot, 'packages', 'proxy', 'dist', 'cli.js'),
    path.join(repoRoot, 'packages', 'proxy', 'dist', 'mcp-stdio.js'),
  ];
  const extensionDistFiles = [
    path.join(repoRoot, 'packages', 'extension', 'dist', 'background.js'),
    path.join(repoRoot, 'packages', 'extension', 'dist', 'content.js'),
    path.join(repoRoot, 'packages', 'extension', 'dist', 'popup.js'),
  ];

  const missingDist = [...proxyDistFiles, ...extensionDistFiles].filter((filePath) => !fs.existsSync(filePath));
  if (missingDist.length > 0) {
    issues.push('本地 dist 产物缺失，需要重新 build');
    return issues;
  }

  const proxySources = [
    ...collectFiles(path.join(repoRoot, 'packages', 'shared', 'src')),
    ...collectFiles(path.join(repoRoot, 'packages', 'proxy', 'src')),
    path.join(repoRoot, 'packages', 'shared', 'tsconfig.json'),
    path.join(repoRoot, 'packages', 'proxy', 'tsconfig.json'),
  ];
  if (newestMtime(proxySources) > oldestMtime(proxyDistFiles)) {
    issues.push('Proxy 源码新于 dist，需要重新 build');
  }

  const extensionSources = [
    ...collectFiles(path.join(repoRoot, 'packages', 'extension', 'src')),
    path.join(repoRoot, 'packages', 'extension', 'popup.html'),
    path.join(repoRoot, 'packages', 'extension', 'manifest.json'),
    path.join(repoRoot, 'packages', 'extension', 'scripts', 'build.mjs'),
  ];
  if (newestMtime(extensionSources) > oldestMtime(extensionDistFiles)) {
    issues.push('扩展源码新于 dist，需要重新 build');
  }

  return issues;
}

function mcpConfigMatches(installedConfig, mode, port) {
  const expected = expectedMcpConfig(mode, port);
  const actualServer = installedConfig?.mcpServers?.['gemini-web'];
  const expectedServer = expected.mcpServers['gemini-web'];
  if (!actualServer || typeof actualServer !== 'object') return false;

  if (mode === 'http') {
    return actualServer.url === expectedServer.url;
  }

  const actualArgs = Array.isArray(actualServer.args) ? actualServer.args : [];
  return (
    normalizeFsPath(actualServer.command || '') === normalizeFsPath(expectedServer.command) &&
    actualArgs.length === 1 &&
    normalizeFsPath(actualArgs[0]) === normalizeFsPath(expectedServer.args[0]) &&
    actualServer.env?.GEMINI_MCP_PROXY_URL === expectedServer.env.GEMINI_MCP_PROXY_URL
  );
}

export function inspectInstallFreshness(options = {}) {
  const targetDir = options.targetDir ?? DEFAULT_PLUGIN_TARGET;
  const mode = options.mode ?? 'stdio';
  const port = String(options.port ?? '3006');
  const issues = [...inspectDistFreshness()];

  if (!fs.existsSync(targetDir)) {
    issues.push('尚未安装反重力插件 gemini-web-advisor');
    return { fresh: false, issues, targetDir };
  }

  for (const relativePath of PLUGIN_TEXT_FILES) {
    const sourcePath = path.join(pluginSourceDir, relativePath);
    const installedPath = path.join(targetDir, relativePath);
    const sourceText = readTextIfExists(sourcePath);
    const installedText = readTextIfExists(installedPath);
    if (sourceText == null) {
      issues.push(`仓库缺少 ${relativePath.replace(/\\/g, '/')}`);
      continue;
    }
    if (installedText == null) {
      issues.push(`已安装插件缺少 ${relativePath.replace(/\\/g, '/')}`);
      continue;
    }
    if (normalizeText(sourceText) !== normalizeText(installedText)) {
      issues.push(`已安装的 ${relativePath.replace(/\\/g, '/')} 与当前仓库不一致`);
    }
  }

  const mcpPath = path.join(targetDir, 'mcp_config.json');
  const mcpRaw = readTextIfExists(mcpPath);
  if (mcpRaw == null) {
    issues.push('已安装插件缺少 mcp_config.json');
  } else {
    try {
      const installedConfig = JSON.parse(mcpRaw);
      if (!mcpConfigMatches(installedConfig, mode, port)) {
        issues.push('已安装的 mcp_config.json 未指向当前仓库的启动脚本或端口');
      }
    } catch {
      issues.push('已安装的 mcp_config.json 无法解析');
    }
  }

  return { fresh: issues.length === 0, issues, targetDir };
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

  fs.writeFileSync(
    path.join(targetDir, 'mcp_config.json'),
    JSON.stringify(expectedMcpConfig(mode, port), null, 2) + '\n',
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

function printCheckResult(result) {
  if (result.fresh) {
    console.log('[检查] 反重力插件注册和本地构建产物已是最新。');
    return;
  }
  console.log('[检查] 发现以下内容不是最新：');
  for (const issue of result.issues) {
    console.log(`  - ${issue}`);
  }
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

  if (opts.check) {
    const result = inspectInstallFreshness({
      targetDir: opts.target ?? DEFAULT_PLUGIN_TARGET,
      mode: opts.mode,
      port: opts.port,
    });
    printCheckResult(result);
    process.exit(result.fresh ? 0 : 2);
  }

  installPlugin(opts.target ?? DEFAULT_PLUGIN_TARGET, opts.mode, opts.port);
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath === path.resolve(fileURLToPath(import.meta.url))) {
  main();
}
