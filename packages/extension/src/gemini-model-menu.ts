import {
  classifyThinkingOptionRank,
  classifyWebTool,
  isMoreToolsExpanderLabel,
  isUploadMenuActionLabel,
  resolveThinkingLevelSelection,
  splitModelAndThinkingLabel,
  type BridgeModelOption,
  type BridgeThinkingOption,
} from '@gemini-mcp/shared';
import { isVisible, sleep } from './dom-utils.js';

export interface ModelSelectResult {
  ok: boolean;
  switched: boolean;
  currentModel?: string;
  availableModels?: BridgeModelOption[];
  reason?: string;
}

export interface ThinkingSelectResult {
  ok: boolean;
  supported: boolean;
  switched: boolean;
  exact: boolean;
  currentThinkingLevel?: string;
  availableThinkingLevels?: BridgeThinkingOption[];
  warning?: string;
}

export const MODEL_MENU_BUTTON_SELECTOR =
  '[data-test-id="bard-mode-menu-button"], [data-testid="bard-mode-menu-button"]';

const MODEL_OPTION_SELECTOR_GROUPS = [
  '[data-test-id^="bard-mode-option-"], [data-testid^="bard-mode-option-"]',
  '[role="menu"] [role="menuitemradio"], [role="listbox"] [role="menuitemradio"], [role="listbox"] [role="option"]',
];

const ICON_LIGATURE_TOKENS = new Set([
  'check_small',
  'check',
  'keyboard_arrow_down',
  'keyboard_arrow_right',
  'expand_more',
  'arrow_drop_down',
  'lock',
  'auto_awesome',
]);

const THINKING_TRIGGER_TESTID_SELECTOR = [
  '[data-test-id*="thinking" i]',
  '[data-testid*="thinking" i]',
  '[data-test-id*="reasoning" i]',
  '[data-testid*="reasoning" i]',
  '[data-test-id*="effort" i]',
  '[data-testid*="effort" i]',
].join(', ');

const THINKING_TRIGGER_SUBMENU_SELECTOR = [
  'button[aria-haspopup="menu"]',
  'button[aria-haspopup="true"]',
  '[role="menuitem"][aria-haspopup="menu"]',
  '[role="menuitem"][aria-haspopup="true"]',
  '.mat-mdc-menu-item-submenu-trigger',
].join(', ');

const THINKING_TRIGGER_LABEL_RE =
  /思考等级|思考强度|思考深度|thinking\s*level|thinking\s*effort|reasoning\s*effort/i;

const THINKING_OPTION_SELECTOR = [
  '[data-test-id*="thinking-option" i]',
  '[data-testid*="thinking-option" i]',
  '[role="menu"] [role="menuitemradio"]',
  '[role="menu"] [role="menuitem"]',
  '[role="listbox"] [role="menuitemradio"]',
  '[role="listbox"] [role="option"]',
].join(', ');

const MENU_CONTAINER_SELECTOR =
  '[role="menu"], [role="listbox"], .mat-mdc-menu-panel, .cdk-overlay-pane';
const MENU_PANEL_SELECTOR = '[role="menu"], [role="listbox"], .mat-mdc-menu-panel';

const PROMO_BADGE_TOKENS = new Set(['新', 'new', 'beta']);

const NODE_TYPE_ELEMENT = 1;
const NODE_TYPE_TEXT = 3;

function hasIconLigature(el: HTMLElement, names: string[]): boolean {
  const lowerNames = new Set(names.map((n) => n.toLowerCase()));
  for (const name of names) {
    if (el.querySelector(`mat-icon[fonticon="${name}"], [data-mat-icon-name="${name}"]`)) {
      return true;
    }
  }
  const icons = el.querySelectorAll(
    'mat-icon, .material-symbols, .material-icons, .google-symbols, [class*="material-symbols"], [class*="material-icons"]',
  );
  for (const icon of icons) {
    const text = (icon.textContent ?? '').trim().toLowerCase();
    if (lowerNames.has(text)) return true;
  }
  return false;
}

function hasLockIcon(el: HTMLElement): boolean {
  return hasIconLigature(el, ['lock']);
}

function hasCheckIcon(el: HTMLElement): boolean {
  return hasIconLigature(el, ['check', 'check_small']);
}

function isElementDisabled(el: HTMLElement): boolean {
  return (
    el.hasAttribute('disabled') ||
    el.getAttribute('aria-disabled') === 'true' ||
    hasLockIcon(el)
  );
}

