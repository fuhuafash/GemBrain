# 测试与发布检查指南

本文档汇总 GemBrain 的自动化测试范围、真实浏览器冒烟清单与开源发布检查项。

## 1. 自动化验证命令

`.github/workflows/ci.yml` 在 `ubuntu-latest` 与 `windows-latest` 上使用 Node.js 22 执行 `npm ci`、`npm run build`、`npm run typecheck` 与 `npm test`，并分别用临时目录跑启动脚本冒烟测试。另有独立任务在 `ubuntu-latest` 上按 git blob / `.gitattributes` 校验启动脚本编码、换行与可执行位，避免 `core.autocrlf` 干扰。

每次修改代码后，在仓库根目录执行：

```powershell
npm run build
npm run typecheck
npm test
```

各命令校验内容：

- `npm run build`：依次编译 `@gemini-mcp/shared`、`@gemini-mcp/proxy` 并用 esbuild 打包 `@gemini-mcp/extension`（同时生成 16/48/128 PNG 图标）。
- `npm run typecheck`：以 `strict: true` 对三个包执行 `tsc --noEmit`。
- `npm test`：运行以下全部离线测试（共 58 项）：
  - `packages/shared/test/protocol.test.mjs`（22 项）：`mcp-call` 单条/批量解析、通用 JSON 回退、流式半截 JSON 容错、工具消歧、提示词构建、长输出头尾截断与内嵌围栏转义、`resolveThinkingLevelSelection` 思考等级匹配/就近降级/最高档策略、`splitModelAndThinkingLabel` 后缀拆分、泛型 `syncOptionSelection`、`resolveModeSelection` 对话/任务模式解析、`resolveWebToolSelection` / `isUploadMenuActionLabel` `+` 菜单工具匹配与过滤、`guessMimeType` 常见扩展名推断，以及 `mergeBridgeModelState` 统一状态合并语义。
  - `packages/proxy/test/proxy.test.mjs`（16 项）：
    - `stdio` 与 `streamable-http` 多服务聚合、Bearer 鉴权、工具调用与 `/api/reload`
    - 反重力 MCP Client → `/mcp` → `BridgeManager` → 模拟扩展长轮询端到端链路（含 MCP `instructions` 契约、模型与思考等级同步及降级提示）
    - `BridgeManager` + `/mcp` 模式切换、网页工具与分片附件传输端到端链路（含 Bearer 鉴权、分片组装及任务完成后 404 自动清理）
    - `BridgeManager.enqueueAsk` 附件校验（文件不存在、目录路径、数量/单文件/总大小上限拦截）
    - `loadMergedConfig` 自动同步反重力配置、`serverUrl` 兼容与自递归过滤
    - `setup-antigravity.mjs` 原生插件安装/卸载、`rules/AGENTS.md` 瘦身守卫、`SKILL.md` frontmatter/步骤结构及 `plugin.json` 元数据检查
    - `setup-antigravity.mjs --check` 识别未安装、版本过期与更新后的最新状态
    - `start-gemini-mcp.mjs` 参数校验、只读 `--check` 与 `--no-start --yes` 安装流程
    - `start-gemini-mcp.mjs` 跨平台默认浏览器拉起命令构建、`--no-open` / `GEMBRAIN_NO_OPEN`、已在线跳过与 Proxy 就绪等待逻辑
    - `setup-antigravity.mjs --legacy-mcp` 合并与 `.bak` 备份
    - `BridgeManager` 取消过期 poll waiter、同 `tabId` 去重与活跃任务标签页保活
    - `McpManager` 超时 `stdio` 子进程干净回收无挂起
    - `BridgeManager` 在 `recordTab()` 与 `completeJob()` 下保持 `availableModels`/`availableThinkingLevels` 选中态同步、切模型清理旧思考缓存及空数组防误清
  - `packages/extension/test/`（20 项）：
    - `response-markdown.test.mjs`（8 项）：2026 版 `ice-code-block` 折叠/展开态过滤、`[data-testid="code-block"]` 语言围栏提取与头栏不外泄、无思考区普通表格回复兼容、旧版 `<code-block>`/`<model-thoughts>` 兼容、`mcp-call` 外层包装容器识别、内嵌 `` ``` `` 围栏升级与语言别名映射。
    - `gemini-model-menu.test.mjs`（3 项）：模型/思考等级菜单项与子菜单触发器纯 DOM 解析、`filterThinkingOptionElements` 过滤 `+` 菜单项并锁定单面板、`SEND_BUTTON_SELECTOR` 新旧发送按钮匹配。
    - `mcp-scanner.test.mjs`（5 项）：`protectResponse()` 桥接回复防误执行与不折叠保留 `mcp-call` 原文、`isBridgeJobActive()` 护栏与防合成点击污染、SPA 路由水合防重放与真实用户提交自动执行、`dispose()` 监听器/Observer/定时器幂等回收。
    - `gemini-mode-tool-upload.test.mjs`（4 项）：`GeminiModeSwitcher` 对话/任务按钮组探测与隔离、`GeminiToolsMenu` 上传项过滤/开关标记/工具胶囊与文件胶囊区分、新版 `menuitemcheckbox` 规范工具分类与别名匹配、`GeminiFileUploader` 分片二进制重建与预览/进度条/错误检测。

### 离线测试原则

- `stdio` 测试统一使用 `process.execPath` 启动仓库内 mock 脚本，不依赖外网或 `npx`。
- HTTP 测试服务统一绑定 `127.0.0.1` 端口 `0`（随机空闲端口）。
- 安装脚本测试必须传 `--target <os.tmpdir() 下的临时目录>`，严禁触碰真实 `~/.gemini/config/`。

## 2. 启动脚本实测方法

改动 `start-gemini-mcp.cmd`、`start-gemini-mcp.sh`、`setup-antigravity.mjs` 或 `start-gemini-mcp.mjs` 后，用真实入口脚本验证：

```powershell
$env:GEMBRAIN_NO_PAUSE = '1'
$tmp = Join-Path $env:TEMP 'gembrain-cmd-test'
cmd.exe /c "start-gemini-mcp.cmd --target `"$tmp`" --no-start --yes"
Remove-Item -Recurse -Force $tmp
```

