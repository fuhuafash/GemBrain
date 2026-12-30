# GemBridge 架构说明

本文档说明 **GemBridge** 的模块边界、双主链路数据流、HTTP/MCP 接口契约与配置同步策略。

## 1. 模块与依赖边界

```text
plugin/gemini-web-advisor/   Antigravity 原生插件（运行期路由规则 + 提问技能 + mcp_config 模板）

packages/
├── shared/     (@gemini-mcp/shared)     零运行时依赖：类型、API 契约、mcp-call/mcp-result 协议
├── proxy/      (@gemini-mcp/proxy)      仅依赖 @modelcontextprotocol/sdk：HTTP 服务、McpManager、BridgeManager
└── extension/  (@gemini-mcp/extension)  零前端框架：原生 TS、Shadow DOM、esbuild
```

依赖方向保持单向：

```mermaid
flowchart LR
    Shared["@gemini-mcp/shared"]
    Proxy["@gemini-mcp/proxy"]
    Ext["@gemini-mcp/extension"]
    Plugin["plugin/gemini-web-advisor"]

    Proxy --> Shared
    Ext --> Shared
    Plugin -.->|"mcp-stdio.js 或 /mcp"| Proxy
```

## 2. 双主链路时序图

### 2.1 反重力调用 Gemini 网页（外置大脑链路）

```mermaid
sequenceDiagram
    participant AGY as Antigravity
    participant Stdio as mcp-stdio.js
    participant Proxy as Proxy + BridgeManager
    participant BG as background.ts
    participant CS as content.ts
    participant Gem as gemini.google.com

    AGY->>Stdio: tools/call gemini_web_ask
    Stdio->>Proxy: GET /health（未运行则单飞拉起 cli.js）
    Stdio->>Proxy: POST /api/bridge/ask
    Proxy-->>BG: 立即唤醒挂起的 POST /api/bridge/poll
    BG-->>CS: 返回 BridgeJob
    CS->>Gem: 校验草稿/newChat，填入并提交提问
    CS->>Proxy: POST /api/bridge/jobs/:id/progress（刷新 tab TTL）
    Gem-->>CS: 回复完成且稳定（跳过 <model-thoughts>）
    CS->>Proxy: POST /api/bridge/jobs/:id/complete（回传 Markdown）
    Proxy-->>Stdio: BridgeJobResult
    Stdio-->>AGY: MCP 工具响应
```

> 说明：上图展示默认的 `mcp-stdio.js` 自动拉起路径；若采用直连 HTTP `/mcp` 模式，Antigravity 直接向无状态 `/mcp` 端点发起请求，跳过 `mcp-stdio.js` 进程。

### 2.2 Gemini 网页调用本地/远程 MCP 工具

```mermaid
sequenceDiagram
    participant Gem as gemini.google.com
    participant CS as content.ts + ToolCard
    participant BG as background.ts
    participant Proxy as Proxy + McpManager
    participant MCP as External MCP Server

    Gem-->>CS: 输出 mcp-call 代码块
    CS->>CS: 解析并渲染状态胶囊（默认自动折叠源码）
    CS->>BG: chrome.runtime.sendMessage(PROXY_CALL_TOOL)
    BG->>Proxy: POST /api/tools/call
    Proxy->>MCP: stdio / streamable-http / sse callTool
    MCP-->>Proxy: 工具执行结果
    Proxy-->>BG: ToolCallResult
    BG-->>CS: 更新卡片状态并格式化 mcp-result
    CS->>Gem: 校验无用户草稿后回填并发送
```

## 3. HTTP、SSE 与 `/mcp` 接口契约

| 方法 | 路径 | 鉴权 | 用途与关键约束 |
| --- | --- | --- | --- |
| `GET` | `/health` | 无需 | 健康检查与 `bridgeConnected` 状态，`cli.ts` 启动时优先绑定监听 |
| `POST` | `/mcp` | 可选 Bearer | 无状态 Streamable HTTP MCP 端点；每次 POST 创建独立 Server + Transport，`GET`/`DELETE` 返回 `405` |
| `GET` | `/api/status` | 可选 Bearer | 聚合 `servers`、`tools`、`bridge`、`configSources` |
| `GET` | `/api/tools` | 可选 Bearer | 返回已连接服务的工具列表 |
| `POST` | `/api/tools/call` | 可选 Bearer | 执行工具调用，请求体限制 5MB，支持 `server__tool` 与消歧 |
| `POST` | `/api/reload` | 可选 Bearer | 重新加载合并配置并重连 MCP Server |
| `POST` | `/api/servers/:name/reconnect` | 可选 Bearer | 重连指定 MCP Server |
| `GET` | `/api/events` | 可选 Bearer | SSE 状态推送流，每 25s 发送 `: ping` 保活 |
| `GET` | `/api/bridge/status` | 可选 Bearer | 查询 Gemini 网页桥接状态与上次任务摘要 |
| `POST` | `/api/bridge/poll` | 可选 Bearer | 浏览器长轮询领任务；上报模型、思考等级、对话/任务模式与网页工具状态，绑定 `AbortSignal` 到 `res.once('close')`，同 `tabId` 自动去重 |
| `GET` | `/api/bridge/jobs/:id/files/:fileId` | 可选 Bearer | 按活跃任务分片下发已登记本地附件二进制（支持 `?offset=&length=`，单片上限 4MB），任务完成或超时后自动清理索引 |
| `POST` | `/api/bridge/jobs/:id/progress` | 可选 Bearer | 上报执行阶段并刷新对应标签页保活时间 |
| `POST` | `/api/bridge/jobs/:id/complete` | 可选 Bearer | 提交任务结果，释放暂存附件索引并解除等待中的 `/api/bridge/ask` |
| `POST` | `/api/bridge/ask` | 可选 Bearer | 入队提问任务（支持可选 `model`、`thinkingLevel`、`mode`、`webTool`、`files`），无在线标签页时立即返回失败 |
| `POST` | `/api/bridge/models` | 可选 Bearer | 入队 `list_models` 任务，实时读取网页端可用模型、思考等级、对话/任务模式与 `+` 菜单网页工具 |
| `POST` | `/api/bridge/new-chat` | 可选 Bearer | 入队新建对话任务 |

