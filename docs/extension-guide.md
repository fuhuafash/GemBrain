# Chrome 扩展开发指南

本文档面向维护 `packages/extension` 的开发者，说明 `SiteAdapter` 抽象、DOM 选择器维护点以及 Gemini Web SPA 场景下的防 Bug 不变量。

## 1. 架构与安全约束

- **零前端框架**：全部 UI 使用原生 TypeScript + Shadow DOM 隔离样式，通过 `packages/extension/scripts/build.mjs`（esbuild）打包至 `packages/extension/dist/`。
- **模块化分层**：
  - `content.ts`：组合根入口（`Sidebar` 绑定、状态轮询与上下文失效统一清理）。
  - `bridge-worker.ts`：反重力外置大脑长轮询链路，通过 `@gemini-mcp/shared` 的 `mergeBridgeModelState()` 维护单一模型/思考等级状态。
  - `mcp-scanner.ts`：网页 MCP 工具卡片扫描、SPA 历史防重放与自动批量执行。
  - `gemini-adapter.ts` / `gemini-model-menu.ts` / `gemini-mode-switcher.ts` / `gemini-tools-menu.ts` / `gemini-file-upload.ts` / `response-markdown.ts` / `dom-utils.ts`：基础页面适配、双层模型菜单探测、对话/任务模式切换、`+` 菜单网页工具管理、无弹窗附件上传、回复 Markdown 提取与共享 DOM 工具。
  - `sidebar.ts` / `sidebar-styles.ts` / `tool-card.ts`：控制中心 UI、静态样式与工具执行胶囊。
- **禁止从 content script 直接 fetch 本地 Proxy**：所有 `http://127.0.0.1:*` 请求必须经 `chrome.runtime.sendMessage` 交由 `background.ts` Service Worker 转发，以绕过 Mixed Content 与 Private Network Access 限制。
- **防 XSS**：严禁把模型输出或工具结果写入 `innerHTML`。输入文本注入通过逐行创建 `<p>` / `<br>` 并设置 `textContent` 完成；卡片与控制中心同样只使用 `textContent`。

## 2. `SiteAdapter` 接口与选择器维护

核心抽象定义在 `packages/extension/src/gemini-adapter.ts`：

```ts
export interface SiteAdapter {
  getInputElement(): HTMLElement | null;
  getDraftText(): string;
  hasPendingAttachments(): boolean;
  insertText(text: string, mode?: 'replace' | 'append'): boolean;
  submit(): boolean;
  isStreaming(): boolean;
  getResponses(): HTMLElement[];
  extractCodeBlocks(responseEl: HTMLElement): ExtractedCodeBlock[];
  extractResponseMarkdown(responseEl: HTMLElement): string;
  startNewChat(): Promise<boolean>;
  getCurrentModel(): string | undefined;
  getCurrentModelAndThinking(
    knownModels?: BridgeModelOption[],
    knownLevels?: BridgeThinkingOption[],
  ): { model?: string; thinkingLevel?: string };
  readVisibleModelOptions(): BridgeModelOption[];
  readVisibleThinkingLevel(): string | undefined;
  readVisibleThinkingOptions(): BridgeThinkingOption[];
  listModels(): Promise<{
    currentModel?: string;
    availableModels: BridgeModelOption[];
    currentThinkingLevel?: string;
    availableThinkingLevels?: BridgeThinkingOption[];
  }>;
  selectModel(target: string): Promise<ModelSelectResult>;
  selectThinkingLevel(target: string): Promise<ThinkingSelectResult>;
  getCurrentMode(): string | undefined;
  listModes(): { currentMode?: string; availableModes: BridgeModeOption[] };
  selectMode(target: string): Promise<ModeSelectResult>;
  getActiveWebTool(knownTools?: BridgeWebToolOption[]): string | undefined;
  readVisibleWebToolOptions(): BridgeWebToolOption[];
  listWebTools(): Promise<{ activeWebTool?: string; availableWebTools: BridgeWebToolOption[] }>;
  selectWebTool(target: string, knownTools?: BridgeWebToolOption[]): Promise<WebToolSelectResult>;
  uploadFiles(files: File[], timeoutMs?: number): Promise<FileUploadResult>;
}
```

