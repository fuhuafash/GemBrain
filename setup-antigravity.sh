#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

if [ ! -f "packages/proxy/dist/mcp-stdio.js" ]; then
  echo "[GemBridge] Building workspace..."
  npm run build
fi

echo "[GemBridge] Installing Antigravity plugin gemini-web-advisor..."
node packages/proxy/scripts/setup-antigravity.mjs "$@"
