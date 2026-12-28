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

## ✨ 特性

- **🧠 原生反重力插件**：安装即启用外置大脑路由规则，复杂规划、卡壳排错、高危复核时自动请教 Gemini 网页版；简单问题或网页未开时静默降级。
- **💸 零额外 API 费用**：直接复用浏览器内 Gemini 网页版额度，所有通信仅限本机 `127.0.0.1`。
- **🎨 Apple HIG 极简体验**：自适应浅/深色毛玻璃灵动胶囊与控制中心，默认全自动执行并折叠原始代码块，自带草稿防覆盖与历史防重放。
- **⚡ 轻量免折腾**：扩展零前端框架依赖；`stdio` 入口首次调用自动静默拉起 Proxy，自动同步 `~/.gemini/config/mcp_config.json`。

## 🚀 快速开始

### 1️⃣ 构建项目

```bash
npm install && npm run build
```

### 2️⃣ 安装反重力插件

```bash
# 通用命令（Windows 也可直接双击 setup-antigravity.cmd）
npm run setup:antigravity

# macOS / Linux
./setup-antigravity.sh
```

> - 卸载插件：`npm run uninstall:antigravity`
> - 仅注册 MCP 工具（不装外置大脑规则）：在脚本后追加 `--legacy-mcp`
> - Windows 日常启动：双击 `start-gemini-mcp.cmd`。它会先检查插件注册和本地 dist 是否最新，过期时询问是否更新，然后再启动 Proxy

### 3️⃣ 加载 Chrome 扩展

1. 打开 `chrome://extensions/` 并开启右上角 **开发者模式**
2. 点击 **加载已解压的扩展程序**，选择本仓库的 `packages/extension/dist`
3. 打开 [https://gemini.google.com](https://gemini.google.com) 并保持登录标签页开启

右下角出现绿点毛玻璃 **GemBridge** 胶囊即表示就绪。

## 🧠 外置大脑工具与触发策略

| 工具 | 参数 | 说明 |
| :--- | :--- | :--- |
| `gemini_web_status` | 无 | 检查 Gemini 网页标签页是否在线 |
| `gemini_web_ask` | `prompt` / `newChat?` / `timeoutSec?` | 向 Gemini 网页版提问并返回 Markdown 回复 |
| `gemini_web_new_chat` | 无 | 在 Gemini 网页版开启新对话 |

- **主动触发**：预计改动 ≥ 3 个文件的架构/重构规划、同一 Bug 连续修复 2 次未果、鉴权/并发等高危改动复核。
- **静默降级**：简单问答与单文件小改直接本地处理；未打开 Gemini 网页时自动跳过，不打断工作流。
- **隐私红线**：规则禁止将 `.env`、API Key、Token、密码或私钥发往网页版，且所有建议均需在本地核实测试。

## 📂 目录结构

```text
GemBridge/
├── plugin/gemini-web-advisor/   反重力原生插件（manifest / 路由规则 / 提问技能）
├── packages/
│   ├── shared/                  零运行时依赖（类型契约 / 协议解析）
│   ├── proxy/                   本地 MCP Proxy / Bridge / stdio 自动拉起入口
│   └── extension/               Chrome MV3 扩展（灵动胶囊 / 控制中心）
├── docs/                        工程文档（架构 / 扩展指南 / 测试与发布）
├── setup-antigravity.cmd        Windows 一键安装插件
├── setup-antigravity.sh         macOS / Linux 一键安装插件
├── start-gemini-mcp.cmd         Windows 日常入口：检查注册后启动 Proxy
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
