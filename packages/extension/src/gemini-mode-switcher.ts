import {
  classifyChatMode,
  resolveModeSelection,
  type BridgeModeOption,
  type CanonicalChatMode,
} from '@gemini-mcp/shared';
import { findComposerContainer, isVisible, sleep } from './dom-utils.js';
import { extractCleanSegments } from './gemini-model-menu.js';

export interface ModeSelectResult {
  ok: boolean;
  supported: boolean;
  switched: boolean;
  currentMode?: string;
  availableModes?: BridgeModeOption[];
  warning?: string;
}

const EXCLUDED_ANCESTOR_SELECTOR = [
  'nav',
  'aside',
  '[role="navigation"]',
  '[role="menu"]',
  '[role="listbox"]',
  '[data-test-id="model-response"]',
  '[data-testid="model-response"]',
  'model-response',
  '#gemini-mcp-root',
].join(', ');

const MODE_BUTTON_SELECTOR = 'button, [role="tab"], [role="radio"], [role="button"]';

function parseAlpha(color: string | undefined): number {
  if (!color) return 0;
  const trimmed = color.trim().toLowerCase();
  if (!trimmed || trimmed === 'transparent') return 0;
  const rgbaMatch = /rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*([\d.]+)\s*\)/.exec(trimmed);
  if (rgbaMatch) return Number(rgbaMatch[1]);
  if (/^rgb\(/.test(trimmed)) return 1;
  return 0;
}

