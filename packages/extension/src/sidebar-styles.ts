export const UI_STYLES = `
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
.badge-group {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  flex-wrap: wrap;
}
.mode-badge {
  color: var(--text-secondary);
}
.tool-badge {
  color: var(--accent);
  background: rgba(0, 122, 255, 0.12);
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
