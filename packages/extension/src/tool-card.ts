import { formatToolResult, type ParsedToolCall, type ToolCallResult } from '@gemini-mcp/shared';
import { syncHostTheme, type AutomationMode } from './storage.js';

export type CardState = 'ready' | 'running' | 'done' | 'error' | 'skipped';

export interface ToolCardCallbacks {
  onExecute: (call: ParsedToolCall) => Promise<ToolCallResult>;
  onInsertResult: (formattedText: string, submitAfter: boolean) => void;
  getMaxOutputChars: () => number;
  getAutomationMode: () => AutomationMode;
  onToggleSource?: (visible: boolean) => void;
  isSourceVisible?: () => boolean;
}

const CARD_STYLES = `
:host {
  display: block;
  margin: 8px 0 10px;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  --glass-bg: rgba(255, 255, 255, 0.78);
  --glass-border: rgba(0, 0, 0, 0.08);
  --glass-shadow: 0 2px 12px rgba(0, 0, 0, 0.06), 0 0 0 0.5px rgba(0, 0, 0, 0.04);
  --text-primary: #1d1d1f;
  --text-secondary: #6e6e73;
  --surface-subtle: rgba(0, 0, 0, 0.045);
  --surface-hover: rgba(0, 0, 0, 0.085);
  --accent: #007aff;
  --accent-hover: #0066d6;
  --green: #34c759;
  --orange: #ff9500;
  --red: #ff3b30;
  --code-bg: rgba(0, 0, 0, 0.04);
  --ease-spring: cubic-bezier(0.32, 0.72, 0, 1);
  --ease-exit: cubic-bezier(0.4, 0, 1, 1);
  opacity: 0;
  transform: translateY(6px);
  transition:
    opacity 280ms var(--ease-spring),
    transform 360ms var(--ease-spring);
}
:host(.ready) {
  opacity: 1;
  transform: none;
}
:host([data-theme="dark"]) {
  --glass-bg: rgba(34, 34, 38, 0.76);
  --glass-border: rgba(255, 255, 255, 0.12);
  --glass-shadow: 0 4px 18px rgba(0, 0, 0, 0.32), inset 0 0.5px 0 rgba(255, 255, 255, 0.12);
  --text-primary: #f5f5f7;
  --text-secondary: #a1a1a6;
  --surface-subtle: rgba(255, 255, 255, 0.08);
  --surface-hover: rgba(255, 255, 255, 0.14);
  --accent: #0a84ff;
  --accent-hover: #409cff;
  --green: #30d158;
  --orange: #ff9f0a;
  --red: #ff453a;
  --code-bg: rgba(0, 0, 0, 0.36);
}
* {
  box-sizing: border-box;
}
.pill-card {
  background: var(--glass-bg);
  color: var(--text-primary);
  border: 0.5px solid var(--glass-border);
  border-radius: 14px;
  padding: 8px 12px;
  font-size: 12.5px;
  box-shadow: var(--glass-shadow);
  backdrop-filter: blur(20px) saturate(180%);
  -webkit-backdrop-filter: blur(20px) saturate(180%);
  transition: border-color 280ms ease, box-shadow 280ms ease;
}
.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.meta {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
}
.indicator {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--text-secondary);
  flex-shrink: 0;
  transition: background 280ms ease, width 220ms var(--ease-spring), height 220ms var(--ease-spring);
}
.indicator.ready {
  background: var(--accent);
}
.indicator.running {
  background: transparent;
  width: 12px;
  height: 12px;
  border: 1.5px solid var(--surface-hover);
  border-top-color: var(--accent);
  animation: spin 0.95s linear infinite;
}
.indicator.done {
  background: var(--green);
}
.indicator.error {
  background: var(--red);
}
.indicator.skipped {
  background: var(--orange);
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
.tool-label {
  font-weight: 590;
  letter-spacing: -0.01em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.server-dim {
  color: var(--text-secondary);
  font-weight: 500;
}
.duration {
  color: var(--text-secondary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  transition: opacity 180ms ease;
}
.actions {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
}
button {
  appearance: none;
  border: none;
  background: var(--surface-subtle);
  color: var(--text-primary);
  border-radius: 999px;
  padding: 4px 10px;
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background 220ms ease, transform 120ms var(--ease-spring);
  font-family: inherit;
}
button:hover:not(:disabled) {
  background: var(--surface-hover);
}
button:active:not(:disabled) {
  transform: scale(0.96);
}
button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
button.primary {
  background: var(--accent);
  color: #fff;
}
button.primary:hover:not(:disabled) {
  background: var(--accent-hover);
}
button.ghost {
  background: transparent;
  color: var(--text-secondary);
  padding: 4px 7px;
}
button.ghost:hover:not(:disabled) {
  background: var(--surface-subtle);
  color: var(--text-primary);
}
.panel {
  display: grid;
  grid-template-rows: 0fr;
  transition: grid-template-rows 360ms var(--ease-spring);
}
.panel.open {
  grid-template-rows: 1fr;
}
.panel-inner {
  overflow: hidden;
  opacity: 0;
  transform: translateY(-3px);
  transition: opacity 160ms ease, transform 180ms var(--ease-exit);
}
.panel.open .panel-inner {
  opacity: 1;
  transform: none;
  transition: opacity 260ms ease 50ms, transform 280ms var(--ease-spring) 40ms;
}
.panel-body {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 0.5px solid var(--glass-border);
}
.panel-label {
  font-size: 10.5px;
  font-weight: 600;
  color: var(--text-secondary);
  margin: 4px 0 3px;
  text-transform: uppercase;
  letter-spacing: 0.03em;
}
pre {
  margin: 0;
  padding: 8px 10px;
  border-radius: 10px;
  background: var(--code-bg);
  color: var(--text-primary);
  font-family: "SF Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  line-height: 1.48;
  max-height: 220px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
}
@media (prefers-reduced-motion: reduce) {
  :host,
  .pill-card,
  .indicator,
  .duration,
  button,
  .panel,
  .panel-inner {
    transition-duration: 120ms !important;
    transition-delay: 0ms !important;
    animation: none !important;
  }
  :host {
    transform: none;
  }
  button:active:not(:disabled) {
    transform: none;
  }
}
`;