function getButtonLabel(el: HTMLElement): string {
  const segments = extractCleanSegments(el);
  if (segments.length > 0) return segments.join(' ').trim();
  const aria = (el.getAttribute('aria-label') ?? '').trim();
  if (aria) return aria;
  return (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
}

function isModeElementDisabled(el: HTMLElement): boolean {
  return el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true';
}

export function isModeButtonSelected(
  el: HTMLElement,
  siblings?: HTMLElement[],
): boolean {
  const explicitAttrs = ['aria-selected', 'aria-pressed', 'aria-checked', 'data-selected', 'data-active'];
  for (const attr of explicitAttrs) {
    const val = el.getAttribute(attr);
    if (val === 'true') return true;
    if (val === 'false') return false;
  }

  const dataState = (el.getAttribute('data-state') ?? '').trim().toLowerCase();
  if (dataState === 'active' || dataState === 'on' || dataState === 'checked' || dataState === 'selected') {
    return true;
  }
  if (dataState === 'inactive' || dataState === 'off' || dataState === 'unchecked') {
    return false;
  }

  const cls = typeof el.className === 'string' ? el.className.toLowerCase() : '';
  if (/(?:^|[\s_-])(?:selected|active|checked)(?:$|[\s_-])/.test(cls)) {
    return true;
  }

  // Fallback for StyleX segmented pills without explicit ARIA state:
  // the active pill has a visible background fill while inactive siblings are transparent.
  if (
    siblings &&
    siblings.length >= 2 &&
    typeof window !== 'undefined' &&
    typeof window.getComputedStyle === 'function'
  ) {
    const selfAlpha = parseAlpha(window.getComputedStyle(el).backgroundColor);
    if (selfAlpha > 0.05) {
      const hasTransparentSibling = siblings.some(
        (other) => other !== el && parseAlpha(window.getComputedStyle(other).backgroundColor) <= 0.05,
      );
      if (hasTransparentSibling) return true;
    }
  }

  return false;
}

export function parseModeOption(
  el: HTMLElement,
  siblings: HTMLElement[],
): BridgeModeOption {
  const id = el.getAttribute('data-test-id') || el.getAttribute('data-testid') || undefined;
  const name = getButtonLabel(el) || id || 'Unknown';
  return {
    ...(id ? { id } : {}),
    name,
    selected: isModeButtonSelected(el, siblings),
    disabled: isModeElementDisabled(el),
  };
}

interface ModeGroupCandidate {
  container: HTMLElement;
  elements: HTMLElement[];
  score: number;
}

export function findModeOptionElements(
  root: ParentNode = document,
  inputEl: HTMLElement | null = null,
): HTMLElement[] {
  const composerRoot = findComposerContainer(inputEl);
  const candidates = Array.from(root.querySelectorAll<HTMLElement>(MODE_BUTTON_SELECTOR)).filter(
    (el) => {
      if (!isVisible(el)) return false;
      if (el.closest(EXCLUDED_ANCESTOR_SELECTOR)) return false;
      const label = getButtonLabel(el);
      if (!label || label.length > 24) return false;
      return classifyChatMode(label) !== null;
    },
  );

  if (candidates.length < 2) return [];

  const groupsByContainer = new Map<HTMLElement, HTMLElement[]>();
  const register = (container: HTMLElement | null, el: HTMLElement): void => {
    if (!container) return;
    const tag = container.tagName.toUpperCase();
    if (tag === 'BODY' || tag === 'HTML' || tag === 'MAIN') return;
    const list = groupsByContainer.get(container) ?? [];
    if (!list.includes(el)) {
      list.push(el);
      groupsByContainer.set(container, list);
    }
  };

  for (const el of candidates) {
    register(el.parentElement, el);
    if (el.parentElement?.parentElement) {
      register(el.parentElement.parentElement, el);
    }
  }

  const validGroups: ModeGroupCandidate[] = [];
  for (const [container, rawEls] of groupsByContainer.entries()) {
    // Keep only leaf matching elements inside this container.
    const els = rawEls.filter(
      (el) => !rawEls.some((other) => other !== el && el.contains(other)),
    );
    if (els.length < 2 || els.length > 4) continue;

    const kinds = new Set<CanonicalChatMode>();
    for (const el of els) {
      const kind = classifyChatMode(getButtonLabel(el));
      if (kind) kinds.add(kind);
    }
    if (!kinds.has('chat') || !kinds.has('task')) continue;

    // Container should be a compact switcher (not a whole page wrapper with dozens of buttons).
    const allInteractive = container.querySelectorAll(MODE_BUTTON_SELECTOR).length;
    if (allInteractive > 8) continue;

    let score = 0;
    const role = (container.getAttribute('role') ?? '').toLowerCase();
    if (role === 'tablist' || role === 'radiogroup') score += 4;
    if (els.some((el) => el.getAttribute('role') === 'tab' || el.getAttribute('role') === 'radio')) {
      score += 3;
    }
    if (
      els.some(
        (el) =>
          el.hasAttribute('aria-selected') ||
          el.hasAttribute('aria-pressed') ||
          el.hasAttribute('aria-checked'),
      )
    ) {
      score += 2;
    }
    if (composerRoot && (composerRoot.contains(container) || container.contains(composerRoot))) {
      score += 5;
    }
    // Prefer tighter containers (direct parent over grandparent).
    if (els.every((el) => el.parentElement === container)) {
      score += 2;
    }

    validGroups.push({ container, elements: els, score });
  }

  if (validGroups.length === 0) return [];
  validGroups.sort((a, b) => b.score - a.score);
  return validGroups[0].elements;
}

export class GeminiModeSwitcher {
  getVisibleModeElements(inputEl: HTMLElement | null = null): HTMLElement[] {
    return findModeOptionElements(document, inputEl);
  }

  readVisibleModeOptions(inputEl: HTMLElement | null = null): BridgeModeOption[] {
    const elements = this.getVisibleModeElements(inputEl);
    return elements.map((el) => parseModeOption(el, elements));
  }

  getCurrentMode(inputEl: HTMLElement | null = null): string | undefined {
    const options = this.readVisibleModeOptions(inputEl);
    const selected = options.find((opt) => opt.selected);
    return selected?.name;
  }

  listModes(inputEl: HTMLElement | null = null): {
    currentMode?: string;
    availableModes: BridgeModeOption[];
  } {
    const availableModes = this.readVisibleModeOptions(inputEl);
    const currentMode = availableModes.find((opt) => opt.selected)?.name;
    return {
      ...(currentMode ? { currentMode } : {}),
      availableModes,
    };
  }

  async selectMode(
    target: string,
    inputEl: HTMLElement | null = null,
  ): Promise<ModeSelectResult> {
    const normalized = target.trim();
    if (!normalized) {
      return {
        ok: true,
        supported: true,
        switched: false,
        currentMode: this.getCurrentMode(inputEl),
      };
    }

    const elements = this.getVisibleModeElements(inputEl);
    if (elements.length === 0) {
      return {
        ok: true,
        supported: false,
        switched: false,
        warning: '当前页面未检测到「对话/任务」切换控件，已保持默认模式继续提问',
      };
    }

    const availableModes = elements.map((el) => parseModeOption(el, elements));
    const resolution = resolveModeSelection(normalized, availableModes);
    if (!resolution.matched || resolution.matchedIndex < 0) {
      const currentMode = availableModes.find((opt) => opt.selected)?.name;
      return {
        ok: true,
        supported: true,
        switched: false,
        ...(currentMode ? { currentMode } : {}),
        availableModes,
        warning: `请求模式「${normalized}」未匹配（${resolution.reason || '无可用选项'}），已保持当前模式继续提问`,
      };
    }

    if (resolution.matched.selected) {
      return {
        ok: true,
        supported: true,
        switched: false,
        currentMode: resolution.matched.name,
        availableModes,
      };
    }

    const targetEl = elements[resolution.matchedIndex];
    targetEl.click();

    const deadline = Date.now() + 1500;
    while (Date.now() < deadline) {
      await sleep(100);
      const updatedEls = this.getVisibleModeElements(inputEl);
      const updatedOpts = updatedEls.map((el) => parseModeOption(el, updatedEls));
      const nowSelected = updatedOpts.find((opt) => opt.selected);
      if (
        nowSelected &&
        nowSelected.name.toLowerCase() === resolution.matched.name.toLowerCase()
      ) {
        return {
          ok: true,
          supported: true,
          switched: true,
          currentMode: nowSelected.name,
          availableModes: updatedOpts,
        };
      }
    }

    const finalModes = availableModes.map((opt, idx) => ({
      ...opt,
      selected: idx === resolution.matchedIndex,
    }));
    return {
      ok: true,
      supported: true,
      switched: true,
      currentMode: resolution.matched.name,
      availableModes: finalModes,
    };
  }
}
