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

function readFlagValue(argv, index, flag) {
  const value = argv[index + 1];
  if (!value || value.startsWith('-')) {
    throw new Error(`Missing value for ${flag}`);
  }
  return value;
}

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
    if (arg === '--target') {
      target = path.resolve(readFlagValue(argv, i, arg));
      i++;
    } else if (arg === '--mode') {
      mode = readFlagValue(argv, i, arg).toLowerCase();
      i++;
    } else if (arg === '--port') {
      port = readFlagValue(argv, i, arg);
      i++;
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

  const portNumber = Number(port);
  if (!Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) {
    throw new Error(`Invalid --port "${port}". Use an integer between 1 and 65535.`);
  }

  return { target, mode, port: String(portNumber), uninstall, legacyMcp, check, yes };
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

export function getRepoVersion() {
  const rootPkgPath = path.join(repoRoot, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(rootPkgPath, 'utf-8'));
  if (typeof pkg?.version !== 'string' || !pkg.version.trim()) {
    throw new Error(`Missing valid version in ${rootPkgPath}`);
  }
  return pkg.version.trim();
}

function normalizeFsPath(value) {
  const normalized = path.resolve(String(value)).replace(/\\/g, '/');
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

function readJsonIfExists(filePath) {
  if (!fs.existsSync(filePath)) return { exists: false, data: null };
  try {
    return { exists: true, data: JSON.parse(fs.readFileSync(filePath, 'utf-8')) };
  } catch {
    return { exists: true, invalid: true, data: null };
  }
}

function inspectDistFreshness(repoVersion) {
  const issues = [];
  const requiredDistFiles = [
    path.join(repoRoot, 'packages', 'shared', 'dist', 'index.js'),
    path.join(repoRoot, 'packages', 'proxy', 'dist', 'cli.js'),
    path.join(repoRoot, 'packages', 'proxy', 'dist', 'mcp-stdio.js'),
    path.join(repoRoot, 'packages', 'proxy', 'dist', 'version.json'),
    path.join(repoRoot, 'packages', 'extension', 'dist', 'background.js'),
    path.join(repoRoot, 'packages', 'extension', 'dist', 'content.js'),
    path.join(repoRoot, 'packages', 'extension', 'dist', 'popup.js'),
    path.join(repoRoot, 'packages', 'extension', 'dist', 'manifest.json'),
  ];

  const missingDist = requiredDistFiles.filter((filePath) => !fs.existsSync(filePath));
  if (missingDist.length > 0) {
    issues.push('本地 dist 产物缺失，需要重新 build');
    return issues;
  }

  const proxyVersionFile = readJsonIfExists(path.join(repoRoot, 'packages', 'proxy', 'dist', 'version.json'));
  const proxyVersion =
    !proxyVersionFile.invalid && typeof proxyVersionFile.data?.version === 'string'
      ? proxyVersionFile.data.version.trim()
      : '';
  if (proxyVersionFile.invalid || proxyVersion !== repoVersion) {
    issues.push(`Proxy 本地构建版本（${proxyVersion || '未知'}）与仓库版本（${repoVersion}）不一致，需要重新 build`);
  }

  const extManifestFile = readJsonIfExists(path.join(repoRoot, 'packages', 'extension', 'dist', 'manifest.json'));
  const extVersion =
    !extManifestFile.invalid && typeof extManifestFile.data?.version === 'string'
      ? extManifestFile.data.version.trim()
      : '';
  if (extManifestFile.invalid || extVersion !== repoVersion) {
    issues.push(`扩展本地构建版本（${extVersion || '未知'}）与仓库版本（${repoVersion}）不一致，需要重新 build`);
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
  if (
    typeof actualServer.command !== 'string' ||
    actualServer.command.trim() === '' ||
    actualArgs.length !== 1 ||
    typeof actualArgs[0] !== 'string' ||
    actualArgs[0].trim() === ''
  ) {
    return false;
  }
  return (
    normalizeFsPath(actualServer.command) === normalizeFsPath(expectedServer.command) &&
    normalizeFsPath(actualArgs[0]) === normalizeFsPath(expectedServer.args[0]) &&
    actualServer.env?.GEMINI_MCP_PROXY_URL === expectedServer.env.GEMINI_MCP_PROXY_URL
  );
}

export function inspectInstallFreshness(options = {}) {
  const targetDir = options.targetDir ?? DEFAULT_PLUGIN_TARGET;
  const mode = options.mode ?? 'stdio';
  const port = String(options.port ?? '3006');
  const repoVersion = getRepoVersion();
  const distIssues = inspectDistFreshness(repoVersion);
  const pluginIssues = [];
  const pluginInstalled = fs.existsSync(targetDir);

  if (!pluginInstalled) {
    pluginIssues.push('尚未安装反重力插件 gemini-web-advisor');
    const issues = [...distIssues, ...pluginIssues];
    return {
      fresh: false,
      issues,
      targetDir,
      version: repoVersion,
      needsBuild: distIssues.length > 0,
      needsPluginSetup: true,
      pluginInstalled: false,
    };
  }

  for (const relativePath of PLUGIN_TEXT_FILES) {
    const installedPath = path.join(targetDir, relativePath);
    if (!fs.existsSync(installedPath)) {
      pluginIssues.push(`已安装插件缺少 ${relativePath.replace(/\\/g, '/')}`);
    }
  }

  const pluginJsonFile = readJsonIfExists(path.join(targetDir, 'plugin.json'));
  if (pluginJsonFile.exists) {
    if (pluginJsonFile.invalid) {
      pluginIssues.push('已安装的 plugin.json 无法解析');
    } else {
      const installedVersion =
        typeof pluginJsonFile.data?.version === 'string' ? pluginJsonFile.data.version.trim() : '';
      if (installedVersion !== repoVersion) {
        pluginIssues.push(`已安装插件版本（${installedVersion || '未知'}）与当前仓库版本（${repoVersion}）不一致`);
      }
    }
  }

  const mcpFile = readJsonIfExists(path.join(targetDir, 'mcp_config.json'));
  if (!mcpFile.exists) {
    pluginIssues.push('已安装插件缺少 mcp_config.json');
  } else if (mcpFile.invalid) {
    pluginIssues.push('已安装的 mcp_config.json 无法解析');
  } else if (!mcpConfigMatches(mcpFile.data, mode, port)) {
    pluginIssues.push('已安装的 mcp_config.json 未指向当前仓库的启动脚本或端口');
  }

  const issues = [...distIssues, ...pluginIssues];
  return {
    fresh: issues.length === 0,
    issues,
    targetDir,
    version: repoVersion,
    needsBuild: distIssues.length > 0,
    needsPluginSetup: pluginIssues.length > 0,
    pluginInstalled: true,
  };
}

function installPlugin(targetDir, mode, port) {
  if (!fs.existsSync(pluginSourceDir)) {
    throw new Error(`Plugin source directory not found: ${pluginSourceDir}`);
  }

  // Update files in-place so reinstalling succeeds on Windows even while Antigravity watches the directory.
  fs.mkdirSync(path.join(targetDir, 'rules'), { recursive: true });
  fs.mkdirSync(path.join(targetDir, 'skills', 'gemini-advisor'), { recursive: true });

  const pluginManifest = JSON.parse(fs.readFileSync(path.join(pluginSourceDir, 'plugin.json'), 'utf-8'));
  pluginManifest.version = getRepoVersion();
  fs.writeFileSync(
    path.join(targetDir, 'plugin.json'),
    JSON.stringify(pluginManifest, null, 2) + '\n',
    'utf-8',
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
  console.log('  4. 免重复授权（推荐）：在反重力「设置 -> 权限 -> MCP 工具」添加允许规则 gemini-web-advisor_gemini-web/*');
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
  console.log('[setup] 免重复授权（推荐）：在反重力「设置 -> 权限 -> MCP 工具」添加允许规则 gemini-web/*');
}

function printCheckResult(result) {
  if (result.fresh) {
    console.log(`[检查] 反重力插件注册和本地构建产物已是最新（v${result.version}）。`);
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
