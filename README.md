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
| `gemini_web_status` | `refreshModels?` | 检查 Gemini 网页标签页是否在线，并返回当前模型与思考等级选项 |
| `gemini_web_ask` | `prompt` / `newChat?` / `model?` / `thinkingLevel?` / `timeoutSec?` | 向 Gemini 网页版提问并返回 Markdown 回复（支持模型与思考强度同步） |
| `gemini_web_new_chat` | 无 | 在 Gemini 网页版开启新对话 |

- **主动触发**：≥ 3 个文件的架构/重构规划、连续修复 2 次未果或根因不明、高危改动复核、多方案或长需求权衡。
- **静默降级**：简单问答与单文件小改直接本地处理；未打开 Gemini 网页时自动跳过，不打断工作流。
- **隐私红线**：规则禁止将 `.env`、API Key、Token、密码或私钥发往网页版，且所有建议均需在本地核实测试。

> [!TIP]
> **自动触发**：帮我给这个项目加个导出功能并整理目录  
> **手动触发**：让外置大脑帮我检查一下这个方案有没有坑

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
