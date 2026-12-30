import {
  classifyThinkingOptionRank,
  classifyWebTool,
  isClearWebToolTarget,
  isMoreToolsExpanderLabel,
  isUploadMenuActionLabel,
  resolveWebToolSelection,
  type BridgeWebToolOption,
} from '@gemini-mcp/shared';
import { findComposerContainer, isVisible, SEND_BUTTON_SELECTOR, sleep } from './dom-utils.js';
import { extractCleanSegments, MODEL_MENU_BUTTON_SELECTOR } from './gemini-model-menu.js';

export interface WebToolSelectResult {
  ok: boolean;
  supported: boolean;
  switched: boolean;
  activeWebTool?: string;
  availableWebTools?: BridgeWebToolOption[];
  warning?: string;
}

export interface ActiveWebToolChip {
  name: string;
  chipEl: HTMLElement;
  removeBtn: HTMLElement | null;
}

export const TOOLS_MENU_BUTTON_SELECTOR = [
  '[data-test-id*="upload-card-button" i]',
  '[data-testid*="upload-card-button" i]',
  '[data-test-id*="tools-menu" i]',
  '[data-testid*="tools-menu" i]',
  '[data-test-id*="toolbox-drawer" i]',
  '[data-testid*="toolbox-drawer" i]',
  '[data-test-id*="composer-plus" i]',
  '[data-testid*="composer-plus" i]',
  'button[aria-label*="上传文件菜单"]',
  'button[aria-label*="upload file menu" i]',
  'button[aria-label*="添加文件" i]',
  'button[aria-label*="Add files" i]',
  'button[aria-label*="工具"]',
  'button[aria-label*="Tools" i]',
].join(', ');

const MENU_ITEM_SELECTOR = [
  '[role="menu"] [role="menuitem"]',
  '[role="menu"] [role="menuitemradio"]',
  '[role="menu"] [role="menuitemcheckbox"]',
  '[role="menu"] [role="switch"]',
  '[role="menu"] button',
  '[role="listbox"] [role="option"]',
  '.mat-mdc-menu-panel button',
  '.mat-mdc-menu-panel [role="menuitem"]',
  '.cdk-overlay-pane [role="menuitem"]',
  '.cdk-overlay-pane [role="menuitemcheckbox"]',
  '.cdk-overlay-pane [role="menuitemradio"]',
  '.cdk-overlay-pane [role="switch"]',
].join(', ');

const BADGE_TOKENS = new Set(['新', 'new', 'beta', 'labs']);

const REMOVE_CHIP_LABEL_RE = /取消|移除|关闭|删除|remove|clear|deselect|close|dismiss/i;
const PLUS_ICON_LIGATURES = new Set(['add', 'add_circle', 'tune', 'page_info', 'attach_file', 'close']);
const FILE_NAME_EXT_RE = /\.[a-z0-9]{1,8}$/i;

function hasIconLigature(el: HTMLElement, names: Set<string>): boolean {
  const icons = el.querySelectorAll(
    'mat-icon, .material-symbols, .material-icons, .google-symbols, [class*="material-symbols"], [class*="material-icons"]',
  );
  for (const icon of icons) {
    const fontIcon = (icon.getAttribute('fonticon') ?? icon.getAttribute('data-mat-icon-name') ?? '')
      .trim()
      .toLowerCase();
    if (fontIcon && names.has(fontIcon)) return true;
    const text = (icon.textContent ?? '').trim().toLowerCase();
    if (text && names.has(text)) return true;
  }
  return false;
}

const PERSONALIZATION_TOGGLE_RE = /个性化智能服务|personaliz/i;

function isHardToggleControl(el: HTMLElement, name = ''): boolean {
  const role = (el.getAttribute('role') ?? '').toLowerCase();
  if (role === 'switch') {
    return true;
  }
  if (
    el.querySelector(
      '[role="switch"], [role="checkbox"], input[type="checkbox"], mat-slide-toggle',
    )
  ) {
    return true;
  }
  return Boolean(name && PERSONALIZATION_TOGGLE_RE.test(name));
}

function isCheckboxMenuItem(el: HTMLElement): boolean {
  const role = (el.getAttribute('role') ?? '').toLowerCase();
  return role === 'menuitemcheckbox' || role === 'checkbox';
}

