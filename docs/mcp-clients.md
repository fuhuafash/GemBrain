# Cursor / Claude Code / Windsurf 接入

标准 MCP 客户端可通过 `gemini-web` 调用 Gemini 网页版。推荐 stdio：客户端启动 `packages/proxy/dist/mcp-stdio.js`，本地 Proxy 未运行时会自动拉起。也可在 Proxy 已启动后直连 HTTP `/mcp`。

## 前置条件

1. 在仓库根目录执行 `npm install && npm run build`
2. 在 `chrome://extensions/` 加载已解压扩展 `packages/extension/dist`
3. 打开并保持已登录的 [https://gemini.google.com](https://gemini.google.com) 标签页

将下方示例中的路径替换为本机仓库绝对路径。默认 Proxy 监听 `127.0.0.1:3006`，MCP 地址为 `http://127.0.0.1:3006/mcp`。

## 推荐：stdio（`mcp-stdio.js` 自动启动本地 Proxy）

`mcp-stdio.js` 默认连接 `http://127.0.0.1:3006`（可用 `GEMINI_MCP_PROXY_URL` 覆盖）。若已用 `MCP_PROXY_TOKEN` 或 `--token` 开启 Bearer 鉴权，在客户端环境变量中设置相同的 `GEMINI_MCP_PROXY_TOKEN`。

```json
{
  "mcpServers": {
    "gemini-web": {
      "command": "node",
      "args": ["/absolute/path/to/GemBrain/packages/proxy/dist/mcp-stdio.js"],
      "env": {
        "GEMINI_MCP_PROXY_URL": "http://127.0.0.1:3006"
      }
    }
  }
}
```

### Cursor

写入项目级 `.cursor/mcp.json` 或全局 `~/.cursor/mcp.json`。

### Claude Code

项目根目录写入 `.mcp.json`，并在上述 JSON 中增加 `"type": "stdio"`。或执行：

```bash
claude mcp add --transport stdio --env GEMINI_MCP_PROXY_URL=http://127.0.0.1:3006 gemini-web -- node /absolute/path/to/GemBrain/packages/proxy/dist/mcp-stdio.js
```

### Windsurf

写入 `~/.codeium/windsurf/mcp_config.json`。保存后在 Cascade 的 MCP 面板点击刷新。

## 备选：直连 HTTP `/mcp`

Proxy 需已运行：仓库根目录执行 `npm run start:proxy`（默认 `http://127.0.0.1:3006`）。`/mcp` 为无状态 Streamable HTTP 端点，仅接受 `POST`。

```json
{
  "mcpServers": {
    "gemini-web": {
      "url": "http://127.0.0.1:3006/mcp"
    }
  }
}
```

Claude Code 的 `.mcp.json` 需写 `"type": "http"`，或执行：

```bash
claude mcp add --transport http gemini-web http://127.0.0.1:3006/mcp
```

Windsurf 可用 `url` 或 `serverUrl`，地址同为 `http://127.0.0.1:3006/mcp`。开启 Bearer 鉴权时附加 `Authorization: Bearer <token>`；Claude Code 可用 `--header "Authorization: Bearer <token>"`。

接入成功后，客户端可调用 `gemini_web_status`、`gemini_web_ask` 与 `gemini_web_new_chat`。