Gemini Web 改版时，只需集中检查以下选择器维护点：

- `dom-utils.ts` 中的 `SEND_BUTTON_SELECTORS`：发送按钮（供 `submit()` 与 `mcp-scanner.ts` 共享；找不到或不可用时 `submit()` 会兜底派发 `Enter` 键盘事件）
- `gemini-adapter.ts` 顶部的 `INPUT_SELECTORS`、`STOP_BUTTON_SELECTORS`、`NEW_CHAT_SELECTORS`：富文本输入框、停止生成按钮与新对话按钮
- `gemini-model-menu.ts` 顶部的 `MODEL_MENU_BUTTON_SELECTOR`、`MODEL_OPTION_SELECTOR_GROUPS` 与 `THINKING_*`：模型与思考等级双层菜单选择器
- `gemini-mode-switcher.ts` 中的 `MODE_BUTTON_SELECTOR` 与 `EXCLUDED_ANCESTOR_SELECTOR`：输入框旁的「对话 / 任务」模式切换器探测（基于语义角色、中英文别名与计算背景高亮综合识别）
- `gemini-tools-menu.ts` 顶部的 `TOOLS_MENU_BUTTON_SELECTOR` 与 `MENU_ITEM_SELECTOR`：`+` 菜单网页工具探测（自动过滤上传动作项，标记开关型项为 `toggle`，并实时读取输入框已激活工具胶囊）
- `gemini-file-upload.ts` 中的 `ATTACHMENT_PREVIEW_SELECTOR`、`UPLOAD_SPINNER_SELECTOR` 与三段式注入：优先向已挂载的 `<input type="file">` 注入，否则依次尝试合成 `DragEvent` 拖放与 `ClipboardEvent('paste')`，全程不触发系统文件选择弹窗，并等待上传进度条消失后再提交

### 2026 版 Gemini Web DOM 结构要点

当前 `gemini.google.com` 已从旧版 Angular `<model-response>` 迁移到 React/StyleX 结构，且混用 `data-test-id` 与 `data-testid`：

- 回复容器：`<section data-test-id="model-response" data-turn-status="settled">`
- 回复正文容器：`<div data-model-response-turn-id="r_...">`
- 用户提问容器：`<section data-test-id="user-query">`（内含 `[data-testid="user-prompt-content"]`）
- 模型切换按钮：`[data-test-id="bard-mode-menu-button"]`（`aria-label` 形如 `已选模型：Helium`）
- 模型选项：`[data-test-id^="bard-mode-option-"]`（`role="menuitemradio"`，`aria-checked="true"|"false"`）
- 思考等级级联子菜单：位于模型下拉菜单底部分割线下方（如 `思考等级 / 低 >`），展开后包含档位名与描述（如 `低 / 快速、高效`、`中 / 深度适中`、`高 / 超级详尽`）

模型与思考等级切换均采用零硬编码设计：`getCurrentModel()` 与 `readVisibleThinkingLevel()` 实时读取当前状态，`listModels()`、`selectModel()`、`selectThinkingLevel()` 在运行时探测下拉菜单及二级子菜单选项。思考等级匹配复用 `@gemini-mcp/shared` 的 `resolveThinkingLevelSelection()`：精确匹配失败时自动向下选择最接近的可用档位并附带 `thinkingWarning`（传 `max` 自动选择已启用的最高档且无降级提示）；目标模型无思考等级选项时保持默认继续提问。

`getResponses()` 与 `isStreaming()` 已优先匹配上述新属性（并保留旧版 `model-response` / `message-content` 兼容兜底）。

### 新增其他网页 AI 平台（如 Google AI Studio）

1. 在 `packages/extension/src/` 新增适配器文件实现 `SiteAdapter`。
2. 在 `packages/extension/manifest.json` 的 `content_scripts.matches` 与 `host_permissions` 中补充目标域名。
3. 在 `content.ts` 中根据 `window.location.hostname` 选择对应适配器实例。

## 3. 关键页面生命周期不变量

### 3.1 SPA 历史对话防重放

Gemini Web 是单页应用（SPA），切换左侧历史对话不会刷新页面。`mcp-scanner.ts` 通过以下机制避免把旧对话中的 `mcp-call` 自动重放：

