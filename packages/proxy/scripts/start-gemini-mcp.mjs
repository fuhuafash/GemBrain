import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { inspectInstallFreshness } from './setup-antigravity.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const setupScript = path.join(__dirname, 'setup-antigravity.mjs');
const cliPath = path.join(repoRoot, 'packages', 'proxy', 'dist', 'cli.js');

function parseArgs(argv) {
  let target = undefined;
  let port = '3006';
  let mode = 'stdio';
  let yes = false;
  let noStart = false;
  let checkOnly = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--target' && argv[i + 1]) {
      target = path.resolve(argv[++i]);
    } else if (arg === '--port' && argv[i + 1]) {
      port = argv[++i];
    } else if (arg === '--mode' && argv[i + 1]) {
      mode = argv[++i].toLowerCase();
    } else if (arg === '--yes') {
      yes = true;
    } else if (arg === '--no-start') {
      noStart = true;
    } else if (arg === '--check') {
      checkOnly = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        [
          'Usage: node start-gemini-mcp.mjs [options]',
          '',
          'Options:',
          '  --port <number>   Local proxy port (default: 3006)',
          '  --target <path>   Override installed plugin directory',
          '  --yes             Update stale registration without asking',
          '  --no-start        Check and update only; do not start the proxy',
          '  --check           Check freshness only',
        ].join('\n'),
      );
      process.exit(0);
    }
  }

  return { target, port, mode, yes, noStart, checkOnly };
}

function runNpmBuild() {
  console.log('[GemBridge] Building project...');
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const result = spawnSync(npmCmd, ['run', 'build'], {
    cwd: repoRoot,
    stdio: 'inherit',
    shell: process.platform === 'win32',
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

function askYesNo(question) {
  if (!process.stdin.isTTY || process.env.GEMBRIDGE_NO_PAUSE === '1') {
    return Promise.resolve(false);
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(/^(y|yes)$/i.test(String(answer).trim()));
    });
  });
}

async function isProxyHealthy(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, {
      signal: AbortSignal.timeout(1500),
    });
    return res.ok;
  } catch {
    return false;
  }
}

function distMissing() {
  return !fs.existsSync(cliPath) || !fs.existsSync(path.join(repoRoot, 'packages', 'proxy', 'dist', 'mcp-stdio.js'));
}

function needsRebuild(issues) {
  return issues.some((issue) => issue.includes('build'));
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const setupArgs = ['--mode', opts.mode, '--port', opts.port];
  if (opts.target) setupArgs.push('--target', opts.target);

  if (distMissing()) {
    runNpmBuild();
  }

  const inspect = () =>
    inspectInstallFreshness({
      targetDir: opts.target,
      mode: opts.mode,
      port: opts.port,
    });

  let result = inspect();
  if (opts.checkOnly) {
    if (result.fresh) {
      console.log('[检查] 反重力插件注册和本地构建产物已是最新。');
      process.exit(0);
    }
    console.log('[检查] 发现以下内容不是最新：');
    for (const issue of result.issues) console.log(`  - ${issue}`);
    process.exit(2);
  }

  if (result.fresh) {
    console.log('[检查] 反重力插件注册和本地构建产物已是最新。');
  } else {
    console.log('[检查] 发现以下内容不是最新：');
    for (const issue of result.issues) console.log(`  - ${issue}`);

    const shouldUpdate = opts.yes || (await askYesNo('是否现在更新到当前仓库版本？[y/N] '));
    if (shouldUpdate) {
      if (needsRebuild(result.issues) || distMissing()) {
        runNpmBuild();
      }
      const status = runSetup(setupArgs);
      if (status !== 0) {
        throw new Error('Installation failed.');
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

  if (await isProxyHealthy(opts.port)) {
    console.log(`[GemBridge] Proxy already running at http://127.0.0.1:${opts.port}`);
    console.log('[GemBridge] 如刚更新了插件，请重启反重力或刷新 Plugins / MCP 列表。');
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

  const exitCode = await new Promise((resolve) => {
    child.on('exit', (code, signal) => {
      if (signal) resolve(1);
      else resolve(code ?? 0);
    });
  });
  process.exit(exitCode);
}

main().catch((err) => {
  console.error(`[ERROR] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
