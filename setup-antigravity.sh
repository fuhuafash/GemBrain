#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

if [ ! -f "packages/proxy/dist/mcp-stdio.js" ]; then
  echo "[Gemini MCP] Building workspace..."
  npm run build
fi

echo "[Gemini MCP] Installing Antigravity plugin gemini-web-advisor..."
node packages/proxy/scripts/setup-antigravity.mjs "$@"

echo ""
echo "[Done] Installed Antigravity plugin: gemini-web-advisor"
echo "Next steps:"
echo "  1. Restart Antigravity (or refresh MCP / Plugins)."
echo "  2. Open chrome://extensions/ and load unpacked: $SCRIPT_DIR/packages/extension/dist"
echo "  3. Keep a logged-in https://gemini.google.com tab open in Chrome."
