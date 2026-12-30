import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { getRepoVersion, inspectInstallFreshness } from './setup-antigravity.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const setupScript = path.join(__dirname, 'setup-antigravity.mjs');
const cliPath = path.join(repoRoot, 'packages', 'proxy', 'dist', 'cli.js');
export const GEMINI_WEB_URL = 'https://gemini.google.com';

function readFlagValue(argv, index, flag) {
  const value = argv[index + 1];
  if (!value || value.startsWith('-')) {
    throw new Error(`Missing value for ${flag}`);
  }
  return value;
}

export function parseArgs(argv, env = process.env) {
  let target = undefined;
  let port = '3006';
  let mode = 'stdio';
  let yes = false;
  let noStart = false;
  let noOpen = env.GEMBRIDGE_NO_OPEN === '1';
  let checkOnly = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--target') {
      target = path.resolve(readFlagValue(argv, i, arg));
      i++;
    } else if (arg === '--port') {
      port = readFlagValue(argv, i, arg);
      i++;
    } else if (arg === '--mode') {
      mode = readFlagValue(argv, i, arg).toLowerCase();
      i++;
    } else if (arg === '--yes') {
      yes = true;
    } else if (arg === '--no-start') {
      noStart = true;
    } else if (arg === '--no-open') {
      noOpen = true;
    } else if (arg === '--check') {
      checkOnly = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        [
          'Usage: node start-gemini-mcp.mjs [options]',
          '',
          'Options:',
          '  --mode <stdio|http>  MCP transport mode (default: stdio)',
          '  --port <number>      Local proxy port (default: 3006)',
          '  --target <path>      Override installed plugin directory',
          '  --yes                Update stale registration without asking',
          '  --no-start           Check and update only; do not start the proxy',
          '  --no-open            Do not automatically open Gemini Web in the default browser',
          '  --check              Check freshness only',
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

  return { target, port: String(portNumber), mode, yes, noStart, noOpen, checkOnly };
}

export function buildBrowserOpenCommand(url, { platform = process.platform, env = process.env } = {}) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`Invalid URL: "${url}"`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`Unsupported URL protocol: "${parsed.protocol}"`);
  }

  if (platform === 'win32') {
    return {
      command: env.ComSpec || 'cmd.exe',
      args: ['/d', '/c', 'start', '', url],
    };
  }
  if (platform === 'darwin') {
    return {
      command: 'open',
      args: [url],
    };
  }
  if (platform === 'linux' && !env.DISPLAY && !env.WAYLAND_DISPLAY) {
    if (env.WSL_DISTRO_NAME || env.WSL_INTEROP) {
      return {
        command: 'cmd.exe',
        args: ['/d', '/c', 'start', '', url],
      };
    }
    return null;
  }
  return {
    command: 'xdg-open',
    args: [url],
  };
}

export function openInDefaultBrowser(
  url = GEMINI_WEB_URL,
  { platform = process.platform, env = process.env, spawnImpl = spawn } = {},
) {
  let spec;
  try {
    spec = buildBrowserOpenCommand(url, { platform, env });
  } catch (err) {
    return Promise.resolve({
      ok: false,
      skipped: false,
      reason: err instanceof Error ? err.message : String(err),
    });
  }

  if (!spec) {
    return Promise.resolve({
      ok: false,
      skipped: true,
      reason: 'headless environment',
    });
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    let browserChild;
    try {
      browserChild = spawnImpl(spec.command, spec.args, {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
    } catch (err) {
      finish({
        ok: false,
        skipped: false,
        reason: err instanceof Error ? err.message : String(err),
      });
      return;
    }

    browserChild.once('error', (err) => {
      finish({
        ok: false,
        skipped: false,
        reason: err instanceof Error ? err.message : String(err),
      });
    });

    browserChild.once('spawn', () => {
      if (typeof browserChild.unref === 'function') {
        browserChild.unref();
      }
      finish({
        ok: true,
        skipped: false,
        command: spec.command,
        args: spec.args,
      });
    });
  });
}

export async function maybeOpenGeminiWeb({
  noOpen = false,
  bridgeConnected = false,
  url = GEMINI_WEB_URL,
  openBrowser = openInDefaultBrowser,
  log = console.log,
} = {}) {
  if (noOpen) {
    return { attempted: false, ok: false, skipped: true, reason: 'disabled' };
  }
  if (bridgeConnected) {
    log('[GemBridge] Gemini 网页端已在线，跳过自动打开浏览器。');
    return { attempted: false, ok: true, skipped: true, reason: 'already_connected' };
  }

  log(`[GemBridge] 正在使用系统默认浏览器打开 Gemini 网页端：${url}`);
  const result = await openBrowser(url);
  if (!result.ok) {
    if (result.skipped) {
      log(`[提示] 当前为无图形界面环境，跳过自动打开浏览器，请手动打开 ${url}`);
    } else {
      log(`[提示] 自动打开浏览器失败（${result.reason}），请手动打开 ${url}`);
    }
  }
  return { attempted: true, ...result };
}

function waitMs(ms, signal) {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function waitForProxyReady(
  port,
  {
    child,
    signal,
    timeoutMs = 5000,
    intervalMs = 100,
    checkHealth = getRunningProxyHealth,
  } = {},
) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (signal?.aborted) return null;
    if (child && (child.exitCode !== null || child.killed)) return null;
    const health = await checkHealth(port);
    if (signal?.aborted) return null;
    if (health) return health;
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await waitMs(Math.min(intervalMs, remaining), signal);
  }
  return null;
}