export function extractCleanSegments(root: HTMLElement): string[] {
  const segments: string[] = [];
  const walk = (node: Node): void => {
    if (node.nodeType === NODE_TYPE_TEXT) {
      const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (!text) return;
      if (ICON_LIGATURE_TOKENS.has(text.toLowerCase())) return;
      segments.push(text);
      return;
    }
    if (node.nodeType !== NODE_TYPE_ELEMENT) return;
    const el = node as HTMLElement;
    if (el.getAttribute('aria-hidden') === 'true') return;
    const tag = el.tagName.toUpperCase();
    if (tag === 'MAT-ICON' || tag === 'SVG' || tag === 'STYLE' || tag === 'SCRIPT') return;
    const cls = typeof el.className === 'string' ? el.className : '';
    if (/material-symbols|material-icons|google-symbols/i.test(cls)) return;
    for (const child of el.childNodes) {
      walk(child);
    }
  };
  walk(root);
  return segments;
}

function getVisibleModelOptionElements(): HTMLElement[] {
  for (let i = 0; i < MODEL_OPTION_SELECTOR_GROUPS.length; i++) {
    const sel = MODEL_OPTION_SELECTOR_GROUPS[i];
    const els = Array.from(document.querySelectorAll<HTMLElement>(sel)).filter((el) => {
      if (!isVisible(el)) return false;
      const testId = (
        el.getAttribute('data-test-id') ||
        el.getAttribute('data-testid') ||
        ''
      ).toLowerCase();
      if (
        testId.includes('thinking') ||
        testId.includes('reasoning') ||
        testId.includes('effort')
      ) {
        return false;
      }
      return true;
    });
    if (els.length === 0) continue;
    if (i === 0) return els;
    // Fallback group: scope to the first menu panel so an open thinking submenu isn't mixed in.
    const firstPanel = els[0].closest(MENU_PANEL_SELECTOR);
    if (!firstPanel) return els;
    return els.filter((el) => firstPanel.contains(el));
  }
  return [];
}

function containsAll(container: Element, items: HTMLElement[]): boolean {
  return items.every((item) => container.contains(item));
}

export function findPrimaryModelMenuRoot(modelEls: HTMLElement[]): HTMLElement | null {
  if (modelEls.length === 0) return null;
  let curr: HTMLElement | null = modelEls[0].parentElement;
  let firstContainingMenu: HTMLElement | null = null;
  let firstCommonAncestor: HTMLElement | null = null;
  while (curr && curr !== document.body) {
    if (containsAll(curr, modelEls)) {
      if (!firstCommonAncestor) {
        firstCommonAncestor = curr;
      }
      if (curr.matches(MENU_CONTAINER_SELECTOR)) {
        firstContainingMenu = curr;
        break;
      }
    }
    curr = curr.parentElement;
  }
  return firstContainingMenu || firstCommonAncestor;
}

function overlapsAny(el: Element, others: HTMLElement[]): boolean {
  return others.some((other) => other === el || other.contains(el) || el.contains(other));
}

export function findThinkingTriggerElement(
  primaryMenuRoot: HTMLElement | null,
  modelEls: HTMLElement[],
): HTMLElement | null {
  if (!primaryMenuRoot) return null;

  const isEligible = (el: HTMLElement): boolean =>
    isVisible(el) && !overlapsAny(el, modelEls);

  // 1. Semantic data-test-id / data-testid attributes.
  const testIdMatches = Array.from(
    primaryMenuRoot.querySelectorAll<HTMLElement>(THINKING_TRIGGER_TESTID_SELECTOR),
  ).filter(isEligible);
  if (testIdMatches.length > 0) {
    const interactive = testIdMatches.find(
      (el) =>
        el.matches('button, [role="menuitem"]') ||
        Boolean(el.closest('button, [role="menuitem"]')),
    );
    if (interactive) {
      const wrapped = interactive.closest<HTMLElement>('button, [role="menuitem"]');
      return wrapped && primaryMenuRoot.contains(wrapped) && isEligible(wrapped)
        ? wrapped
        : interactive;
    }
    return testIdMatches[0];
  }

  // 2. Native submenu trigger attributes inside primary menu.
  const submenuMatches = Array.from(
    primaryMenuRoot.querySelectorAll<HTMLElement>(THINKING_TRIGGER_SUBMENU_SELECTOR),
  ).filter(isEligible);
  if (submenuMatches.length > 0) {
    const labelMatched = submenuMatches.find((el) =>
      THINKING_TRIGGER_LABEL_RE.test(extractCleanSegments(el).join(' ')),
    );
    return labelMatched || submenuMatches[submenuMatches.length - 1];
  }

  // 3. Text label fallback matching 思考等级 / Thinking level.
  const interactiveItems = Array.from(
    primaryMenuRoot.querySelectorAll<HTMLElement>('button, [role="menuitem"]'),
  ).filter(isEligible);
  const byLabel = interactiveItems.find((el) =>
    THINKING_TRIGGER_LABEL_RE.test(extractCleanSegments(el).join(' ')),
  );
  return byLabel || null;
}