function isOptionSelected(el: HTMLElement): boolean {
  if (
    el.getAttribute('aria-checked') === 'true' ||
    el.getAttribute('aria-selected') === 'true' ||
    el.getAttribute('aria-pressed') === 'true'
  ) {
    return true;
  }
  const nestedSwitch = el.querySelector<HTMLElement>('[role="switch"]');
  if (nestedSwitch?.getAttribute('aria-checked') === 'true') return true;
  const checkbox = el.querySelector<HTMLInputElement>('input[type="checkbox"]');
  if (checkbox?.checked) return true;
  return hasIconLigature(el, new Set(['check', 'check_small']));
}

function isOptionDisabled(el: HTMLElement): boolean {
  return (
    el.hasAttribute('disabled') ||
    el.getAttribute('aria-disabled') === 'true' ||
    hasIconLigature(el, new Set(['lock']))
  );
}

function isModelOrThinkingMenuItem(el: HTMLElement): boolean {
  const testId = `${el.getAttribute('data-test-id') ?? ''} ${el.getAttribute('data-testid') ?? ''}`.toLowerCase();
  if (
    testId.includes('bard-mode-option') ||
    testId.includes('thinking') ||
    testId.includes('reasoning') ||
    testId.includes('effort')
  ) {
    return true;
  }
  if (el.closest('[data-test-id^="bard-mode-"], [data-testid^="bard-mode-"]')) {
    return true;
  }
  return false;
}

function isThinkingOnlyMenuPanel(panel: Element | null): boolean {
  if (!panel) return false;
  if (panel.querySelector('[data-test-id^="bard-mode-option-"], [data-testid^="bard-mode-option-"]')) {
    return true;
  }
  const items = Array.from(
    panel.querySelectorAll<HTMLElement>(
      '[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"], button',
    ),
  ).filter((el) => isVisible(el));
  if (items.length === 0) return false;

  // Keep leaf items so wrapper divs do not skew the check.
  const leafItems = items.filter((el) => !items.some((other) => other !== el && el.contains(other)));
  let thinkingCount = 0;
  for (const item of leafItems) {
    const segs = extractCleanSegments(item).filter((s) => !BADGE_TOKENS.has(s.toLowerCase()));
    const name = segs[0] ?? '';
    if (!name) continue;
    if (
      isUploadMenuActionLabel(name) ||
      isMoreToolsExpanderLabel(name) ||
      classifyWebTool(name) !== null
    ) {
      return false;
    }
    const desc = segs.slice(1).join(' ').trim() || undefined;
    if (classifyThinkingOptionRank({ name, description: desc }) !== null) {
      thinkingCount += 1;
    }
  }
  return thinkingCount >= 2 && thinkingCount === leafItems.length;
}

export function findMoreToolsExpanderElement(root: ParentNode = document): HTMLElement | null {
  const raw = Array.from(root.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR)).filter((el) => {
    if (!isVisible(el)) return false;
    if (el.closest('#gemini-mcp-root')) return false;
    if (isModelOrThinkingMenuItem(el)) return false;
    const segs = extractCleanSegments(el).filter((s) => !BADGE_TOKENS.has(s.toLowerCase()));
    const name = segs[0] ?? '';
    return Boolean(name && isMoreToolsExpanderLabel(name));
  });
  const leaf = raw.filter((el) => !raw.some((other) => other !== el && el.contains(other)));
  return leaf[0] ?? null;
}

