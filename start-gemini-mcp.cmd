@echo off
chcp 65001 >nul
cd /d "%~dp0"

node packages\proxy\scripts\start-gemini-mcp.mjs %*
if errorlevel 1 (
  echo [ERROR] Start failed.
  if /i not "%GEMBRIDGE_NO_PAUSE%"=="1" pause
  exit /b 1
)

if /i not "%GEMBRIDGE_NO_PAUSE%"=="1" pause
