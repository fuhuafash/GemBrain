@echo off
chcp 65001 >nul
cd /d "%~dp0"

if not exist "packages\proxy\dist\mcp-stdio.js" (
  echo [Gemini MCP] 首次运行，正在构建项目...
  call npm run build
  if errorlevel 1 (
    echo [错误] 构建失败，请确认已安装 Node.js 22+ 并运行过 npm install。
    pause
    exit /b 1
  )
)

echo [Gemini MCP] 正在安装反重力插件 gemini-web-advisor...
node packages\proxy\scripts\setup-antigravity.mjs %*
if errorlevel 1 (
  echo [错误] 安装失败。
  pause
  exit /b 1
)

echo.
echo [完成] 已成功安装反重力原生插件 gemini-web-advisor！
echo 插件包含：gemini-web MCP 桥接 + 外置大脑路由规则 + 结构化提问技能。
echo 以后可在反重力设置中一键开启 / 关闭该插件。
echo.
echo 下一步：
echo   1. 重启反重力（或刷新 MCP / Plugins 列表）
echo   2. 在 Chrome 打开 chrome://extensions/ 并加载解压扩展：%cd%\packages\extension\dist
echo   3. 打开 https://gemini.google.com 并保持登录标签页开启
echo.
pause
