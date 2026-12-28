import type { BridgeStatus, ServerStatus, StatusResponse } from '@gemini-mcp/shared';
import { syncHostTheme, type AutomationMode, type ExtensionSettings } from './storage.js';

export interface SidebarCallbacks {
  onRefresh: () => Promise<void>;
  onReloadProxy: () => Promise<void>;
  onReconnectServer: (serverName: string) => Promise<void>;
  onInjectPrompt: () => void;
  onCopyPrompt: () => void;
  onUpdateSettings: (partial: Partial<ExtensionSettings>) => Promise<void>;
}

const MODE_ORDER: AutomationMode[] = ['auto', 'confirm', 'manual'];

const UI_STYLES = `
:host {
  all: initial;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  font-size: 12.5px;
  --glass-bg: rgba(248, 248, 250, 0.82);
  --card-bg: rgba(255, 255, 255, 0.78);
  --glass-border: rgba(0, 0, 0, 0.08);
  --separator: rgba(0, 0, 0, 0.06);
  --shadow: 0 18px 48px rgba(0, 0, 0, 0.16), 0 2px 10px rgba(0, 0, 0, 0.06);
  --pill-shadow: 0 8px 26px rgba(0, 0, 0, 0.12), 0 0 0 0.5px rgba(0, 0, 0, 0.06);
  --text-primary: #1d1d1f;
  --text-secondary: #6e6e73;
  --text-tertiary: #8e8e93;
  --accent: #007aff;
  --accent-hover: #0066d6;
  --green: #34c759;
  --orange: #ff9500;
  --red: #ff3b30;
  --track: rgba(120, 120, 128, 0.18);
  --seg-active: #ffffff;
  --input-bg: rgba(120, 120, 128, 0.12);
  --ease-spring: cubic-bezier(0.32, 0.72, 0, 1);
  --ease-exit: cubic-bezier(0.4, 0, 1, 1);
  --dur-press: 120ms;
  --dur-ui: 280ms;
  --dur-panel: 400ms;
  --dur-exit: 220ms;
}
:host([data-theme="dark"]) {
  --glass-bg: rgba(28, 28, 30, 0.82);
  --card-bg: rgba(44, 44, 46, 0.72);
  --glass-border: rgba(255, 255, 255, 0.14);
  --separator: rgba(255, 255, 255, 0.08);
  --shadow: 0 22px 54px rgba(0, 0, 0, 0.5), inset 0 0.5px 0 rgba(255, 255, 255, 0.14);
  --pill-shadow: 0 10px 30px rgba(0, 0, 0, 0.45), inset 0 0.5px 0 rgba(255, 255, 255, 0.16);
  --text-primary: #f5f5f7;
  --text-secondary: #aeaeb2;
  --text-tertiary: #8e8e93;
  --accent: #0a84ff;
  --accent-hover: #409cff;
  --green: #30d158;
  --orange: #ff9f0a;
  --red: #ff453a;
  --track: rgba(120, 120, 128, 0.34);
  --seg-active: #636366;
  --input-bg: rgba(120, 120, 128, 0.24);
}
* {
  box-sizing: border-box;
}
[hidden] {
  display: none !important;
}

/* Dynamic Pill */
.pill {
  position: fixed;
  right: 22px;
  bottom: 20px;
  z-index: 2147483646;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 38px;
  padding: 0 14px;
  border-radius: 999px;
  border: 0.5px solid var(--glass-border);
  background: var(--glass-bg);
  color: var(--text-primary);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 580;
  letter-spacing: -0.01em;
  cursor: pointer;
  box-shadow: var(--pill-shadow);
  backdrop-filter: blur(26px) saturate(185%);
  -webkit-backdrop-filter: blur(26px) saturate(185%);
  transition:
    width var(--dur-panel) var(--ease-spring),
    transform var(--dur-press) var(--ease-spring),
    box-shadow var(--dur-ui) ease,
    background var(--dur-ui) ease;
}
.pill:hover {
  filter: brightness(1.04);
}
.pill:active {
  transform: scale(0.96);
}
.pill.busy {
  box-shadow:
    0 0 0 1px rgba(10, 132, 255, 0.28),
    var(--pill-shadow);
}
.pill-text {
  display: inline-block;
  transition: opacity 120ms ease;
}
.pill.label-swap .pill-text {
  opacity: 0;
}
.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--red);
  flex-shrink: 0;
  transition: background var(--dur-ui) ease, transform var(--dur-ui) var(--ease-spring), opacity var(--dur-ui) ease;
}
.dot.ok {
  background: var(--green);
}
.dot.busy {
  background: var(--accent);
  animation: breathe 1.7s ease-in-out infinite;
}
.dot.warn {
  background: var(--orange);
}
@keyframes breathe {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.42; transform: scale(0.82); }
}

/* Control Center Popover */
.popover {
  position: fixed;
  right: 22px;
  bottom: 66px;
  width: 326px;
  max-width: calc(100vw - 32px);
  max-height: min(640px, calc(100vh - 92px));
  z-index: 2147483647;
  display: flex;
  flex-direction: column;
  border-radius: 22px;
  border: 0.5px solid var(--glass-border);
  background: var(--glass-bg);
  color: var(--text-primary);
  box-shadow: var(--shadow);
  backdrop-filter: blur(32px) saturate(190%);
  -webkit-backdrop-filter: blur(32px) saturate(190%);
  overflow: hidden;
  transform-origin: bottom right;
  opacity: 1;
  transform: translateY(0) scale(1);
  transition:
    opacity var(--dur-ui) var(--ease-spring),
    transform var(--dur-panel) var(--ease-spring);
}
.popover.hidden {
  opacity: 0;
  transform: translateY(8px) scale(0.86);
  pointer-events: none;
  transition:
    opacity var(--dur-exit) var(--ease-exit),
    transform var(--dur-exit) var(--ease-exit);
}

.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 16px 10px;
}
.brand {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14.5px;
  font-weight: 680;
  letter-spacing: -0.02em;
}
.status-chip {
  font-size: 10.5px;
  font-weight: 560;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--input-bg);
  color: var(--text-secondary);
  transition: background var(--dur-ui) ease, color var(--dur-ui) ease;
}
.status-chip.online {
  background: rgba(52, 199, 89, 0.16);
  color: var(--green);
}
.header-btns {
  display: flex;
  gap: 5px;
}
.circle-btn {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  border: none;
  background: var(--input-bg);
  color: var(--text-primary);
  font-size: 13px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background var(--dur-ui) ease, transform var(--dur-press) var(--ease-spring);
}
.circle-btn:hover {
  background: var(--track);
}
.circle-btn:active {
  transform: scale(0.9);
}

.scroll-body {
  flex: 1;
  overflow-y: auto;
  padding: 0 12px 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.scroll-body::-webkit-scrollbar {
  width: 5px;
}
.scroll-body::-webkit-scrollbar-thumb {
  background: var(--track);
  border-radius: 99px;
}

.card {
  background: var(--card-bg);
  border: 0.5px solid var(--separator);
  border-radius: 16px;
  padding: 11px 12px;
}
.card-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11px;
  font-weight: 600;
  color: var(--text-secondary);
  margin-bottom: 8px;
  letter-spacing: 0.01em;
}

.bridge-main {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
  margin-bottom: 2px;
  transition: opacity var(--dur-ui) ease;
}
.bridge-sub {
  font-size: 11px;
  color: var(--text-secondary);
  line-height: 1.35;
}

/* Segmented Control */
.segmented {
  position: relative;
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  background: var(--track);
  border-radius: 10px;
  padding: 2px;
  gap: 2px;
  margin-bottom: 10px;
}
.seg-thumb {
  position: absolute;
  top: 2px;
  bottom: 2px;
  left: 2px;
  width: calc((100% - 8px) / 3);
  border-radius: 8px;
  background: var(--seg-active);
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.12);
  transform: translateX(0);
  transition: transform var(--dur-ui) var(--ease-spring);
  pointer-events: none;
}
.seg-btn {
  position: relative;
  z-index: 1;
  border: none;
  background: transparent;
  color: var(--text-secondary);
  font-family: inherit;
  font-size: 12px;
  font-weight: 560;
  padding: 6px 4px;
  border-radius: 8px;
  cursor: pointer;
  transition: color var(--dur-ui) ease, transform var(--dur-press) var(--ease-spring);
}
.seg-btn:active {
  transform: scale(0.97);
}
.seg-btn.active {
  color: var(--text-primary);
}

/* iOS Switch */
.switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 4px 0;
  font-size: 12.5px;
}
.switch {
  position: relative;
  width: 38px;
  height: 22px;
  flex-shrink: 0;
}
.switch input {
  opacity: 0;
  width: 0;
  height: 0;
}
.slider {
  position: absolute;
  inset: 0;
  border-radius: 999px;
  background: var(--track);
  cursor: pointer;
  transition: background var(--dur-ui) ease;
}
.slider::before {
  content: "";
  position: absolute;
  width: 18px;
  height: 18px;
  left: 2px;
  top: 2px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.22);
  transition:
    transform var(--dur-ui) var(--ease-spring),
    width var(--dur-press) var(--ease-spring);
}
.switch:active .slider::before {
  width: 21px;
}
.switch input:checked + .slider {
  background: var(--green);
}
.switch input:checked + .slider::before {
  transform: translateX(16px);
}
.switch:active input:checked + .slider::before {
  transform: translateX(13px);
}

.btn-row {
  display: flex;
  gap: 7px;
  margin-top: 8px;
}
button.btn {
  flex: 1;
  border: none;
  border-radius: 11px;
  padding: 7px 11px;
  background: var(--input-bg);
  color: var(--text-primary);
  font-family: inherit;
  font-size: 12px;
  font-weight: 560;
  cursor: pointer;
  transition: background var(--dur-ui) ease, transform var(--dur-press) var(--ease-spring);
}
button.btn:hover {
  background: var(--track);
}
button.btn:active {
  transform: scale(0.97);
}
button.btn.primary {
  background: var(--accent);
  color: #fff;
}
button.btn.primary:hover {
  background: var(--accent-hover);
}
button.btn.small {
  flex: 0 0 auto;
  padding: 5px 10px;
  font-size: 11px;
  border-radius: 999px;
}

.server-item {
  padding: 7px 0;
  border-top: 0.5px solid var(--separator);
}
.server-item:first-child {
  border-top: none;
  padding-top: 0;
}
.server-item:last-child {
  padding-bottom: 0;
}
.server-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.server-left {
  display: flex;
  align-items: center;
  gap: 7px;
  font-weight: 590;
  min-width: 0;
}
.server-name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.meta-pill {
  font-size: 10px;
  color: var(--text-tertiary);
  background: var(--input-bg);
  padding: 1px 6px;
  border-radius: 999px;
}
.model-badge {
  opacity: 0;
  transform: scale(0.92);
  transition: opacity var(--dur-ui) ease, transform var(--dur-ui) var(--ease-spring);
}
.model-badge.visible {
  opacity: 1;
  transform: none;
}
.tool-list {
  margin-top: 6px;
  padding-left: 14px;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.tool-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11.5px;
  color: var(--text-primary);
}
.tool-name {
  font-family: "SF Mono", ui-monospace, Menlo, Consolas, monospace;
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.err-banner {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  background: rgba(255, 59, 48, 0.12);
  color: var(--red);
  border-radius: 12px;
  font-size: 11px;
  line-height: 1.4;
  word-break: break-word;
  transition:
    grid-template-rows var(--dur-panel) var(--ease-spring),
    opacity var(--dur-ui) ease;
}
.err-banner.visible {
  grid-template-rows: 1fr;
  opacity: 1;
}
.err-banner-inner {
  overflow: hidden;
  padding: 0 10px;
}
.err-banner.visible .err-banner-inner {
  padding: 8px 10px;
}

.disclosure {
  display: flex;
  flex-direction: column;
}
.disclosure-trigger {
  appearance: none;
  width: 100%;
  border: none;
  background: transparent;
  color: var(--text-secondary);
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 600;
  padding: 4px 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  cursor: pointer;
  border-radius: 8px;
  outline: none;
  transition: color var(--dur-ui) ease, background var(--dur-ui) ease;
}
.disclosure-trigger:hover {
  color: var(--text-primary);
}
.disclosure-trigger:active {
  background: var(--input-bg);
}
.disclosure.compact .disclosure-trigger {
  font-size: 11px;
  font-weight: 560;
  margin-top: 5px;
}
.chevron {
  width: 7px;
  height: 7px;
  border-right: 1.5px solid currentColor;
  border-bottom: 1.5px solid currentColor;
  transform: rotate(-45deg);
  transition: transform var(--dur-ui) var(--ease-spring);
  flex-shrink: 0;
  margin-right: 3px;
}
.disclosure.open .chevron {
  transform: rotate(45deg);
}
.disclosure-panel {
  display: grid;
  grid-template-rows: 0fr;
  transition: grid-template-rows var(--dur-panel) var(--ease-spring);
}
.disclosure.open .disclosure-panel {
  grid-template-rows: 1fr;
}
.disclosure-inner {
  overflow: hidden;
  opacity: 0;
  transform: translateY(-4px);
  transition:
    opacity 160ms ease,
    transform 180ms var(--ease-exit);
}
.disclosure.open .disclosure-inner {
  opacity: 1;
  transform: none;
  transition:
    opacity var(--dur-ui) ease 60ms,
    transform var(--dur-ui) var(--ease-spring) 40ms;
}

label.field-label {
  display: block;
  font-size: 10.5px;
  color: var(--text-secondary);
  margin: 8px 0 3px;
}
input.text-input {
  width: 100%;
  border: 0.5px solid var(--separator);
  border-radius: 9px;
  padding: 7px 9px;
  background: var(--input-bg);
  color: var(--text-primary);
  font-family: inherit;
  font-size: 11.5px;
  outline: none;
  transition: border-color var(--dur-ui) ease, box-shadow var(--dur-ui) ease;
}
input.text-input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px rgba(0, 122, 255, 0.18);
}

.toast {
  max-height: 0;
  opacity: 0;
  overflow: hidden;
  padding: 0 14px;
  font-size: 11px;
  color: var(--text-secondary);
  text-align: center;
  border-top: 0.5px solid transparent;
  transform: translateY(6px);
  transition:
    max-height var(--dur-panel) var(--ease-spring),
    opacity var(--dur-ui) ease,
    transform var(--dur-ui) var(--ease-spring),
    padding var(--dur-panel) var(--ease-spring),
    border-color var(--dur-ui) ease;
}
.toast.visible {
  max-height: 56px;
  opacity: 1;
  padding: 8px 14px 11px;
  border-top-color: var(--separator);
  transform: none;
}

@media (prefers-reduced-motion: reduce) {
  .pill,
  .pill-text,
  .dot,
  .popover,
  .status-chip,
  .circle-btn,
  .seg-thumb,
  .seg-btn,
  .slider,
  .slider::before,
  button.btn,
  .model-badge,
  .err-banner,
  .disclosure-trigger,
  .chevron,
  .disclosure-panel,
  .disclosure-inner,
  .toast,
  input.text-input {
    transition-duration: 120ms !important;
    transition-delay: 0ms !important;
    animation: none !important;
  }
  .pill:active,
  .circle-btn:active,
  .seg-btn:active,
  button.btn:active,
  .disclosure-trigger:active {
    background: var(--track);
  }
  .dot.busy {
    opacity: 0.7;
  }
}
`;

function prefersReducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

export class Sidebar {
  private host: HTMLElement;
  private pill: HTMLButtonElement;
  private pillDot: HTMLSpanElement;
  private pillText: HTMLSpanElement;
  private popover: HTMLDivElement;
  private scrollBody: HTMLDivElement;
  private statusChip: HTMLSpanElement;
  private errorBanner: HTMLDivElement;
  private errorBannerInner: HTMLDivElement;
  private bridgeMain: HTMLDivElement;
  private bridgeSub: HTMLDivElement;
  private modelBadge: HTMLSpanElement;
  private segmented: HTMLDivElement;
  private segThumb: HTMLDivElement;
  private segButtons: Map<AutomationMode, HTMLButtonElement> = new Map();
  private collapseInput: HTMLInputElement;
  private toolsBadge: HTMLSpanElement;
  private serversContainer: HTMLDivElement;
  private proxyUrlInput: HTMLInputElement;
  private authTokenInput: HTMLInputElement;
  private maxCharsInput: HTMLInputElement;
  private toastEl: HTMLDivElement;

  private callbacks: SidebarCallbacks;
  private currentSettings: ExtensionSettings;
  private currentStatus: StatusResponse | null = null;
  private currentError: string | null = null;
  private localBridgeActivity: string | null = null;
  private isOpen = false;
  private toastTimer: number | null = null;
  private pillLabelTimer: number | null = null;
  private disclosureScrollFrame: number | null = null;
  private expandedServers = new Set<string>();