export function parseThinkingTriggerCurrentValue(triggerEl: HTMLElement): string | undefined {
  const aria = (triggerEl.getAttribute('aria-label') ?? '').trim();
  if (aria) {
    const colonIdx = Math.max(aria.lastIndexOf('：'), aria.lastIndexOf(':'));
    if (colonIdx >= 0) {
      const extracted = aria.slice(colonIdx + 1).trim();
      if (extracted) return extracted;
    }
  }
  const segments = extractCleanSegments(triggerEl).filter(
    (seg) => !PROMO_BADGE_TOKENS.has(seg.toLowerCase()),
  );
  if (segments.length >= 2) {
    return segments[segments.length - 1];
  }
  return undefined;
}

export function filterThinkingOptionElements(
  rawCandidates: HTMLElement[],
  primaryMenuRoot: HTMLElement | null,
  modelEls: HTMLElement[],
  triggerEl: HTMLElement | null,
): HTMLElement[] {
  const excluded = triggerEl ? [...modelEls, triggerEl] : [...modelEls];
  const candidates = rawCandidates.filter((el) => {
    if (!isVisible(el)) return false;
    if (overlapsAny(el, excluded)) return false;
    const isExplicitThinkingOption = /thinking-option/i.test(
      `${el.getAttribute('data-test-id') ?? ''} ${el.getAttribute('data-testid') ?? ''}`,
    );
    if (!isExplicitThinkingOption && primaryMenuRoot && primaryMenuRoot.contains(el)) {
      const nearestPanel = el.closest(MENU_PANEL_SELECTOR);
      if (!nearestPanel || nearestPanel === primaryMenuRoot) {
        return false;
      }
    }
    const segs = extractCleanSegments(el).filter((s) => !PROMO_BADGE_TOKENS.has(s.toLowerCase()));
    const first = segs[0] ?? '';
    if (
      first &&
      (isUploadMenuActionLabel(first) ||
        isMoreToolsExpanderLabel(first) ||
        classifyWebTool(first) !== null)
    ) {
      return false;
    }
    return true;
  });

  // Keep leaf items only so wrapper elements don't duplicate option entries.
  const leaf = candidates.filter(
    (el) => !candidates.some((other) => other !== el && el.contains(other)),
  );
  if (leaf.length <= 1) return leaf;

  // Scope to a single menu panel so another open overlay (e.g. + tools menu) never mixes in.
  const byPanel = new Map<Element | null, HTMLElement[]>();
  for (const el of leaf) {
    const panel = el.closest(MENU_PANEL_SELECTOR);
    const list = byPanel.get(panel) ?? [];
    list.push(el);
    byPanel.set(panel, list);
  }
  if (byPanel.size <= 1) return leaf;

  let bestGroup = leaf;
  let bestScore = -1;
  for (const group of byPanel.values()) {
    let score = 0;
    for (const el of group) {
      const opt = parseThinkingOption(el);
      if (classifyThinkingOptionRank(opt) !== null) score += 3;
      if (el.getAttribute('role') === 'menuitemradio') score += 2;
    }
    if (score > bestScore) {
      bestScore = score;
      bestGroup = group;
    }
  }
  return bestGroup;
}

function getVisibleThinkingOptionElements(
  primaryMenuRoot: HTMLElement | null,
  modelEls: HTMLElement[],
  triggerEl: HTMLElement | null,
): HTMLElement[] {
  const raw = Array.from(document.querySelectorAll<HTMLElement>(THINKING_OPTION_SELECTOR));
  return filterThinkingOptionElements(raw, primaryMenuRoot, modelEls, triggerEl);
}

