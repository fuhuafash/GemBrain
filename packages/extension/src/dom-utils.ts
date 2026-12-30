export const SEND_BUTTON_SELECTORS = [
  'button.send-button',
  'button[data-test-id="send-button"]',
  'button[data-testid="send-button"]',
  'button[aria-label*="Send" i]',
  'button[aria-label*="发送"]',
  'button[aria-label*="提交"]',
  'div[class*="send-button"] button',
] as const;

export const SEND_BUTTON_SELECTOR = SEND_BUTTON_SELECTORS.join(', ');

export function isVisible(el: Element | null): el is HTMLElement {
  if (!el || el.nodeType !== 1) return false;
  const htmlEl = el as HTMLElement;
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const style = window.getComputedStyle(htmlEl);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
  } else {
    const inlineDisplay = htmlEl.style?.display;
    const inlineVis = htmlEl.style?.visibility;
    if (inlineDisplay === 'none' || inlineVis === 'hidden' || htmlEl.hasAttribute('hidden')) {
      return false;
    }
  }
  if (typeof htmlEl.getBoundingClientRect === 'function') {
    const rect = htmlEl.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }
  return true;
}

export function findComposerContainer(inputEl: HTMLElement | null): HTMLElement | null {
  if (!inputEl) return null;
  const docBody = typeof document !== 'undefined' ? document.body : null;
  const docEl = typeof document !== 'undefined' ? document.documentElement : null;
  const semantic = inputEl.closest<HTMLElement>(
    [
      'input-container',
      'chat-input',
      '[data-test-id*="input-area" i]',
      '[data-testid*="input-area" i]',
      '[data-test-id*="composer" i]',
      '[data-testid*="composer" i]',
      '[data-test-id*="prompt-area" i]',
      '[data-testid*="prompt-area" i]',
      'form',
    ].join(', '),
  );
  if (semantic && semantic !== docBody && semantic !== docEl) {
    return semantic;
  }
  let curr: HTMLElement | null = inputEl;
  for (let depth = 0; depth < 6 && curr?.parentElement; depth++) {
    const parent: HTMLElement | null = curr.parentElement;
    if (!parent || parent === docBody || parent === docEl) break;
    const tag = parent.tagName.toUpperCase();
    if (tag === 'MAIN') break;
    curr = parent;
  }
  return curr;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}