  constructor(initialSettings: ExtensionSettings, callbacks: SidebarCallbacks) {
    this.currentSettings = initialSettings;
    this.callbacks = callbacks;
    this.isOpen = initialSettings.panelOpen;

    this.host = document.createElement('div');
    this.host.id = 'gemini-mcp-root';
    const shadow = this.host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = UI_STYLES;
    shadow.appendChild(style);

    // Floating Dynamic Pill.
    this.pill = document.createElement('button');
    this.pill.className = 'pill';
    this.pill.setAttribute('aria-expanded', this.isOpen ? 'true' : 'false');
    this.pillDot = document.createElement('span');
    this.pillDot.className = 'dot';
    this.pillText = document.createElement('span');
    this.pillText.className = 'pill-text';
    this.pillText.textContent = 'GemBridge';
    this.pill.append(this.pillDot, this.pillText);
    this.pill.addEventListener('click', () => this.setOpen(!this.isOpen));

    // Control Center Popover.
    this.popover = document.createElement('div');
    this.popover.className = this.isOpen ? 'popover' : 'popover hidden';

    // Header.
    const header = document.createElement('div');
    header.className = 'header';
    const brand = document.createElement('div');
    brand.className = 'brand';
    const title = document.createElement('span');
    title.textContent = 'GemBridge';
    this.statusChip = document.createElement('span');
    this.statusChip.className = 'status-chip';
    this.statusChip.textContent = '未连接';
    brand.append(title, this.statusChip);

    const headerBtns = document.createElement('div');
    headerBtns.className = 'header-btns';

    const refreshBtn = this.makeCircleBtn('↻', '刷新状态', () => {
      void this.callbacks.onRefresh();
    });
    const closeBtn = this.makeCircleBtn('✕', '收起面板', () => this.setOpen(false));
    headerBtns.append(refreshBtn, closeBtn);
    header.append(brand, headerBtns);

    // Scrollable cards.
    this.scrollBody = document.createElement('div');
    this.scrollBody.className = 'scroll-body';

    this.errorBanner = document.createElement('div');
    this.errorBanner.className = 'err-banner';
    this.errorBannerInner = document.createElement('div');
    this.errorBannerInner.className = 'err-banner-inner';
    this.errorBanner.appendChild(this.errorBannerInner);
    this.scrollBody.appendChild(this.errorBanner);

    // Card 1: Antigravity Bridge status.
    const bridgeCard = document.createElement('div');
    bridgeCard.className = 'card';
    const bridgeTitle = document.createElement('div');
    bridgeTitle.className = 'card-title';
    const bridgeLabel = document.createElement('span');
    bridgeLabel.textContent = '反重力联动';
    this.modelBadge = document.createElement('span');
    this.modelBadge.className = 'meta-pill model-badge';
    bridgeTitle.append(bridgeLabel, this.modelBadge);
    this.bridgeMain = document.createElement('div');
    this.bridgeMain.className = 'bridge-main';
    this.bridgeMain.textContent = '等待连接…';
    this.bridgeSub = document.createElement('div');
    this.bridgeSub.className = 'bridge-sub';
    this.bridgeSub.textContent = '连接后可自动响应反重力提问';
    bridgeCard.append(bridgeTitle, this.bridgeMain, this.bridgeSub);
    this.scrollBody.appendChild(bridgeCard);

    // Card 2: Automation mode + collapse + prompt quick actions.
    const autoCard = document.createElement('div');
    autoCard.className = 'card';
    const autoTitle = document.createElement('div');
    autoTitle.className = 'card-title';
    autoTitle.textContent = '自动化';

    this.segmented = document.createElement('div');
    this.segmented.className = 'segmented';
    this.segThumb = document.createElement('div');
    this.segThumb.className = 'seg-thumb';
    this.segmented.appendChild(this.segThumb);
    const modes: Array<{ id: AutomationMode; label: string }> = [
      { id: 'auto', label: '全自动' },
      { id: 'confirm', label: '轻确认' },
      { id: 'manual', label: '手动' },
    ];
    for (const m of modes) {
      const btn = document.createElement('button');
      btn.className = 'seg-btn';
      btn.textContent = m.label;
      btn.addEventListener('click', () => {
        void this.callbacks.onUpdateSettings({ automationMode: m.id });
      });
      this.segButtons.set(m.id, btn);
      this.segmented.appendChild(btn);
    }

    const collapseRow = this.makeSwitchRow(
      '自动折叠工具代码块',
      initialSettings.collapseCodeBlocks,
      (checked) => {
        void this.callbacks.onUpdateSettings({ collapseCodeBlocks: checked });
      },
    );
    this.collapseInput = collapseRow.input;

    const actionRow = document.createElement('div');
    actionRow.className = 'btn-row';
    const injectBtn = document.createElement('button');
    injectBtn.className = 'btn primary';
    injectBtn.textContent = '注入工具提示词';
    injectBtn.addEventListener('click', () => this.callbacks.onInjectPrompt());
    const copyBtn = document.createElement('button');
    copyBtn.className = 'btn';
    copyBtn.style.flex = '0 0 64px';
    copyBtn.textContent = '复制';
    copyBtn.addEventListener('click', () => this.callbacks.onCopyPrompt());
    actionRow.append(injectBtn, copyBtn);

    autoCard.append(autoTitle, this.segmented, collapseRow.el, actionRow);
    this.scrollBody.appendChild(autoCard);

    // Card 3: Synced MCP servers & tools.
    const serversCard = document.createElement('div');
    serversCard.className = 'card';
    const serversTitle = document.createElement('div');
    serversTitle.className = 'card-title';
    const sLabel = document.createElement('span');
    sLabel.textContent = 'MCP 工具';
    this.toolsBadge = document.createElement('span');
    this.toolsBadge.className = 'meta-pill';
    this.toolsBadge.textContent = '0';
    serversTitle.append(sLabel, this.toolsBadge);
    this.serversContainer = document.createElement('div');
    serversCard.append(serversTitle, this.serversContainer);
    this.scrollBody.appendChild(serversCard);

    // Card 4: Collapsed Advanced Settings.
    const advCard = document.createElement('div');
    advCard.className = 'card';

    const urlLabel = document.createElement('label');
    urlLabel.className = 'field-label';
    urlLabel.textContent = '服务地址';
    this.proxyUrlInput = document.createElement('input');
    this.proxyUrlInput.className = 'text-input';
    this.proxyUrlInput.type = 'text';
    this.proxyUrlInput.value = initialSettings.proxyUrl;
    this.proxyUrlInput.placeholder = 'http://127.0.0.1:3006';

    const tokenLabel = document.createElement('label');
    tokenLabel.className = 'field-label';
    tokenLabel.textContent = '访问令牌';
    this.authTokenInput = document.createElement('input');
    this.authTokenInput.className = 'text-input';
    this.authTokenInput.type = 'password';
    this.authTokenInput.value = initialSettings.authToken;
    this.authTokenInput.placeholder = '留空则不校验';

    const maxLabel = document.createElement('label');
    maxLabel.className = 'field-label';
    maxLabel.textContent = '最大回填字符数';
    this.maxCharsInput = document.createElement('input');
    this.maxCharsInput.className = 'text-input';
    this.maxCharsInput.type = 'number';
    this.maxCharsInput.min = '1000';
    this.maxCharsInput.step = '1000';
    this.maxCharsInput.value = String(initialSettings.maxOutputChars);

    const saveRow = document.createElement('div');
    saveRow.className = 'btn-row';
    const saveBtn = document.createElement('button');
    saveBtn.className = 'btn primary';
    saveBtn.textContent = '保存并重连';
    saveBtn.addEventListener('click', () => {
      const maxVal = Number(this.maxCharsInput.value);
      void this.callbacks
        .onUpdateSettings({
          proxyUrl: this.proxyUrlInput.value,
          authToken: this.authTokenInput.value,
          maxOutputChars: Number.isFinite(maxVal) && maxVal >= 1000 ? Math.floor(maxVal) : 16000,
        })
        .then(() => this.callbacks.onRefresh());
    });
    const reloadBtn = document.createElement('button');
    reloadBtn.className = 'btn';
    reloadBtn.textContent = '重载配置';
    reloadBtn.addEventListener('click', () => {
      void this.callbacks.onReloadProxy();
    });
    saveRow.append(saveBtn, reloadBtn);

    const advBody = document.createElement('div');
    advBody.append(
      urlLabel,
      this.proxyUrlInput,
      tokenLabel,
      this.authTokenInput,
      maxLabel,
      this.maxCharsInput,
      saveRow,
    );
    advCard.appendChild(this.makeDisclosure('高级设置', advBody));
    this.scrollBody.appendChild(advCard);

    this.toastEl = document.createElement('div');
    this.toastEl.className = 'toast';

    this.popover.append(header, this.scrollBody, this.toastEl);
    shadow.append(this.pill, this.popover);
    document.body.appendChild(this.host);
    syncHostTheme(this.host);

    this.syncModeVisual();
  }