- 初始加载时将现有 `model-response` 全部加入 `historicalResponses`。
- 捕获用户真实的点击发送按钮（复用 `SEND_BUTTON_SELECTOR`）和编辑器内回车事件记录 `lastUserSubmitAt`（跳过桥接任务期间与非 `isTrusted` 事件）。
- 检测到 `window.location.href` 变化且并非刚由用户/桥接发起发送时，开启 2s 历史水合窗口，将新出现的消息统一标记为历史消息。
- 所有 `document` 捕获监听器均绑定 `AbortController`，扩展重载上下文失效时在 `dispose()` 中统一回收。

### 3.2 桥接回复隔离（防示例 JSON 误执行）

反重力通过 `gemini_web_ask` 提问时，Gemini 回复里可能包含教学或示例性质的 `mcp-call` 代码块。因此 `bridge-worker.ts` 在 `waitForGeminiReply()` 识别到新回复时以及任务结束的 `finally` 块中（释放 `bridgeJobActive` 之前），都会调用 `mcp-scanner.ts` 的 `protectResponse(el)`，**无条件**将其加入 `historicalResponses`、`autoExecutedResponses` 与 `bridgeResponses`；`McpScanner` 对桥接回复跳过折叠与卡片挂载（并兜底还原已被折叠的块），确保示例 `mcp-call` 既不会误执行，也不会因 `display: none` 在 `extractResponseMarkdown()` 提取正文时丢失。

### 3.3 草稿防覆盖与 `newChat` 失败保护

- `newChat: false` 且 `adapter.getDraftText().length > 0` 时，桥接任务直接返回错误保护用户草稿。
- `newChat: true` 时必须校验 `startNewChat()` 结果；如果点击失败且当前页面仍有旧消息，中止提问并报错，避免误发进旧对话。
- 全自动工具批次执行完成后，若检测到用户在等待期间输入了草稿，跳过自动回填并弹出提示。

### 3.4 Thinking 模型过滤与 Markdown 序列化

提取逻辑拆分在 `packages/extension/src/response-markdown.ts` 中，遵循以下规则：

1. 优先选择未忽略的 `message-content .markdown` 或 `message-content`，再退回 `[data-model-response-turn-id]`、`.markdown` 与 `responseEl`。
2. 跳过 `<model-thoughts>`、思考/执行过程容器（含 `data-testid="ice-code-block"`、`thoughts-*`、`thinking-*`、`code-execution*`）、`data-hide-from-message-actions`、`hidden`、`inert`、`aria-hidden="true"`、不可见节点、`[data-gemini-mcp-card]`、`#gemini-mcp-root` 以及 `BUTTON`/`STYLE`/`SCRIPT`/`SVG`/`NOSCRIPT`。
3. 兼容旧版 `<code-block>` 与 2026 版 `[data-testid="code-block"]`（以及无 `testid` 的单 `<pre>` 包装容器）：从头栏（如 `[data-suppress-highlight-to-ask] span`）、`[role="region"][aria-label]` 与 `language-*` 类名提取并规范化围栏语言（保留 `mcp-call`/`mcp-result`，排除 `代码输出`/`复制代码` 等 UI 文案），代码内含 `` ``` `` 时自动提升围栏反引号数。
4. `extractCodeBlocks()` 复用同一容器识别逻辑返回外层包装元素，确保 `mcp-call` 自动折叠时连同头栏一并隐藏；`<table>` 转为标准 GFM Markdown 表格（转义单元格内 `|`）。

### 3.5 页面主题同步与内存清理

- `storage.ts` 中的 `syncHostTheme(host)` 根据页面 `dark-theme`/`light-theme` 类名、背景色 RGB 亮度及 `prefers-color-scheme` 兜底，设置 `:host([data-theme="dark"|"light"])`。
- `sidebar.ts` 与 `tool-card.ts` 均基于 `:host([data-theme="dark"])` 切换深色变量，避免系统主题与 Gemini 网页主题不一致。
- `ToolCard` 暴露 `dispose()` 停止主题 `MutationObserver`；`mcp-scanner.ts` 扫描时清理 `!card.host.isConnected` 的卡片与 `!el.isConnected` 的折叠记录。