export function parseWebToolOption(el: HTMLElement): BridgeWebToolOption | null {
  if (isModelOrThinkingMenuItem(el)) return null;
  const rawSegments = extractCleanSegments(el);
  if (rawSegments.length === 0) return null;

  const nonBadge = rawSegments.filter((seg) => !BADGE_TOKENS.has(seg.toLowerCase()));
  const name = nonBadge[0] || rawSegments[0];
  if (!name) return null;

  // Exclude upload actions (上传文件, 从云端硬盘添加, 更多上传选项) and the "更多工具" expander itself.
  if (isUploadMenuActionLabel(name) || isMoreToolsExpanderLabel(name)) {
    return null;
  }

  // Skip sub-header labels or pure icon/separator text.
  const id = el.getAttribute('data-test-id') || el.getAttribute('data-testid') || undefined;
  const descParts = rawSegments.filter((seg) => seg !== name);
  const description = descParts.join(' ').trim() || undefined;
  const idLooksLikeToggle = Boolean(id && /toggle|switch|setting|pref|labs/i.test(id));
  const isKnownWebTool =
    classifyWebTool(name) !== null ||
    Boolean(id && !idLooksLikeToggle && classifyWebTool(id) !== null);
  const kind: 'tool' | 'toggle' =
    isHardToggleControl(el, name) || (isCheckboxMenuItem(el) && !isKnownWebTool)
      ? 'toggle'
      : 'tool';

  return {
    ...(id ? { id } : {}),
    name,
    ...(description ? { description } : {}),
    selected: isOptionSelected(el),
    disabled: isOptionDisabled(el),
    kind,
  };
}

export function getVisibleWebToolElements(root: ParentNode = document): HTMLElement[] {
  const raw = Array.from(root.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR)).filter((el) => {
    if (!isVisible(el)) return false;
    if (el.closest('#gemini-mcp-root')) return false;
    if (isModelOrThinkingMenuItem(el)) return false;
    const panel = el.closest('[role="menu"], [role="listbox"], .mat-mdc-menu-panel');
    if (isThinkingOnlyMenuPanel(panel)) {
      return false;
    }
    return parseWebToolOption(el) !== null;
  });

  // Keep leaf items only so wrapper + inner button do not produce duplicate entries.
  return raw.filter((el) => !raw.some((other) => other !== el && el.contains(other)));
}

export function findToolsMenuTriggerButton(
  inputEl: HTMLElement | null = null,
  root: ParentNode = document,
): HTMLElement | null {
  const composer = findComposerContainer(inputEl);

  const isValidTrigger = (el: HTMLElement): boolean => {
    if (!isVisible(el)) return false;
    if (el.closest('#gemini-mcp-root, nav, aside, [role="navigation"], [role="menu"]')) return false;
    if (el.matches(MODEL_MENU_BUTTON_SELECTOR) || el.closest(MODEL_MENU_BUTTON_SELECTOR)) return false;
    if (el.matches(SEND_BUTTON_SELECTOR) || el.closest(SEND_BUTTON_SELECTOR)) return false;
    return true;
  };

  // 1. Semantic trigger inside composer first.
  if (composer) {
    const semantic = Array.from(
      composer.querySelectorAll<HTMLElement>(TOOLS_MENU_BUTTON_SELECTOR),
    ).filter(isValidTrigger);
    if (semantic.length > 0) return semantic[0];

    // 2. Plus / tools icon button inside composer.
    const buttons = Array.from(composer.querySelectorAll<HTMLElement>('button, [role="button"]')).filter(
      isValidTrigger,
    );
    const byAria = buttons.find((btn) => {
      const aria = (btn.getAttribute('aria-label') ?? '').trim();
      return /上传|添加|工具|upload|add|tools?|attach|plus/i.test(aria) && !/发送|send|stop|停止|语音|mic/i.test(aria);
    });
    if (byAria) return byAria;

    const byIcon = buttons.find((btn) => {
      const text = extractCleanSegments(btn).join(' ');
      if (text.length > 16) return false;
      return hasIconLigature(btn, PLUS_ICON_LIGATURES);
    });
    if (byIcon) return byIcon;
  }

  // 3. Document-wide semantic selector fallback.
  const globalMatches = Array.from(
    root.querySelectorAll<HTMLElement>(TOOLS_MENU_BUTTON_SELECTOR),
  ).filter(isValidTrigger);
  return globalMatches[0] ?? null;
}