  private makeCircleBtn(label: string, title: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.className = 'circle-btn';
    btn.textContent = label;
    btn.title = title;
    btn.addEventListener('click', onClick);
    return btn;
  }

  private makeSwitchRow(
    labelText: string,
    checked: boolean,
    onChange: (checked: boolean) => void,
  ): { el: HTMLElement; input: HTMLInputElement } {
    const row = document.createElement('div');
    row.className = 'switch-row';
    const label = document.createElement('span');
    label.textContent = labelText;

    const wrap = document.createElement('label');
    wrap.className = 'switch';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = checked;
    input.addEventListener('change', () => onChange(input.checked));
    const slider = document.createElement('span');
    slider.className = 'slider';
    wrap.append(input, slider);

    row.append(label, wrap);
    return { el: row, input };
  }

  private makeDisclosure(
    label: string,
    body: HTMLElement,
    options?: { compact?: boolean; open?: boolean; onToggle?: (open: boolean) => void },
  ): HTMLElement {
    const root = document.createElement('div');
    root.className = options?.compact ? 'disclosure compact' : 'disclosure';
    if (options?.open) root.classList.add('open');

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'disclosure-trigger';
    trigger.setAttribute('aria-expanded', options?.open ? 'true' : 'false');
    const text = document.createElement('span');
    text.textContent = label;
    const chevron = document.createElement('span');
    chevron.className = 'chevron';
    trigger.append(text, chevron);

    const panel = document.createElement('div');
    panel.className = 'disclosure-panel';
    const inner = document.createElement('div');
    inner.className = 'disclosure-inner';
    inner.appendChild(body);
    panel.appendChild(inner);

    trigger.addEventListener('click', () => {
      const open = !root.classList.contains('open');
      root.classList.toggle('open', open);
      trigger.setAttribute('aria-expanded', open ? 'true' : 'false');
      options?.onToggle?.(open);
      if (open) this.followDisclosureOpen(root);
    });

    root.append(trigger, panel);
    return root;
  }

