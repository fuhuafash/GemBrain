import type { ExtensionRequest, ExtensionResponse, HealthResponse } from '@gemini-mcp/shared';
import { getSettings, saveSettings } from './storage.js';

const dotEl = document.getElementById('status-dot') as HTMLSpanElement;
const labelEl = document.getElementById('status-label') as HTMLSpanElement;
const statsEl = document.getElementById('stats') as HTMLDivElement;
const urlInput = document.getElementById('proxy-url') as HTMLInputElement;
const saveBtn = document.getElementById('save-btn') as HTMLButtonElement;
const refreshBtn = document.getElementById('refresh-btn') as HTMLButtonElement;
const openBtn = document.getElementById('open-gemini-btn') as HTMLButtonElement;
const toastEl = document.getElementById('toast') as HTMLDivElement;

function showToast(msg: string): void {
  toastEl.textContent = msg;
  toastEl.classList.add('visible');
  window.setTimeout(() => {
    if (toastEl.textContent === msg) {
      toastEl.classList.remove('visible');
      toastEl.textContent = '';
    }
  }, 2500);
}

async function checkHealth(): Promise<void> {
  labelEl.textContent = '检查中…';
  const req: ExtensionRequest = { type: 'PROXY_HEALTH' };
  let res: ExtensionResponse<HealthResponse>;
  try {
    res = (await chrome.runtime.sendMessage(req)) as ExtensionResponse<HealthResponse>;
  } catch {
    res = { ok: false, error: '无法连接扩展后台服务，请重试' };
  }

  if (res?.ok) {
    dotEl.className = 'dot ok';
    labelEl.textContent = '已连接';
    const h = res.data;
    statsEl.textContent = '';
    const line1 = document.createElement('div');
    line1.textContent = `反重力联动：${h.bridgeConnected ? '已就绪' : '等待打开 Gemini 网页'}`;
    const line2 = document.createElement('div');
    line2.textContent = `已连接 MCP 服务：${h.connectedServers}`;
    const line3 = document.createElement('div');
    line3.textContent = `可用工具：${h.toolCount}`;
    statsEl.append(line1, line2, line3);
  } else {
    dotEl.className = 'dot';
    labelEl.textContent = '未连接';
    statsEl.textContent = '';
    const errDiv = document.createElement('div');
    errDiv.className = 'err';
    errDiv.textContent = res?.error ?? '无法连接本地服务';
    statsEl.appendChild(errDiv);
  }
}

async function main(): Promise<void> {
  const settings = await getSettings();
  urlInput.value = settings.proxyUrl;
  await checkHealth();

  saveBtn.addEventListener('click', () => {
    void saveSettings({ proxyUrl: urlInput.value }).then(async () => {
      showToast('已保存');
      await checkHealth();
    });
  });

  refreshBtn.addEventListener('click', () => {
    void checkHealth();
  });

  openBtn.addEventListener('click', () => {
    void chrome.tabs.create({ url: 'https://gemini.google.com' });
  });
}

void main();
