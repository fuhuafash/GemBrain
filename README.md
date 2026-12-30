<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:4F46E5,50:007AFF,100:06B6D4&height=200&section=header&text=GemBridge&fontSize=48&fontColor=ffffff&fontAlignY=38&desc=Antigravity%20%E5%A4%96%E7%BD%AE%E5%A4%A7%E8%84%91%E6%A1%A5%E6%8E%A5%E5%99%A8&descAlignY=60&descSize=17" width="100%" alt="GemBridge" />

**让 Gemini 网页版成为 Antigravity 的外置大脑**

[![CI](https://img.shields.io/github/actions/workflow/status/fuhuafash/GemBridge/ci.yml?branch=main&style=for-the-badge&logo=githubactions&logoColor=white&label=CI)](https://github.com/fuhuafash/GemBridge/actions)
[![Stars](https://img.shields.io/github/stars/fuhuafash/GemBridge?style=for-the-badge&logo=github&color=F59E0B&label=Stars)](https://github.com/fuhuafash/GemBridge/stargazers)
[![最近提交](https://img.shields.io/github/last-commit/fuhuafash/GemBridge?style=for-the-badge&logo=git&color=10B981&label=%E6%9C%80%E8%BF%91%E6%8F%90%E4%BA%A4)](https://github.com/fuhuafash/GemBridge/commits/main)
[![许可证](https://img.shields.io/github/license/fuhuafash/GemBridge?style=for-the-badge&color=4F46E5&label=%E8%AE%B8%E5%8F%AF%E8%AF%81)](LICENSE)

[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Node.js](https://img.shields.io/badge/Node.js-22+-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org)
[![Chrome MV3](https://img.shields.io/badge/Chrome-MV3-4285F4?style=flat-square&logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/extensions)
[![MCP](https://img.shields.io/badge/MCP-Protocol-007AFF?style=flat-square)](https://modelcontextprotocol.io)

</div>

GemBridge 把已登录的 Gemini 网页版接到 Antigravity，提升 Antigravity 工作质量。

## ✨ 特性

- **🧠 原生反重力插件**：安装即启用外置大脑路由规则
- **🎛️ 模型、思考等级与模式自动同步**：对齐当前模型与思考强度，并按任务复杂度在「对话 / 任务」模式间自动分流
- **🧰 网页原生能力联动**：按需调用深度调研、Canvas、联网搜索与多媒体生成，省下本地额度
- **💸 零额外 API 费用**：使用浏览器内 Gemini 网页版额度
- **⚡ 轻量免折腾**：扩展零前端框架依赖，脚本一键部署

## 🚀 快速开始

### 1️⃣ 构建项目

```bash
npm install && npm run build
```

### 2️⃣ 安装并启动

```bash
# Windows
start-gemini-mcp.cmd
# macOS / Linux
./start-gemini-mcp.sh
```

脚本会先检查反重力插件注册和本地 dist 是否最新，过期时询问是否更新，再启动 Proxy 并自动用系统默认浏览器打开 Gemini 网页端

> 仅安装反重力插件：`npm run setup:antigravity`  
> 卸载插件：`npm run uninstall:antigravity`  
> 仅注册 MCP 工具，不装外置大脑规则：`npm run setup:antigravity -- --legacy-mcp`

### 3️⃣ 加载 Chrome 扩展

1. 打开 `chrome://extensions/` 并开启右上角 **开发者模式**
2. 点击 **加载已解压的扩展程序**，选择本仓库的 `packages/extension/dist`
3. 打开或刷新 [https://gemini.google.com](https://gemini.google.com) 并保持登录标签页开启

右下角出现绿点毛玻璃 **GemBridge** 胶囊即表示就绪。

## 🧠 外置大脑工具与触发策略

| 工具 | 参数 | 说明 |
| :--- | :--- | :--- |
| `gemini_web_status` | `refreshModels?` | 检查 Gemini 网页标签页是否在线，并返回模型、思考等级、对话/任务模式与 `+` 菜单网页工具 |
| `gemini_web_ask` | `prompt` / `newChat?` / `model?` / `thinkingLevel?` / `mode?` / `webTool?` / `files?` / `timeoutSec?` | 向 Gemini 网页版提问并返回 Markdown 回复，支持本地文件上传、模式自动分流、网页工具与模型/思考等级同步 |
| `gemini_web_new_chat` | 无 | 在 Gemini 网页版开启新对话 |

- **自动介入**：复杂规划、大改复核、卡壳排错，或需要深度调研与看图读文档时自动调用。
- **智能选模式与工具**：按任务轻重自动切换「对话 / 任务」模式，并按需启用深度调研、搜索或 Canvas，也随时听你指定。
- **无感降级**：日常小改直接本地完成；没开 Gemini 网页时静默跳过，不打断工作流。
- **隐私与安全**：自动回避密钥和隐私文件，所有外部建议均在本地验证后生效。

> [!TIP]
> **自动触发**：帮我给这个项目加个导出功能并整理目录  
> **手动触发**：让外置大脑帮我检查一下这个方案有没有坑

## 🆕 最近更新（v0.1.1）

- **对话 / 任务模式自动切换**：支持在「对话」与「任务」模式间按需切换，长任务自动放宽超时与稳定等待，控制中心同步显示当前状态。
- **`+` 菜单网页工具联动**：支持自动启用或清除深度调研、Canvas、联网搜索、图片/视频/音乐生成与学习辅导，兼容二级「更多工具」展开与新版网页菜单，不误触设置开关。
- **本地文件与图片直传**：提问可直接附带本地图片、PDF、代码或日志，经分片无弹窗自动上传至网页版，任务完成后自动清理暂存。
- **插件规则与协议重构**：常驻规则瘦身约 64%、技能文档升级为自包含四步流程，补齐 MCP `instructions` 与插件推荐提示词，并新增省额度网页端分流策略。
- **一键打开网页端与质量加固**：启动脚本就绪后自动用默认浏览器打开 Gemini 网页（已在线自动跳过，支持 `--no-open`），离线回归测试扩充至 58 项。

## 📂 目录结构

```text
GemBridge/
├── plugin/gemini-web-advisor/   反重力原生插件（manifest / rules/AGENTS.md / 提问技能）
├── packages/
│   ├── shared/                  零运行时依赖（类型契约 / 协议解析）
│   ├── proxy/                   本地 MCP Proxy / Bridge / stdio 入口 / scripts 安装脚本
│   └── extension/               Chrome MV3 扩展（灵动胶囊 / 控制中心 / scripts 打包脚本）
├── docs/                        工程文档（架构 / 扩展指南 / 测试与发布）
├── start-gemini-mcp.cmd         Windows 日常入口：检查注册、启动 Proxy 并打开 Gemini
├── start-gemini-mcp.sh          macOS / Linux 日常入口：检查注册、启动 Proxy 并打开 Gemini
├── start-gemini-mcp-silent.vbs  可选：Windows 静默后台启动
├── config.example.json          外部 MCP 配置示例
└── .github/workflows/ci.yml     GitHub Actions CI
```



## 🤝 参与贡献

欢迎提交 Issue 与 Pull Request，开发规范与调试说明见 [CONTRIBUTING.md](CONTRIBUTING.md)。

---

<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:06B6D4,50:007AFF,100:4F46E5&height=110&section=footer" width="100%" alt="footer" />

<sub>基于 <a href="LICENSE">MIT</a> 协议开源 · Made by <a href="https://github.com/fuhuafash">fuhuafash</a></sub>

</div>