function runNpmBuild() {
  console.log('[GemBridge] Building project...');
  const result =
    process.platform === 'win32'
      ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm run build'], {
          cwd: repoRoot,
          stdio: 'inherit',
        })
      : spawnSync('npm', ['run', 'build'], {
          cwd: repoRoot,
          stdio: 'inherit',
        });
  if (result.status !== 0) {
    throw new Error('Build failed. Ensure Node.js 22+ is installed and run "npm install".');
  }
}

function runSetup(args) {
  const result = spawnSync(process.execPath, [setupScript, ...args], {
    cwd: repoRoot,
    stdio: 'inherit',
  });
  return result.status ?? 1;
}

function askYesNo(question, defaultYes = false) {
  if (!process.stdin.isTTY || process.env.GEMBRIDGE_NO_PAUSE === '1') {
    return Promise.resolve(false);
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      const trimmed = String(answer).trim();
      if (!trimmed) {
        resolve(defaultYes);
        return;
      }
      resolve(/^(y|yes)$/i.test(trimmed));
    });
  });
}

async function getRunningProxyHealth(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, {
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || data.ok !== true || typeof data.bridgeConnected !== 'boolean') {
      return null;
    }
    return {
      version: typeof data.version === 'string' && data.version.trim() ? data.version.trim() : undefined,
      bridgeConnected: data.bridgeConnected,
    };
  } catch {
    return null;
  }
}

