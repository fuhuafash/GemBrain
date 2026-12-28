import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const iconsDir = path.join(distDir, 'icons');

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function createIconPng(size) {
  const raw = Buffer.alloc(size * (1 + size * 4));
  const half = size / 2;

  for (let y = 0; y < size; y++) {
    const rowStart = y * (1 + size * 4);
    raw[rowStart] = 0; // filter byte: None
    for (let x = 0; x < size; x++) {
      const idx = rowStart + 1 + x * 4;
      const nx = (x + 0.5) / size;
      const ny = (y + 0.5) / size;

      // Rounded square background in Gemini blue -> indigo gradient.
      const pad = 0.06;
      const r = 0.24;
      const dx = Math.max(pad + r - nx, 0, nx - (1 - pad - r));
      const dy = Math.max(pad + r - ny, 0, ny - (1 - pad - r));
      const inBg = dx * dx + dy * dy <= r * r;

      if (!inBg) {
        raw[idx] = 0;
        raw[idx + 1] = 0;
        raw[idx + 2] = 0;
        raw[idx + 3] = 0;
        continue;
      }

      // Gradient color from #2563eb to #7c3aed
      const t = (nx + ny) * 0.5;
      let red = Math.round(37 + (124 - 37) * t);
      let green = Math.round(99 + (58 - 99) * t);
      let blue = Math.round(235 + (237 - 235) * t);

      // Crisp centered 4-point Gemini-inspired diamond star.
      const sx = Math.abs((x + 0.5 - half) / (size * 0.32));
      const sy = Math.abs((y + 0.5 - half) / (size * 0.32));
      const starDist = Math.pow(sx, 0.72) + Math.pow(sy, 0.72);
      if (starDist < 0.92) {
        const blend = starDist < 0.75 ? 1 : (0.92 - starDist) / 0.17;
        red = Math.round(red + (255 - red) * blend);
        green = Math.round(green + (255 - green) * blend);
        blue = Math.round(blue + (255 - blue) * blend);
      }

      raw[idx] = red;
      raw[idx + 1] = green;
      raw[idx + 2] = blue;
      raw[idx + 3] = 255;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const idat = zlib.deflateSync(raw);
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

async function build() {
  fs.rmSync(distDir, { recursive: true, force: true });
  fs.mkdirSync(iconsDir, { recursive: true });

  await Promise.all([
    esbuild.build({
      entryPoints: [path.join(rootDir, 'src/background.ts')],
      bundle: true,
      format: 'esm',
      target: ['chrome114'],
      outfile: path.join(distDir, 'background.js'),
      sourcemap: false,
      logLevel: 'info',
    }),
    esbuild.build({
      entryPoints: [path.join(rootDir, 'src/content.ts')],
      bundle: true,
      format: 'iife',
      target: ['chrome114'],
      outfile: path.join(distDir, 'content.js'),
      sourcemap: false,
      logLevel: 'info',
    }),
    esbuild.build({
      entryPoints: [path.join(rootDir, 'src/popup.ts')],
      bundle: true,
      format: 'esm',
      target: ['chrome114'],
      outfile: path.join(distDir, 'popup.js'),
      sourcemap: false,
      logLevel: 'info',
    }),
  ]);

  const rootPkg = JSON.parse(fs.readFileSync(path.resolve(rootDir, '../../package.json'), 'utf-8'));
  const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, 'manifest.json'), 'utf-8'));
  if (typeof rootPkg.version === 'string' && rootPkg.version.trim()) {
    manifest.version = rootPkg.version.trim();
  }
  fs.writeFileSync(path.join(distDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf-8');
  fs.copyFileSync(path.join(rootDir, 'popup.html'), path.join(distDir, 'popup.html'));

  for (const size of [16, 48, 128]) {
    fs.writeFileSync(path.join(iconsDir, `icon${size}.png`), createIconPng(size));
  }

  console.log(`[extension] Built successfully -> ${distDir}`);
}

build().catch((err) => {
  console.error('[extension] Build failed:', err);
  process.exit(1);
});