export function findActiveWebToolChip(
  inputEl: HTMLElement | null = null,
  knownTools?: BridgeWebToolOption[],
  root: ParentNode = document,
): ActiveWebToolChip | null {
  const scope: ParentNode | null = findComposerContainer(inputEl) ?? root;
  if (!scope) return null;

  const knownNames = new Set(
    (knownTools ?? [])
      .filter((t) => t.kind !== 'toggle')
      .map((t) => t.name.trim().toLowerCase()),
  );

  const candidates = Array.from(
    scope.querySelectorAll<HTMLElement>(
      [
        '[data-test-id*="tool-chip" i]',
        '[data-testid*="tool-chip" i]',
        '[data-test-id*="toolbox-drawer-item" i]',
        '[data-testid*="toolbox-drawer-item" i]',
        'button[aria-pressed="true"]',
        '[role="button"][aria-pressed="true"]',
        'button',
        '[role="button"]',
      ].join(', '),
    ),
  ).filter((el) => {
    if (!isVisible(el)) return false;
    if (el.closest('#gemini-mcp-root, nav, aside, [role="navigation"], [role="menu"], [role="listbox"]')) {
      return false;
    }
    if (el.matches(MODEL_MENU_BUTTON_SELECTOR) || el.closest(MODEL_MENU_BUTTON_SELECTOR)) return false;
    if (el.matches(SEND_BUTTON_SELECTOR) || el.closest(SEND_BUTTON_SELECTOR)) return false;
    // Skip file attachment chips (thumbnail or file extension).
    if (el.querySelector('img')) return false;
    const testId = `${el.getAttribute('data-test-id') ?? ''} ${el.getAttribute('data-testid') ?? ''}`.toLowerCase();
    if (testId.includes('file-preview') || testId.includes('attachment') || testId.includes('upload-card')) {
      return false;
    }
    return true;
  });

  for (const el of candidates) {
    const segments = extractCleanSegments(el).filter((seg) => !BADGE_TOKENS.has(seg.toLowerCase()));
    const label = segments.join(' ').trim();
    if (!label || label.length > 36 || FILE_NAME_EXT_RE.test(label)) continue;

    const matchesKnown =
      classifyWebTool(label) !== null || knownNames.has(label.toLowerCase());
    if (!matchesKnown) continue;

    const pressed =
      el.getAttribute('aria-pressed') === 'true' ||
      el.getAttribute('aria-selected') === 'true';
    const hasCloseIcon = hasIconLigature(el, new Set(['close', 'cancel']));
    const removeChild = Array.from(el.querySelectorAll<HTMLElement>('button, [role="button"]')).find(
      (child) => {
        const aria = child.getAttribute('aria-label') ?? '';
        return REMOVE_CHIP_LABEL_RE.test(aria) || hasIconLigature(child, new Set(['close', 'cancel']));
      },
    );
    const parentRemoveSibling = el.parentElement
      ? Array.from(el.parentElement.querySelectorAll<HTMLElement>('button, [role="button"]')).find(
          (child) =>
            child !== el &&
            (REMOVE_CHIP_LABEL_RE.test(child.getAttribute('aria-label') ?? '') ||
              hasIconLigature(child, new Set(['close', 'cancel']))),
        )
      : undefined;

    const ariaLabel = el.getAttribute('aria-label') ?? '';
    const isRemovableChip =
      pressed ||
      hasCloseIcon ||
      Boolean(removeChild) ||
      Boolean(parentRemoveSibling) ||
      REMOVE_CHIP_LABEL_RE.test(ariaLabel) ||
      /tool-chip|toolbox/i.test(`${el.getAttribute('data-test-id') ?? ''} ${el.getAttribute('data-testid') ?? ''}`);

    if (!isRemovableChip) continue;

    return {
      name: label,
      chipEl: el,
      removeBtn: removeChild ?? parentRemoveSibling ?? el,
    };
  }

  return null;
}

export class GeminiToolsMenu {
  readVisibleWebToolOptions(): BridgeWebToolOption[] {
    return getVisibleWebToolElements(document)
      .map((el) => parseWebToolOption(el))
      .filter((opt): opt is BridgeWebToolOption => opt !== null);
  }

  getActiveWebTool(
    inputEl: HTMLElement | null = null,
    knownTools?: BridgeWebToolOption[],
  ): string | undefined {
    const chip = findActiveWebToolChip(inputEl, knownTools, document);
    return chip?.name;
  }

