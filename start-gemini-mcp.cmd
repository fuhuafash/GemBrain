@echo off
chcp 65001 >nul
cd /d "%~dp0"

if not exist "packages\proxy\dist\cli.js" (
  call npm run build
)

echo [Gemini MCP] 正在启动本地 Proxy (http://127.0.0.1:3006)...
node packages\proxy\dist\cli.js --watch
pause
