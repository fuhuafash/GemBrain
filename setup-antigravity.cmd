@echo off
chcp 65001 >nul
cd /d "%~dp0"

if not exist "packages\proxy\dist\mcp-stdio.js" (
  echo [GemBridge] First run, building project...
  call npm run build
  if errorlevel 1 (
    echo [ERROR] Build failed. Ensure Node.js 22+ is installed and run "npm install".
    if /i not "%GEMBRIDGE_NO_PAUSE%"=="1" pause
    exit /b 1
  )
)

echo [GemBridge] Installing Antigravity plugin gemini-web-advisor...
node packages\proxy\scripts\setup-antigravity.mjs %*
if errorlevel 1 (
  echo [ERROR] Installation failed.
  if /i not "%GEMBRIDGE_NO_PAUSE%"=="1" pause
  exit /b 1
)

if /i not "%GEMBRIDGE_NO_PAUSE%"=="1" pause