向反重力暴露的 3 个 MCP 工具：`gemini_web_status`（支持 `refreshModels`，返回 `currentModel`、`availableModels`、`currentThinkingLevel`、`availableThinkingLevels`、`currentMode`、`availableModes`、`activeWebTool` 与 `availableWebTools`）、`gemini_web_ask`（支持可选 `model`、`thinkingLevel`、`mode`、`webTool` 与 `files` 本地附件路径数组；模型/思考等级/模式/网页工具不可用时均附带 `[GemBridge]` 提示优雅降级）、`gemini_web_new_chat`（定义位于 `packages/proxy/src/mcp-bridge-server.ts`）。

## 4. 配置自动同步与防自递归

`packages/proxy/src/config.ts` 的 `loadMergedConfig()` 按以下顺序合并配置：

1. 读取 `~/.gemini/config/mcp_config.json`（除非传入 `--no-antigravity-sync`），兼容 `url` 与 `serverUrl`。
2. 读取本地可选的 `config.json`（同名项覆盖前者）。
3. 若两处文件都不存在，零配置直接启动桥接服务。

本地 `config.json` 可从仓库根目录的 `config.example.json` 复制并按需修改。`mcpServers.<name>` 支持以下字段：

- `type`：可选，支持 `stdio`、`streamable-http`、`sse`、`http`（省略时有 `command` 推断为 `stdio`，有 `url` / `serverUrl` 推断为 `http`）
- `stdio` 服务：`command`（必填）、`args`、`env`、`cwd`
- 远程服务：`url` 或 `serverUrl`（二选一必填）、`headers`
- 通用字段：`enabled`（默认 `true`）、`timeoutMs`（默认 `60000`）

### 环境变量

| 变量 | 作用模块 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `MCP_CONFIG` | `cli.ts` | `./config.json` | 可选本地外部 MCP 配置文件路径 |
| `MCP_PROXY_PORT` | `cli.ts` | `3006` | Proxy HTTP 监听端口 |
| `MCP_PROXY_HOST` | `cli.ts` | `127.0.0.1` | Proxy HTTP 绑定地址 |
| `MCP_PROXY_TOKEN` | `cli.ts` | 无 | `/api/*` 与 `/mcp` 的可选 Bearer 鉴权令牌（等同 `--token`） |
| `MCP_NO_ANTIGRAVITY_SYNC` | `cli.ts` | 未开启 | 设为 `1` 时禁用自动导入 `~/.gemini/config/mcp_config.json` |
| `GEMINI_MCP_PROXY_URL` | `mcp-stdio.ts` | `http://127.0.0.1:3006` | `mcp-stdio.js` 连接或自动拉起的 Proxy 地址 |
| `GEMINI_MCP_PROXY_TOKEN` | `mcp-stdio.ts` | 无 | `mcp-stdio.js` 访问 Proxy 及自动拉起时透传 `--token` 的 Bearer 令牌 |
| `GEMBRIDGE_NO_PAUSE` | `start-gemini-mcp.cmd` / `start-gemini-mcp.mjs` | 未开启 | 设为 `1` 时跳过启动脚本交互确认与 Windows 结束暂停（不影响 `cli.ts`） |
| `GEMBRIDGE_NO_OPEN` | `start-gemini-mcp.mjs` | 未开启 | 设为 `1` 时跳过启动脚本自动在默认浏览器打开 `https://gemini.google.com`（等同 `--no-open`） |
| `GEMBRIDGE_MAX_FILES` | `bridge-manager.ts` | `10` | 单次 `gemini_web_ask` 允许附加的最大本地文件数 |
| `GEMBRIDGE_MAX_FILE_BYTES` | `bridge-manager.ts` | `20971520` (20MB) | 单文件大小上限（字节） |
| `GEMBRIDGE_MAX_TOTAL_FILE_BYTES` | `bridge-manager.ts` | `52428800` (50MB) | 单次提问所有附件总大小上限（字节） |

> 开启 Bearer 鉴权（`MCP_PROXY_TOKEN` 或 `--token`）后，除 `GET /health` 外全部 `/api/*` 与 `/mcp` 都会校验令牌：Chrome 扩展需在控制中心「访问令牌」中填入同一令牌，`mcp-stdio.js` 需配置 `GEMINI_MCP_PROXY_TOKEN`，直连 `/mcp` 的客户端需附带 `Authorization: Bearer <token>`。

为防止 Proxy 把自己当成外部 MCP 递归连接，`isSelfServerEntry()` 会自动跳过以下条目：

- 服务名为 `gemini-web`（忽略大小写）
- `stdio` 参数包含 `mcp-stdio.js`
- 远程 URL 指向本机 `127.0.0.1` / `localhost` 的当前 Proxy 端口且路径为 `/mcp`

## 5. 关键生命周期不变量

- **Proxy 快速就绪**：`cli.ts` 先执行 `server.listen()`，再在后台异步执行 `reload()`。
- **单飞拉起**：`mcp-stdio.ts` 使用 `startingProxyPromise` 防止并发调用拉起多个 Proxy，并固定 `cwd` 为仓库根目录，且所有日志走 `console.error`。
- **资源回收**：`McpManager.connectServer` 在超时、`listTools()` 失败或 `http -> sse` 回退前均调用 `closeClient()`。