  private followDisclosureOpen(root: HTMLElement): void {
    if (this.disclosureScrollFrame !== null) {
      cancelAnimationFrame(this.disclosureScrollFrame);
      this.disclosureScrollFrame = null;
    }

    const scroller = this.scrollBody;
    if (prefersReducedMotion()) {
      const overflow = root.getBoundingClientRect().bottom - scroller.getBoundingClientRect().bottom + 8;
      if (overflow > 0) scroller.scrollTop += overflow;
      return;
    }

    const started = performance.now();
    const tick = (now: number): void => {
      const overflow = root.getBoundingClientRect().bottom - scroller.getBoundingClientRect().bottom + 8;
      if (overflow > 0) scroller.scrollTop += overflow;
      if (now - started < 420) {
        this.disclosureScrollFrame = requestAnimationFrame(tick);
      } else {
        this.disclosureScrollFrame = null;
      }
    };
    this.disclosureScrollFrame = requestAnimationFrame(tick);
  }

  private setOpen(open: boolean): void {
    this.isOpen = open;
    this.popover.classList.toggle('hidden', !open);
    this.pill.setAttribute('aria-expanded', open ? 'true' : 'false');
    void this.callbacks.onUpdateSettings({ panelOpen: open });
  }

  private getModeLabel(): string {
    if (this.currentSettings.automationMode === 'auto') return '全自动';
    if (this.currentSettings.automationMode === 'confirm') return '轻确认';
    return '手动';
  }