export class ToolCard {
  readonly host: HTMLElement;
  readonly call: ParsedToolCall;

  private callbacks: ToolCardCallbacks;
  private indicatorEl: HTMLSpanElement;
  private durationEl: HTMLSpanElement;
  private actionsEl: HTMLDivElement;
  private detailPanel: HTMLDivElement;
  private resultSection: HTMLDivElement;
  private resultPre: HTMLPreElement;

  private state: CardState = 'ready';
  private lastResult: ToolCallResult | null = null;
  private runningPromise: Promise<ToolCallResult> | null = null;
  private detailsExpanded = false;
  private stopThemeSync: () => void;

  constructor(call: ParsedToolCall, callbacks: ToolCardCallbacks, animateEnter = true) {
    this.call = call;
    this.callbacks = callbacks;

    this.host = document.createElement('div');
    this.host.setAttribute('data-gemini-mcp-card', call.id);
    this.stopThemeSync = syncHostTheme(this.host);
    const shadow = this.host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = CARD_STYLES;
    shadow.appendChild(style);

    const card = document.createElement('div');
    card.className = 'pill-card';

    const row = document.createElement('div');
    row.className = 'row';

    const meta = document.createElement('div');
    meta.className = 'meta';

    this.indicatorEl = document.createElement('span');
    this.indicatorEl.className = 'indicator ready';

    const toolLabel = document.createElement('span');
    toolLabel.className = 'tool-label';
    if (call.serverName) {
      const serverSpan = document.createElement('span');
      serverSpan.className = 'server-dim';
      serverSpan.textContent = `${call.serverName} `;
      toolLabel.append(serverSpan, document.createTextNode(call.toolName));
    } else {
      toolLabel.textContent = call.toolName;
    }

    this.durationEl = document.createElement('span');
    this.durationEl.className = 'duration';
    this.durationEl.textContent = '待执行';

    meta.append(this.indicatorEl, toolLabel, this.durationEl);

    this.actionsEl = document.createElement('div');
    this.actionsEl.className = 'actions';

    row.append(meta, this.actionsEl);

    this.detailPanel = document.createElement('div');
    this.detailPanel.className = 'panel';

    const panelInner = document.createElement('div');
    panelInner.className = 'panel-inner';
    const panelBody = document.createElement('div');
    panelBody.className = 'panel-body';

    const argsLabel = document.createElement('div');
    argsLabel.className = 'panel-label';
    argsLabel.textContent = '参数';
    const argsPre = document.createElement('pre');
    argsPre.textContent = JSON.stringify(call.arguments, null, 2);

    this.resultSection = document.createElement('div');
    this.resultSection.hidden = true;
    const resultLabel = document.createElement('div');
    resultLabel.className = 'panel-label';
    resultLabel.style.marginTop = '8px';
    resultLabel.textContent = '结果';
    this.resultPre = document.createElement('pre');
    this.resultSection.append(resultLabel, this.resultPre);

    panelBody.append(argsLabel, argsPre, this.resultSection);
    panelInner.appendChild(panelBody);
    this.detailPanel.appendChild(panelInner);
    card.append(row, this.detailPanel);
    shadow.appendChild(card);

    this.renderActions();

    if (!animateEnter || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      this.host.classList.add('ready');
    } else {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => this.host.classList.add('ready'));
      });
    }
  }

  getState(): CardState {
    return this.state;
  }

  getLastResult(): ToolCallResult | null {
    return this.lastResult;
  }

  dispose(): void {
    this.stopThemeSync();
  }

  refreshMode(): void {
    if (this.state === 'ready') {
      this.renderActions();
    }
  }

  private setDetailsExpanded(open: boolean): void {
    this.detailsExpanded = open;
    this.detailPanel.classList.toggle('open', open);
    this.renderActions();
  }

  private renderActions(): void {
    this.actionsEl.textContent = '';
    const mode = this.callbacks.getAutomationMode();

    const makeBtn = (label: string, cls: string, onClick: () => void): HTMLButtonElement => {
      const btn = document.createElement('button');
      if (cls) btn.className = cls;
      btn.textContent = label;
      btn.addEventListener('click', onClick);
      return btn;
    };

    if (this.state === 'ready') {
      if (mode === 'confirm') {
        this.actionsEl.append(
          makeBtn('允许', 'primary', () => {
            void this.execute().then((res) => {
              const formatted = formatToolResult(res, this.callbacks.getMaxOutputChars());
              this.callbacks.onInsertResult(formatted, true);
            });
          }),
          makeBtn('跳过', 'ghost', () => {
            this.setVisualState('skipped', '已跳过');
          }),
        );
      } else {
        this.actionsEl.append(
          makeBtn('运行', '', () => {
            void this.execute();
          }),
          makeBtn('运行并发送', 'primary', () => {
            void this.execute().then((res) => {
              const formatted = formatToolResult(res, this.callbacks.getMaxOutputChars());
              this.callbacks.onInsertResult(formatted, true);
            });
          }),
        );
      }
    } else if (this.state === 'done' || this.state === 'error') {
      this.actionsEl.append(
        makeBtn(this.detailsExpanded ? '收起' : '详情', '', () => {
          this.setDetailsExpanded(!this.detailsExpanded);
        }),
        makeBtn('回填', '', () => {
          if (!this.lastResult) return;
          const formatted = formatToolResult(
            this.lastResult,
            this.callbacks.getMaxOutputChars(),
          );
          this.callbacks.onInsertResult(formatted, false);
        }),
        makeBtn('复制', 'ghost', () => {
          const text = this.lastResult
            ? formatToolResult(this.lastResult, this.callbacks.getMaxOutputChars())
            : this.call.rawBlock;
          void navigator.clipboard.writeText(text);
        }),
      );
    }

    if (this.state !== 'done' && this.state !== 'error') {
      this.actionsEl.append(
        makeBtn(this.detailsExpanded ? '收起' : '参数', 'ghost', () => {
          this.setDetailsExpanded(!this.detailsExpanded);
        }),
      );
    }

    if (this.callbacks.onToggleSource) {
      const visible = this.callbacks.isSourceVisible?.() ?? false;
      this.actionsEl.append(
        makeBtn(visible ? '隐藏源码' : '源码', 'ghost', () => {
          const next = !(this.callbacks.isSourceVisible?.() ?? false);
          this.callbacks.onToggleSource?.(next);
          this.renderActions();
        }),
      );
    }
  }

  private setVisualState(state: CardState, label: string): void {
    this.state = state;
    this.indicatorEl.className = `indicator ${state}`;
    this.durationEl.textContent = label;
    this.renderActions();
  }

  execute(): Promise<ToolCallResult> {
    if (this.runningPromise) return this.runningPromise;

    this.setVisualState('running', '执行中…');
    this.runningPromise = this.callbacks
      .onExecute(this.call)
      .then((res) => {
        this.lastResult = res;
        const ok = res.ok && !res.isError;
        this.resultPre.textContent = ok
          ? res.content || '无输出'
          : res.error || res.content || '未知错误';
        this.resultSection.hidden = false;
        this.setVisualState(
          ok ? 'done' : 'error',
          ok ? `✓ ${res.durationMs}ms` : `失败 ${res.durationMs}ms`,
        );
        if (!ok) {
          this.setDetailsExpanded(true);
        }
        return res;
      })
      .finally(() => {
        this.runningPromise = null;
      });

    return this.runningPromise;
  }
}
