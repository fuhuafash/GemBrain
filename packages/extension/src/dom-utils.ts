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
  if (!(el instanceof HTMLElement)) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}