  private hideIdleToast(): void {
    this.toastEl.classList.remove('visible');
    this.toastEl.textContent = '';
  }

  private setPillLabel(text: string): void {
    if (this.pillText.textContent === text) return;
    if (prefersReducedMotion()) {
      this.pillText.textContent = text;
      this.pill.style.width = '';
      this.pill.classList.remove('label-swap');
      return;
    }

    const from = this.pill.getBoundingClientRect().width;
    this.pill.style.width = `${Math.round(from)}px`;
    this.pill.classList.add('label-swap');
    if (this.pillLabelTimer !== null) window.clearTimeout(this.pillLabelTimer);
    this.pillLabelTimer = window.setTimeout(() => {
      this.pillText.textContent = text;
      this.pill.style.width = 'auto';
      const to = this.pill.getBoundingClientRect().width;
      this.pill.style.width = `${Math.round(from)}px`;
      requestAnimationFrame(() => {
        this.pill.style.width = `${Math.round(to)}px`;
        this.pill.classList.remove('label-swap');
      });
      this.pillLabelTimer = window.setTimeout(() => {
        this.pill.style.width = '';
        this.pillLabelTimer = null;
      }, 420);
    }, 90);
  }

  private syncModeVisual(): void {
    for (const [mode, btn] of this.segButtons.entries()) {
      btn.classList.toggle('active', this.currentSettings.automationMode === mode);
    }
    const index = Math.max(0, MODE_ORDER.indexOf(this.currentSettings.automationMode));
    this.segThumb.style.transform = `translateX(calc(${index} * (100% + 2px)))`;
  }