  private async expandMoreToolsIfPresent(): Promise<void> {
    const expander = findMoreToolsExpanderElement(document);
    if (!expander) return;
    const beforeCount = getVisibleWebToolElements(document).length;

    // Try hover first (in case "更多工具" is a cascading submenu), then click fallback.
    try {
      expander.dispatchEvent(new PointerEvent('pointerenter', { bubbles: false }));
    } catch {
      // Ignore if PointerEvent is unavailable.
    }
    expander.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }));
    expander.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));

    const hoverDeadline = Date.now() + 260;
    while (Date.now() < hoverDeadline) {
      await sleep(70);
      if (getVisibleWebToolElements(document).length > beforeCount) return;
    }

    if (expander.isConnected && isVisible(expander)) {
      expander.click();
      const clickDeadline = Date.now() + 650;
      while (Date.now() < clickDeadline) {
        await sleep(80);
        if (
          getVisibleWebToolElements(document).length > beforeCount ||
          !findMoreToolsExpanderElement(document)
        ) {
          return;
        }
      }
    }
  }

  private async openToolsMenu(inputEl: HTMLElement | null = null): Promise<{
    btn: HTMLElement | null;
    elements: HTMLElement[];
    openedByUs: boolean;
  }> {
    const existing = getVisibleWebToolElements(document);
    if (existing.length > 0) {
      await this.expandMoreToolsIfPresent();
      return {
        btn: findToolsMenuTriggerButton(inputEl, document),
        elements: getVisibleWebToolElements(document),
        openedByUs: false,
      };
    }

    const btn = findToolsMenuTriggerButton(inputEl, document);
    if (!btn) {
      return { btn: null, elements: [], openedByUs: false };
    }

    btn.click();
    const deadline = Date.now() + 1200;
    while (Date.now() < deadline) {
      await sleep(80);
      const els = getVisibleWebToolElements(document);
      if (els.length > 0 || findMoreToolsExpanderElement(document)) {
        await this.expandMoreToolsIfPresent();
        return { btn, elements: getVisibleWebToolElements(document), openedByUs: true };
      }
    }
    return { btn, elements: getVisibleWebToolElements(document), openedByUs: true };
  }

  private isAnyPlusMenuItemVisible(): boolean {
    if (getVisibleWebToolElements(document).length > 0) return true;
    if (findMoreToolsExpanderElement(document)) return true;
    const raw = document.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR);
    for (const el of raw) {
      if (!isVisible(el) || el.closest('#gemini-mcp-root')) continue;
      const segs = extractCleanSegments(el);
      if (segs[0] && isUploadMenuActionLabel(segs[0])) return true;
    }
    return false;
  }

  private async closeToolsMenu(btn: HTMLElement | null): Promise<void> {
    const escInit: KeyboardEventInit = { key: 'Escape', code: 'Escape', bubbles: true };
    for (let attempt = 0; attempt < 4; attempt++) {
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.dispatchEvent(new KeyboardEvent('keydown', escInit));
      }
      document.dispatchEvent(new KeyboardEvent('keydown', escInit));
      await sleep(100);
      if (!this.isAnyPlusMenuItemVisible()) return;
    }
    if (this.isAnyPlusMenuItemVisible() && btn && isVisible(btn)) {
      btn.click();
      await sleep(140);
    }
  }

  async listWebTools(inputEl: HTMLElement | null = null): Promise<{
    activeWebTool?: string;
    availableWebTools: BridgeWebToolOption[];
  }> {
    const { btn, elements, openedByUs } = await this.openToolsMenu(inputEl);
    const availableWebTools = elements
      .map((el) => parseWebToolOption(el))
      .filter((opt): opt is BridgeWebToolOption => opt !== null);

    if (openedByUs) {
      await this.closeToolsMenu(btn);
    }

    const chipActive = this.getActiveWebTool(inputEl, availableWebTools);
    const menuActive = availableWebTools.find((opt) => opt.kind !== 'toggle' && opt.selected)?.name;
    const activeWebTool = chipActive || menuActive;

    return {
      ...(activeWebTool ? { activeWebTool } : {}),
      availableWebTools,
    };
  }

  async clearActiveWebTool(
    inputEl: HTMLElement | null = null,
    knownTools?: BridgeWebToolOption[],
  ): Promise<boolean> {
    const chip = findActiveWebToolChip(inputEl, knownTools, document);
    if (!chip) return false;
    (chip.removeBtn ?? chip.chipEl).click();
    const deadline = Date.now() + 1000;
    while (Date.now() < deadline) {
      await sleep(100);
      if (!findActiveWebToolChip(inputEl, knownTools, document)) {
        return true;
      }
    }
    return !findActiveWebToolChip(inputEl, knownTools, document);
  }

  async selectWebTool(
    target: string,
    inputEl: HTMLElement | null = null,
    knownTools?: BridgeWebToolOption[],
  ): Promise<WebToolSelectResult> {
    const normalized = target.trim();
    if (!normalized) {
      return {
        ok: true,
        supported: true,
        switched: false,
        activeWebTool: this.getActiveWebTool(inputEl, knownTools),
      };
    }

    // Support explicit clearing via "none" / "off" / "关闭".
    if (isClearWebToolTarget(normalized)) {
      const hadChip = Boolean(findActiveWebToolChip(inputEl, knownTools, document));
      if (!hadChip) {
        return {
          ok: true,
          supported: true,
          switched: false,
          activeWebTool: '',
        };
      }
      await this.clearActiveWebTool(inputEl, knownTools);
      return {
        ok: true,
        supported: true,
        switched: true,
        activeWebTool: '',
      };
    }

    // Check if the requested tool is already active as a chip.
    const existingChip = findActiveWebToolChip(inputEl, knownTools, document);
    if (existingChip) {
      const targetCanonical = classifyWebTool(normalized);
      const chipCanonical = classifyWebTool(existingChip.name);
      if (
        existingChip.name.toLowerCase() === normalized.toLowerCase() ||
        (targetCanonical && chipCanonical && targetCanonical === chipCanonical)
      ) {
        return {
          ok: true,
          supported: true,
          switched: false,
          activeWebTool: existingChip.name,
        };
      }
      // Clear previous different tool chip before activating a new one.
      await this.clearActiveWebTool(inputEl, knownTools);
      await sleep(120);
    }

    const { btn, elements, openedByUs } = await this.openToolsMenu(inputEl);
    if (elements.length === 0) {
      if (openedByUs) await this.closeToolsMenu(btn);
      return {
        ok: true,
        supported: false,
        switched: false,
        warning: '未找到「+」网页工具菜单，已按默认状态继续提问',
      };
    }

    const paired: Array<{ el: HTMLElement; opt: BridgeWebToolOption }> = [];
    for (const el of elements) {
      const opt = parseWebToolOption(el);
      if (opt) paired.push({ el, opt });
    }
    const availableWebTools = paired.map((p) => p.opt);
    const resolution = resolveWebToolSelection(normalized, availableWebTools);

    if (!resolution.matched || resolution.matchedIndex < 0) {
      await this.closeToolsMenu(btn);
      return {
        ok: true,
        supported: true,
        switched: false,
        availableWebTools,
        warning: `请求网页工具「${normalized}」未匹配（${resolution.reason || '无可用工具'}），已保持默认状态继续提问`,
      };
    }

    const matched = resolution.matched;
    const matchedEl = paired[resolution.matchedIndex].el;
    if (matched.selected) {
      await this.closeToolsMenu(btn);
      return {
        ok: true,
        supported: true,
        switched: false,
        activeWebTool: matched.name,
        availableWebTools,
      };
    }

    matchedEl.click();
    const deadline = Date.now() + 1500;
    while (Date.now() < deadline) {
      await sleep(100);
      const menuClosed = getVisibleWebToolElements(document).length === 0;
      const chipNow = findActiveWebToolChip(inputEl, availableWebTools, document);
      if (menuClosed && (chipNow || matched.kind === 'toggle')) {
        break;
      }
    }

    if (getVisibleWebToolElements(document).length > 0) {
      await this.closeToolsMenu(btn);
    }

    const updatedTools = availableWebTools.map((opt, idx) =>
      opt.kind === 'toggle'
        ? idx === resolution.matchedIndex
          ? { ...opt, selected: !opt.selected }
          : opt
        : { ...opt, selected: idx === resolution.matchedIndex },
    );

    const activeName =
      matched.kind === 'toggle'
        ? this.getActiveWebTool(inputEl, updatedTools)
        : this.getActiveWebTool(inputEl, updatedTools) || matched.name;

    return {
      ok: true,
      supported: true,
      switched: true,
      ...(activeName ? { activeWebTool: activeName } : {}),
      availableWebTools: updatedTools,
    };
  }
}