```bash
tmp="$(mktemp -d)"
./start-gemini-mcp.sh --target "$tmp" --no-start --yes
rm -rf "$tmp"
```

确认退出码为 `0`、中文输出无乱码、无 `'...' 不是内部或外部命令` 报错，且 `.cmd`/`.bat`/`.vbs` 为纯 ASCII + CRLF，`.sh` 为 LF。启动脚本实测必须带临时 `--target` 和 `--no-start`，严禁写入真实 `~/.gemini/config/`，也不要在测试里拉起真实 Proxy。

## 3. Chrome 实机冒烟测试清单

自动化测试无法覆盖真实登录后的 Gemini Web DOM，涉及 `extension` 改动时建议在浏览器核对：

1. 在 `chrome://extensions/` 重新加载 `packages/extension/dist`，刷新 `https://gemini.google.com`。
2. 确认右下角出现 **GemBrain** 灵动胶囊，Proxy 启动后圆点变绿。
3. 在 Gemini 网页切换浅色/深色主题，确认胶囊、控制中心和工具执行条同步跟随。
4. 从反重力调用 `gemini_web_status({ refreshModels: true })`，确认返回 `currentModel`、`availableModels`、`currentThinkingLevel` 与 `availableThinkingLevels`，且双层菜单自动收起不遮挡输入框。
5. 调用 `gemini_web_ask` 验证思考强度同步：对齐档位（示例：`thinkingLevel: "high"` 对应页面 `高`）无告警且面板徽标与当前选中态一致（如 `Neon (高)`，以当前账号实际模型名为准）；不支持的更高档位（示例：`xhigh`）自动降级到最接近的可用档并附 `[GemBrain] 思考等级提示`；传 `max` 或在 Orchestrator 模式下自动选最高可用档且无降级告警；无思考等级选项的模型跳过不报错。
6. 使用 Thinking 模型时确认返回结果不含 `<model-thoughts>` 思考过程，且 Markdown 表格与代码块完整。
7. 在输入框输入草稿（或挂载未发送附件）后触发 `gemini_web_ask(newChat: false)`，确认草稿与附件均未被覆盖并返回友好错误。
8. 在左侧栏切换到包含 `mcp-call` 的历史对话，确认不会自动重放工具调用。
9. 调用 `gemini_web_ask` 验证对话/任务模式与 `+` 菜单网页工具：`mode: "task"` / `mode: "chat"` 正确切换且控制中心显示对应徽标；`webTool: "canvas"` / `"google-search"` / `"deep-research"` 正确选中并生成胶囊，`webTool: "none"` 可清除激活态。
10. 调用 `gemini_web_ask` 携带 `files`（例如 1 张 PNG 截图 + 1 个代码/PDF 文件），确认无系统文件选择框弹出、附件预览与上传进度条完成后自动提交，且回复准确反映附件内容。

## 4. 提交与开源发布检查表

- [ ] `npm run build`、`npm run typecheck`、`npm test` 全部通过（与 `.github/workflows/ci.yml` 的 Ubuntu / Windows 任务一致）。
- [ ] 启动脚本冒烟测试使用临时 `--target` 与 `--no-start`，Windows 侧设置 `GEMBRAIN_NO_PAUSE=1`，且不触碰真实 `~/.gemini/config/`。
- [ ] CI 脚本格式检查通过：`.cmd` / `.vbs` 为纯 ASCII + CRLF，`.sh` 为 LF 且 git 模式为 `100755`。
- [ ] 修改 `package.json` 的名称、版本或依赖时，已同步更新 `package-lock.json`（保障 CI `npm ci`）。
- [ ] `git status --short` 中没有 `node_modules/`、`dist/`、`config.json`、`*.bak` 或根目录 `/AGENTS.md`（本地规则、已写入 `.gitignore`，注意与受跟踪的 `plugin/gemini-web-advisor/rules/AGENTS.md` 区分）。
- [ ] `plugin/gemini-web-advisor/rules/AGENTS.md` 未被 `.gitignore` 误忽略，且体积远低于 24 KB 上限。
- [ ] 仓库文本中无个人用户名或本机绝对路径残留。
- [ ] `start-gemini-mcp.sh` 保持 `100755` 可执行位；Windows 脚本保持 CRLF + 纯 ASCII。