  setBridgeActivity(phase: string | null): void {
    this.localBridgeActivity = phase;
    this.updatePillAndBridge();
  }

  showToast(message: string, durationMs = 3200): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.add('visible');
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    if (durationMs > 0) {
      this.toastTimer = window.setTimeout(() => {
        this.hideIdleToast();
        this.toastTimer = null;
      }, durationMs);
    }
  }

  updateSettings(settings: ExtensionSettings): void {
    this.currentSettings = settings;
    this.syncModeVisual();
    this.collapseInput.checked = settings.collapseCodeBlocks;
    if (document.activeElement !== this.proxyUrlInput) {
      this.proxyUrlInput.value = settings.proxyUrl;
    }
    if (document.activeElement !== this.authTokenInput) {
      this.authTokenInput.value = settings.authToken;
    }
    if (document.activeElement !== this.maxCharsInput) {
      this.maxCharsInput.value = String(settings.maxOutputChars);
    }
    this.updatePillAndBridge();
    this.renderServers();
  }

  updateStatus(status: StatusResponse | null, error: string | null): void {
    this.currentStatus = status;
    this.currentError = error;

    const online = status !== null && error === null;
    this.statusChip.className = `status-chip ${online ? 'online' : ''}`;
    this.statusChip.textContent = online ? '已连接' : '未连接';

    const enabledCount = this.getEnabledToolCount();
    this.toolsBadge.textContent = online ? String(enabledCount) : '0';

    if (error) {
      this.errorBanner.classList.add('visible');
      this.errorBannerInner.textContent = error;
    } else {
      this.errorBanner.classList.remove('visible');
      this.errorBannerInner.textContent = '';
    }

    this.updatePillAndBridge();
    this.renderServers();
  }

  private updatePillAndBridge(): void {
    const online = this.currentStatus !== null && this.currentError === null;
    const bridge: BridgeStatus | undefined = this.currentStatus?.bridge;
    const currentModel = online ? bridge?.currentModel?.trim() : '';
    const currentThinkingLevel = online ? bridge?.currentThinkingLevel?.trim() : '';
    if (currentModel) {
      this.modelBadge.textContent = currentThinkingLevel
        ? `${currentModel} (${currentThinkingLevel})`
        : currentModel;
      this.modelBadge.classList.add('visible');
    } else {
      this.modelBadge.classList.remove('visible');
      this.modelBadge.textContent = '';
    }
    const activePhase = this.localBridgeActivity || (bridge?.busy ? bridge.currentPhase : null);

    if (activePhase) {
      this.pill.className = 'pill busy';
      this.pillDot.className = 'dot busy';
      this.setPillLabel(activePhase);
      this.bridgeMain.textContent = activePhase;
      this.bridgeSub.textContent = '回复完成后将自动回传';
      return;
    }

    this.pill.className = 'pill';
    if (!online) {
      this.pillDot.className = 'dot';
      this.setPillLabel('GemBridge 未连接');
      this.bridgeMain.textContent = '服务未启动';
      this.bridgeSub.textContent = '在反重力发起调用后将自动启动';
      return;
    }

    const modeLabel = this.getModeLabel();
    this.pillDot.className = 'dot ok';
    this.setPillLabel(`GemBridge ${modeLabel}`);

    this.bridgeMain.textContent = '已就绪';
    if (bridge?.lastJobSummary) {
      const sec = (bridge.lastJobSummary.durationMs / 1000).toFixed(1);
      this.bridgeSub.textContent = bridge.lastJobSummary.ok
        ? `上次响应 ${sec}s`
        : `上次失败：${bridge.lastJobSummary.preview ?? '请求失败'}`;
    } else {
      this.bridgeSub.textContent = '等待反重力发起请求';
    }
  }

  private getEnabledToolCount(): number {
    if (!this.currentStatus) return 0;
    const disabled = new Set(this.currentSettings.disabledTools);
    return this.currentStatus.tools.filter((t) => !disabled.has(t.id)).length;
  }

  private renderServers(): void {
    this.serversContainer.textContent = '';
    if (!this.currentStatus) {
      const msg = document.createElement('div');
      msg.className = 'bridge-sub';
      msg.textContent = '连接后显示已同步的工具';
      this.serversContainer.appendChild(msg);
      return;
    }

    if (this.currentStatus.servers.length === 0) {
      const msg = document.createElement('div');
      msg.className = 'bridge-sub';
      msg.textContent = '暂无外部工具';
      this.serversContainer.appendChild(msg);
      return;
    }

    const disabledSet = new Set(this.currentSettings.disabledTools);
    for (const srv of this.currentStatus.servers) {
      this.serversContainer.appendChild(this.buildServerItem(srv, disabledSet));
    }
  }

  private buildServerItem(srv: ServerStatus, disabledSet: Set<string>): HTMLElement {
    const item = document.createElement('div');
    item.className = 'server-item';

    const head = document.createElement('div');
    head.className = 'server-head';

    const left = document.createElement('div');
    left.className = 'server-left';
    const dot = document.createElement('span');
    dot.className = `dot ${srv.state === 'connected' ? 'ok' : srv.state === 'error' ? '' : 'warn'}`;
    const name = document.createElement('span');
    name.className = 'server-name';
    name.textContent = srv.name;
    const transportTag = document.createElement('span');
    transportTag.className = 'meta-pill';
    transportTag.textContent = srv.transport;
    left.append(dot, name, transportTag);

    const right = document.createElement('div');
    right.style.display = 'flex';
    right.style.alignItems = 'center';
    right.style.gap = '4px';

    if (srv.state !== 'disabled') {
      const reconnectBtn = document.createElement('button');
      reconnectBtn.className = 'btn small';
      reconnectBtn.textContent = '重连';
      reconnectBtn.addEventListener('click', () => {
        void this.callbacks.onReconnectServer(srv.name);
      });
      right.appendChild(reconnectBtn);
    }

    head.append(left, right);
    item.appendChild(head);

    if (srv.error) {
      const err = document.createElement('div');
      err.className = 'bridge-sub';
      err.style.color = 'var(--red)';
      err.style.marginTop = '4px';
      err.textContent = srv.error;
      item.appendChild(err);
    }

    const serverTools = (this.currentStatus?.tools ?? []).filter(
      (t) => t.serverName === srv.name,
    );
    if (serverTools.length > 0) {
      const list = document.createElement('div');
      list.className = 'tool-list';
      for (const tool of serverTools) {
        const row = this.makeSwitchRow(tool.toolName, !disabledSet.has(tool.id), (checked) => {
          const nextDisabled = new Set(this.currentSettings.disabledTools);
          if (checked) nextDisabled.delete(tool.id);
          else nextDisabled.add(tool.id);
          void this.callbacks.onUpdateSettings({ disabledTools: [...nextDisabled] });
        });
        row.el.className = 'tool-item';
        const labelSpan = row.el.firstElementChild as HTMLElement | null;
        if (labelSpan) {
          labelSpan.className = 'tool-name';
          labelSpan.title = tool.description;
        }
        list.appendChild(row.el);
      }
      item.appendChild(
        this.makeDisclosure(`${serverTools.length} 个工具`, list, {
          compact: true,
          open: this.expandedServers.has(srv.name),
          onToggle: (open) => {
            if (open) this.expandedServers.add(srv.name);
            else this.expandedServers.delete(srv.name);
          },
        }),
      );
    }

    return item;
  }
}