export function parseThinkingOption(el: HTMLElement): BridgeThinkingOption {
  const id = el.getAttribute('data-test-id') || el.getAttribute('data-testid') || undefined;
  const selected =
    el.getAttribute('aria-checked') === 'true' ||
    el.getAttribute('aria-selected') === 'true' ||
    hasCheckIcon(el);
  const disabled = isElementDisabled(el);

  const candidates = extractCleanSegments(el).filter(
    (seg) => !PROMO_BADGE_TOKENS.has(seg.toLowerCase()),
  );
  const name =
    candidates[0] ||
    (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim() ||
    id ||
    'Unknown';
  const description = candidates.slice(1).join(' ').trim() || undefined;

  return {
    ...(id ? { id } : {}),
    name,
    ...(description ? { description } : {}),
    selected,
    disabled,
  };
}

export function parseModelOption(el: HTMLElement, currentModel?: string): BridgeModelOption {
  const id = el.getAttribute('data-test-id') || el.getAttribute('data-testid') || undefined;
  const selected =
    el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-selected') === 'true';
  const disabled = isElementDisabled(el);

  const rawSegments = extractCleanSegments(el);
  const candidates = rawSegments.filter((seg) => !PROMO_BADGE_TOKENS.has(seg.toLowerCase()));

  let name = '';
  let nameIndex = -1;

  if (candidates.length === 0) {
    name = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim() || id || 'Unknown';
  } else if (selected && currentModel) {
    const matchIdx = candidates.findIndex(
      (seg) => seg.toLowerCase() === currentModel.toLowerCase(),
    );
    if (matchIdx >= 0) {
      nameIndex = matchIdx;
      name = candidates[matchIdx];
    }
  }

  if (!name && candidates.length >= 2) {
    const firstHasCjk = /[\u4e00-\u9fff]/.test(candidates[0]);
    if (firstHasCjk) {
      const latinIdx = candidates.findIndex(
        (seg, idx) => idx > 0 && /^[A-Za-z0-9 ._-]+$/.test(seg),
      );
      if (latinIdx >= 0) {
        nameIndex = latinIdx;
        name = candidates[latinIdx];
      }
    }
    if (!name) {
      const last = candidates[candidates.length - 1];
      if (candidates[0].includes(' ') && last.length <= 24 && !last.includes(' ')) {
        nameIndex = candidates.length - 1;
        name = last;
      }
    }
  }

  if (!name) {
    nameIndex = 0;
    name = candidates[0];
  }

  const descParts = candidates.filter((_, idx) => idx !== nameIndex);
  const description = descParts.join(' ').trim() || undefined;

  return {
    ...(id ? { id } : {}),
    name,
    ...(description ? { description } : {}),
    selected,
    disabled,
  };
}

export class GeminiModelMenu {
  private getModelMenuButton(): HTMLElement | null {
    const candidates = document.querySelectorAll(MODEL_MENU_BUTTON_SELECTOR);
    for (const el of candidates) {
      if (isVisible(el)) return el;
    }
    return null;
  }

  getCurrentModelAndThinking(
    knownModels?: BridgeModelOption[],
    knownLevels?: BridgeThinkingOption[],
  ): { model?: string; thinkingLevel?: string } {
    const btn = this.getModelMenuButton();
    if (!btn) return {};
    let rawLabel = '';
    const aria = (btn.getAttribute('aria-label') ?? '').trim();
    if (aria) {
      const colonIdx = Math.max(aria.lastIndexOf('：'), aria.lastIndexOf(':'));
      if (colonIdx >= 0) {
        rawLabel = aria.slice(colonIdx + 1).trim();
      }
    }
    if (!rawLabel) {
      rawLabel = extractCleanSegments(btn).join(' ').trim();
    }
    if (!rawLabel) return {};
    const parsed = splitModelAndThinkingLabel(rawLabel, knownModels, knownLevels);
    return {
      ...(parsed.model ? { model: parsed.model } : {}),
      ...(parsed.thinkingLevel ? { thinkingLevel: parsed.thinkingLevel } : {}),
    };
  }

  getCurrentModel(): string | undefined {
    return this.getCurrentModelAndThinking().model;
  }

  readVisibleModelOptions(): BridgeModelOption[] {
    const currentModel = this.getCurrentModel();
    return getVisibleModelOptionElements().map((el) => parseModelOption(el, currentModel));
  }

  readVisibleThinkingLevel(): string | undefined {
    const modelEls = getVisibleModelOptionElements();
    if (modelEls.length === 0) return undefined;
    const primaryMenuRoot = findPrimaryModelMenuRoot(modelEls);
    const triggerEl = findThinkingTriggerElement(primaryMenuRoot, modelEls);
    if (!triggerEl) return undefined;
    return parseThinkingTriggerCurrentValue(triggerEl);
  }

  readVisibleThinkingOptions(): BridgeThinkingOption[] {
    const modelEls = getVisibleModelOptionElements();
    const primaryMenuRoot = findPrimaryModelMenuRoot(modelEls);
    const triggerEl = findThinkingTriggerElement(primaryMenuRoot, modelEls);
    return getVisibleThinkingOptionElements(primaryMenuRoot, modelEls, triggerEl).map((el) =>
      parseThinkingOption(el),
    );
  }

  private async openModelMenu(): Promise<{
    btn: HTMLElement | null;
    elements: HTMLElement[];
    openedByUs: boolean;
  }> {
    const existing = getVisibleModelOptionElements();
    if (existing.length > 0) {
      return { btn: this.getModelMenuButton(), elements: existing, openedByUs: false };
    }
    const btn = this.getModelMenuButton();
    if (!btn) {
      return { btn: null, elements: [], openedByUs: false };
    }
    btn.click();
    const deadline = Date.now() + 1200;
    while (Date.now() < deadline) {
      await sleep(80);
      const els = getVisibleModelOptionElements();
      if (els.length > 0) {
        return { btn, elements: els, openedByUs: true };
      }
    }
    return { btn, elements: getVisibleModelOptionElements(), openedByUs: true };
  }

  private async openThinkingSubmenu(
    primaryMenuRoot: HTMLElement | null,
    modelEls: HTMLElement[],
    triggerEl: HTMLElement,
  ): Promise<{ elements: HTMLElement[]; openedByUs: boolean }> {
    const existing = getVisibleThinkingOptionElements(primaryMenuRoot, modelEls, triggerEl);
    if (existing.length > 0) {
      return { elements: existing, openedByUs: false };
    }

    const pollUntilVisible = async (timeoutMs: number): Promise<HTMLElement[]> => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        await sleep(80);
        const els = getVisibleThinkingOptionElements(primaryMenuRoot, modelEls, triggerEl);
        if (els.length > 0) return els;
      }
      return getVisibleThinkingOptionElements(primaryMenuRoot, modelEls, triggerEl);
    };

    // 1. Hover trigger (cascading submenu often opens on hover).
    try {
      triggerEl.dispatchEvent(new PointerEvent('pointerenter', { bubbles: false }));
    } catch {
      // Ignore if PointerEvent is unavailable.
    }
    triggerEl.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }));
    triggerEl.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    let els = await pollUntilVisible(240);
    if (els.length > 0) return { elements: els, openedByUs: true };

    // 2. Click trigger fallback.
    triggerEl.click();
    els = await pollUntilVisible(640);
    if (els.length > 0) return { elements: els, openedByUs: true };

    // 3. Keyboard ArrowRight fallback.
    triggerEl.focus();
    triggerEl.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', bubbles: true }),
    );
    els = await pollUntilVisible(400);
    return { elements: els, openedByUs: true };
  }

  private async closeModelMenu(btn: HTMLElement | null): Promise<void> {
    const escInit: KeyboardEventInit = { key: 'Escape', code: 'Escape', bubbles: true };
    const isAnyMenuOpen = (): boolean => {
      const modelEls = getVisibleModelOptionElements();
      if (modelEls.length > 0) return true;
      const thinkingEls = getVisibleThinkingOptionElements(null, modelEls, null);
      if (thinkingEls.length > 0) return true;
      const panels = document.querySelectorAll<HTMLElement>(MENU_PANEL_SELECTOR);
      for (const panel of panels) {
        if (isVisible(panel) && !panel.closest('#gemini-mcp-root')) return true;
      }
      return false;
    };

    for (let attempt = 0; attempt < 4; attempt++) {
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.dispatchEvent(new KeyboardEvent('keydown', escInit));
      }
      document.dispatchEvent(new KeyboardEvent('keydown', escInit));
      await sleep(120);
      if (!isAnyMenuOpen()) {
        await sleep(120);
        return;
      }
    }

    if (isAnyMenuOpen() && btn && isVisible(btn)) {
      btn.click();
      await sleep(160);
    }
  }

  async listModels(): Promise<{
    currentModel?: string;
    availableModels: BridgeModelOption[];
    currentThinkingLevel?: string;
    availableThinkingLevels?: BridgeThinkingOption[];
  }> {
    const beforeCurrent = this.getCurrentModel();
    const { btn, elements, openedByUs } = await this.openModelMenu();
    const availableModels = elements.map((el) => parseModelOption(el, beforeCurrent));

    let currentThinkingLevel: string | undefined;
    let availableThinkingLevels: BridgeThinkingOption[] | undefined;

    if (elements.length > 0) {
      const primaryMenuRoot = findPrimaryModelMenuRoot(elements);
      const triggerEl = findThinkingTriggerElement(primaryMenuRoot, elements);
      if (triggerEl) {
        currentThinkingLevel = parseThinkingTriggerCurrentValue(triggerEl);
        if (!isElementDisabled(triggerEl)) {
          const submenu = await this.openThinkingSubmenu(primaryMenuRoot, elements, triggerEl);
          if (submenu.elements.length > 0) {
            availableThinkingLevels = submenu.elements.map((el) => parseThinkingOption(el));
            const selectedOpt = availableThinkingLevels.find((opt) => opt.selected);
            if (selectedOpt) {
              currentThinkingLevel = selectedOpt.name;
            }
          }
        }
      }
    }

    if (openedByUs) {
      await this.closeModelMenu(btn);
    }
    return {
      currentModel: this.getCurrentModel() || beforeCurrent,
      availableModels,
      ...(currentThinkingLevel ? { currentThinkingLevel } : {}),
      ...(availableThinkingLevels !== undefined ? { availableThinkingLevels } : {}),
    };
  }

  async selectThinkingLevel(target: string): Promise<ThinkingSelectResult> {
    const normalized = target.trim();
    if (!normalized) {
      return { ok: true, supported: true, switched: false, exact: true };
    }

    const { btn, elements, openedByUs } = await this.openModelMenu();
    if (elements.length === 0) {
      if (openedByUs) await this.closeModelMenu(btn);
      return {
        ok: true,
        supported: false,
        switched: false,
        exact: false,
        warning: '未找到模型菜单，已使用默认思考等级继续提问',
      };
    }

    const primaryMenuRoot = findPrimaryModelMenuRoot(elements);
    const triggerEl = findThinkingTriggerElement(primaryMenuRoot, elements);
    if (!triggerEl || isElementDisabled(triggerEl)) {
      await this.closeModelMenu(btn);
      const modelLabel = this.getCurrentModel() || '当前模型';
      return {
        ok: true,
        supported: false,
        switched: false,
        exact: false,
        warning: `当前模型「${modelLabel}」不支持调整思考等级，已使用默认设置继续提问`,
      };
    }

    const beforeLevel = parseThinkingTriggerCurrentValue(triggerEl);
    const submenu = await this.openThinkingSubmenu(primaryMenuRoot, elements, triggerEl);
    if (submenu.elements.length === 0) {
      await this.closeModelMenu(btn);
      return {
        ok: true,
        supported: false,
        switched: false,
        exact: false,
        ...(beforeLevel ? { currentThinkingLevel: beforeLevel } : {}),
        warning: '未能展开思考等级菜单，已使用默认设置继续提问',
      };
    }

    const availableThinkingLevels = submenu.elements.map((el) => parseThinkingOption(el));
    const resolution = resolveThinkingLevelSelection(normalized, availableThinkingLevels);
    if (!resolution.matched || resolution.matchedIndex < 0) {
      await this.closeModelMenu(btn);
      const fallbackLevel =
        beforeLevel || availableThinkingLevels.find((opt) => opt.selected)?.name;
      return {
        ok: true,
        supported: true,
        switched: false,
        exact: false,
        ...(fallbackLevel ? { currentThinkingLevel: fallbackLevel } : {}),
        availableThinkingLevels,
        warning: `请求思考等级「${normalized}」未匹配（${resolution.reason || '无可用选项'}），已保持当前设置继续提问`,
      };
    }

    const warning = !resolution.exact
      ? resolution.downgraded
        ? `请求思考等级「${normalized}」当前不可用，已自动降级为「${resolution.matched.name}」继续提问`
        : `请求思考等级「${normalized}」当前不可用，已自动调整为「${resolution.matched.name}」继续提问`
      : undefined;

    if (resolution.matched.selected) {
      await this.closeModelMenu(btn);
      return {
        ok: true,
        supported: true,
        switched: false,
        exact: resolution.exact,
        currentThinkingLevel: resolution.matched.name,
        availableThinkingLevels,
        ...(warning ? { warning } : {}),
      };
    }

    submenu.elements[resolution.matchedIndex].click();
    const deadline = Date.now() + 1500;
    while (Date.now() < deadline) {
      await sleep(100);
      const remaining = getVisibleThinkingOptionElements(primaryMenuRoot, elements, triggerEl);
      if (remaining.length === 0) break;
    }

    if (getVisibleModelOptionElements().length > 0) {
      await this.closeModelMenu(btn);
    }

    const updatedLevels = availableThinkingLevels.map((opt, idx) => ({
      ...opt,
      selected: idx === resolution.matchedIndex,
    }));
    return {
      ok: true,
      supported: true,
      switched: true,
      exact: resolution.exact,
      currentThinkingLevel: resolution.matched.name,
      availableThinkingLevels: updatedLevels,
      ...(warning ? { warning } : {}),
    };
  }

  async selectModel(target: string): Promise<ModelSelectResult> {
    const normalized = target.trim();
    const beforeCurrent = this.getCurrentModel();
    if (!normalized) {
      return { ok: true, switched: false, currentModel: beforeCurrent };
    }
    const lowerTarget = normalized.toLowerCase();
    if (beforeCurrent && beforeCurrent.toLowerCase() === lowerTarget) {
      return { ok: true, switched: false, currentModel: beforeCurrent };
    }

    const { btn, elements, openedByUs } = await this.openModelMenu();
    if (elements.length === 0) {
      if (openedByUs) await this.closeModelMenu(btn);
      return {
        ok: false,
        switched: false,
        currentModel: beforeCurrent,
        reason: '未找到模型菜单',
      };
    }

    const availableModels = elements.map((el) => parseModelOption(el, beforeCurrent));
    const findIndex = (): number => {
      let idx = availableModels.findIndex((opt) => opt.id?.toLowerCase() === lowerTarget);
      if (idx >= 0) return idx;
      idx = availableModels.findIndex((opt) => opt.name.toLowerCase() === lowerTarget);
      if (idx >= 0) return idx;
      idx = availableModels.findIndex((opt) => {
        const lowerName = opt.name.toLowerCase();
        return lowerName.includes(lowerTarget) || lowerTarget.includes(lowerName);
      });
      if (idx >= 0) return idx;
      return availableModels.findIndex((opt) =>
        Boolean(opt.description && opt.description.toLowerCase().includes(lowerTarget)),
      );
    };

    const matchIdx = findIndex();
    if (matchIdx < 0) {
      await this.closeModelMenu(btn);
      return {
        ok: false,
        switched: false,
        currentModel: this.getCurrentModel() || beforeCurrent,
        availableModels,
        reason: '未找到匹配的模型',
      };
    }

    const matchedOpt = availableModels[matchIdx];
    const matchedEl = elements[matchIdx];
    if (matchedOpt.selected) {
      await this.closeModelMenu(btn);
      return {
        ok: true,
        switched: false,
        currentModel: this.getCurrentModel() || matchedOpt.name,
        availableModels,
      };
    }
    if (matchedOpt.disabled) {
      await this.closeModelMenu(btn);
      return {
        ok: false,
        switched: false,
        currentModel: this.getCurrentModel() || beforeCurrent,
        availableModels,
        reason: '目标模型当前不可用',
      };
    }

    matchedEl.click();
    const deadline = Date.now() + 1500;
    while (Date.now() < deadline) {
      await sleep(100);
      const nowCurrent = this.getCurrentModel();
      const menuClosed = getVisibleModelOptionElements().length === 0;
      if (
        menuClosed &&
        (!beforeCurrent ||
          nowCurrent !== beforeCurrent ||
          matchedOpt.name.toLowerCase() === nowCurrent?.toLowerCase())
      ) {
        break;
      }
    }

    const finalCurrent = this.getCurrentModel() || matchedOpt.name;
    const updatedModels = availableModels.map((opt, idx) => ({
      ...opt,
      selected: idx === matchIdx,
    }));
    return {
      ok: true,
      switched: true,
      currentModel: finalCurrent,
      availableModels: updatedModels,
    };
  }
}
