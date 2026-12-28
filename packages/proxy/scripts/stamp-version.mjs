import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const rootPkgPath = path.join(repoRoot, 'package.json');
const distDir = path.resolve(__dirname, '../dist');
const versionFile = path.join(distDir, 'version.json');

const rootPkg = JSON.parse(fs.readFileSync(rootPkgPath, 'utf-8'));
if (typeof rootPkg.version !== 'string' || !rootPkg.version.trim()) {
  throw new Error(`Missing valid version in ${rootPkgPath}`);
}

fs.mkdirSync(distDir, { recursive: true });
fs.writeFileSync(versionFile, JSON.stringify({ version: rootPkg.version.trim() }, null, 2) + '\n', 'utf-8');