function distMissing() {
  return (
    !fs.existsSync(path.join(repoRoot, 'packages', 'shared', 'dist', 'index.js')) ||
    !fs.existsSync(cliPath) ||
    !fs.existsSync(path.join(repoRoot, 'packages', 'proxy', 'dist', 'mcp-stdio.js')) ||
    !fs.existsSync(path.join(repoRoot, 'packages', 'proxy', 'dist', 'version.json')) ||
    !fs.existsSync(path.join(repoRoot, 'packages', 'extension', 'dist', 'background.js')) ||
    !fs.existsSync(path.join(repoRoot, 'packages', 'extension', 'dist', 'content.js')) ||
    !fs.existsSync(path.join(repoRoot, 'packages', 'extension', 'dist', 'popup.js')) ||
    !fs.existsSync(path.join(repoRoot, 'packages', 'extension', 'dist', 'manifest.json'))
  );
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const setupArgs = ['--mode', opts.mode, '--port', opts.port];
  if (opts.target) setupArgs.push('--target', opts.target);

  const inspect = () =>
    inspectInstallFreshness({
      targetDir: opts.target,
      mode: opts.mode,
      port: opts.port,
    });

  if (opts.checkOnly) {
    const checkResult = inspect();
    if (checkResult.fresh) {
      console.log(`[检查] 反重力插件注册和本地构建产物已是最新（v${checkResult.version}）。`);
      process.exit(0);
    }
    console.log('[检查] 发现以下内容不是最新：');
    for (const issue of checkResult.issues) console.log(`  - ${issue}`);
    process.exit(2);
  }

  let rebuiltDist = false;
  let updatedPlugin = false;

  if (distMissing()) {
    runNpmBuild();
    rebuiltDist = true;
  }

  let result = inspect();

  if (result.fresh) {
    console.log(`[检查] 反重力插件注册和本地构建产物已是最新（v${result.version}）。`);
  } else {
    console.log('[检查] 发现以下内容不是最新：');
    for (const issue of result.issues) console.log(`  - ${issue}`);

    const prompt = !result.pluginInstalled
      ? '是否现在安装反重力插件到当前仓库版本？[Y/n] '
      : '是否现在更新到当前仓库版本？[y/N] ';
    const defaultYes = !result.pluginInstalled;
    const shouldUpdate = opts.yes || (await askYesNo(prompt, defaultYes));
    if (shouldUpdate) {
      if (result.needsBuild || distMissing()) {
        runNpmBuild();
        rebuiltDist = true;
      }
      if (result.needsPluginSetup) {
        const status = runSetup(setupArgs);
        if (status !== 0) {
          throw new Error('Installation failed.');
        }
        updatedPlugin = true;
      }
      result = inspect();
      if (!result.fresh) {
        console.log('[警告] 更新后仍有不一致项：');
        for (const issue of result.issues) console.log(`  - ${issue}`);
      }
    } else {
      console.log('[提示] 已跳过更新，将继续使用当前已安装版本启动服务。');
    }
  }

  if (opts.noStart) {
    return;
  }

  const runningProxy = await getRunningProxyHealth(opts.port);
  if (runningProxy) {
    console.log(`[GemBridge] Proxy already running at http://127.0.0.1:${opts.port}`);
    const repoVersion = getRepoVersion();
    if (runningProxy.version && runningProxy.version !== repoVersion) {
      console.log(
        `[警告] 当前运行的 Proxy 版本（v${runningProxy.version}）与仓库版本（v${repoVersion}）不一致，请重启该进程以生效。`,
      );
    } else if (rebuiltDist) {
      console.log('[警告] 已重新构建本地 dist，但当前运行的 Proxy 仍使用旧代码，请重启该进程以生效。');
    }
    if (updatedPlugin) {
      console.log('[GemBridge] 如刚更新了插件，请重启反重力或刷新 Plugins / MCP 列表。');
    }
    await maybeOpenGeminiWeb({
      noOpen: opts.noOpen,
      bridgeConnected: runningProxy.bridgeConnected,
    });
    return;
  }

  if (!fs.existsSync(cliPath)) {
    throw new Error('packages/proxy/dist/cli.js is missing after build.');
  }

  console.log(`[GemBridge] Starting local proxy on http://127.0.0.1:${opts.port} ...`);
  const child = spawn(process.execPath, [cliPath, '--watch', '--port', opts.port], {
    cwd: repoRoot,
    stdio: 'inherit',
  });

  const startupAbort = new AbortController();
  let interrupted = false;
  const onSigInt = () => {
    interrupted = true;
    startupAbort.abort();
    // On Windows, console Ctrl+C is already delivered to the child so cli.js can shut down gracefully.
    if (process.platform !== 'win32' && child.exitCode === null && !child.killed) {
      child.kill('SIGINT');
    }
  };
  const onSigTerm = () => {
    interrupted = true;
    startupAbort.abort();
    if (child.exitCode === null && !child.killed) {
      child.kill('SIGTERM');
    }
  };
  process.on('SIGINT', onSigInt);
  process.on('SIGTERM', onSigTerm);

  if (!opts.noOpen) {
    void waitForProxyReady(opts.port, {
      child,
      signal: startupAbort.signal,
    })
      .then((health) => {
        if (!health || startupAbort.signal.aborted) return;
        return maybeOpenGeminiWeb({
          noOpen: opts.noOpen,
          bridgeConnected: health.bridgeConnected,
        });
      })
      .catch((err) => {
        console.log(
          `[提示] 自动打开浏览器失败（${err instanceof Error ? err.message : String(err)}），请手动打开 ${GEMINI_WEB_URL}`,
        );
      });
  }

  const exitCode = await new Promise((resolve, reject) => {
    const cleanup = () => {
      startupAbort.abort();
      process.off('SIGINT', onSigInt);
      process.off('SIGTERM', onSigTerm);
    };
    child.on('error', (err) => {
      cleanup();
      reject(err);
    });
    child.on('exit', (code, signal) => {
      cleanup();
      if (interrupted && (code === 0 || signal === 'SIGINT' || signal === 'SIGTERM')) {
        resolve(0);
      } else if (signal) {
        resolve(1);
      } else {
        resolve(code ?? 0);
      }
    });
  });
  process.exit(exitCode);
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
const currentPath = path.resolve(fileURLToPath(import.meta.url));
const isMainModule =
  process.platform === 'win32'
    ? invokedPath.toLowerCase() === currentPath.toLowerCase()
    : invokedPath === currentPath;
if (isMainModule) {
  main().catch((err) => {
    console.error(`[ERROR] ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
