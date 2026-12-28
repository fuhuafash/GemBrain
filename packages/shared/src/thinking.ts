import type { BridgeModelOption, BridgeThinkingOption } from './types.js';

export type CanonicalThinkingTier = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';

export interface ParsedModelButtonLabel {
  model: string;
  thinkingLevel?: string;
}

export type ThinkingTargetIntent =
  | { kind: 'highest' }
  | { kind: 'tier'; tier: CanonicalThinkingTier; rank: number }
  | { kind: 'raw'; raw: string };

export interface ThinkingLevelResolution {
  matched: BridgeThinkingOption | null;
  matchedIndex: number;
  exact: boolean;
  downgraded: boolean;
  reason?: string;
}

interface TierRule {
  tier: CanonicalThinkingTier;
  rank: number;
  aliases: Set<string>;
  pattern: RegExp;
}

const HIGHEST_ALIASES = new Set([
  'max',
  'maximum',
  'highest',
  'auto-max',
  '最高',
  '最高档',
  '最大',
]);

// Order matters: check xhigh before high and minimal before low.
const TIER_RULES: TierRule[] = [
  {
    tier: 'xhigh',
    rank: 4,
    aliases: new Set([
      'xhigh',
      'x-high',
      'x_high',
      'extra',
      'extra high',
      'extra-high',
      'extra_high',
      'ultra',
      '极高',
      '超高',
      '极致',
    ]),
    pattern: /(?:^|[\s_-])(?:x[-_]?high|extra(?:[-_\s]?high)?|ultra|max(?:imum)?)(?:$|[\s_-])|极高|超高|极致|最高/,
  },
  {
    tier: 'minimal',
    rank: 0,
    aliases: new Set([
      'minimal',
      'min',
      'none',
      'off',
      '极低',
      '最低',
      '无',
      '关闭',
    ]),
    pattern: /(?:^|[\s_-])(?:minimal|min|none|off)(?:$|[\s_-])|极低|最低|关闭/,
  },
  {
    tier: 'high',
    rank: 3,
    aliases: new Set([
      'high',
      'deep',
      'extended',
      '高',
      '高档',
      '深度',
      '较深',
    ]),
    pattern: /(?:^|[\s_-])(?:high|deep|extended)(?:$|[\s_-])|超级详尽|高档|较深|深度|^高$/,
  },
  {
    tier: 'medium',
    rank: 2,
    aliases: new Set([
      'medium',
      'med',
      'mid',
      'moderate',
      'balanced',
      'normal',
      'standard',
      '中',
      '中等',
      '中档',
      '适中',
      '均衡',
      '标准',
    ]),
    pattern: /(?:^|[\s_-])(?:medium|med|mid|moderate|balanced|normal|standard)(?:$|[\s_-])|深度适中|中等|中档|适中|均衡|标准|^中$/,
  },
  {
    tier: 'low',
    rank: 1,
    aliases: new Set([
      'low',
      'fast',
      'quick',
      'light',
      '低',
      '低档',
      '快速',
      '轻',
    ]),
    pattern: /(?:^|[\s_-])(?:low|fast|quick|light)(?:$|[\s_-])|快速、高效|低档|快速|^低$/,
  },
];

// Additional option-side aliases so "Max" / "最高" on Gemini Web maps to rank 4.
const OPTION_EXTRA_XHIGH_ALIASES = new Set(['max', 'maximum', 'highest', '最高', '最高档']);

function normalizeText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function classifyTextRank(text: string, allowMaxAsXhigh: boolean): number | null {
  const norm = normalizeText(text);
  if (!norm) return null;

  if (allowMaxAsXhigh && OPTION_EXTRA_XHIGH_ALIASES.has(norm)) {
    return 4;
  }

  for (const rule of TIER_RULES) {
    if (rule.aliases.has(norm)) {
      return rule.rank;
    }
  }

  // Fallback pattern checks in strict priority order: xhigh -> minimal -> medium -> high -> low.
  // Checking medium before high prevents "深度适中" from matching "深度" (high).
  const orderedPatterns: Array<{ rank: number; pattern: RegExp }> = [
    { rank: 4, pattern: TIER_RULES[0].pattern },
    { rank: 0, pattern: TIER_RULES[1].pattern },
    { rank: 2, pattern: TIER_RULES[3].pattern },
    { rank: 3, pattern: TIER_RULES[2].pattern },
    { rank: 1, pattern: TIER_RULES[4].pattern },
  ];

  for (const entry of orderedPatterns) {
    if (entry.pattern.test(norm)) {
      return entry.rank;
    }
  }

  return null;
}

export function parseThinkingTarget(target: string): ThinkingTargetIntent {
  const norm = normalizeText(target);
  if (HIGHEST_ALIASES.has(norm)) {
    return { kind: 'highest' };
  }

  for (const rule of TIER_RULES) {
    if (rule.aliases.has(norm)) {
      return { kind: 'tier', tier: rule.tier, rank: rule.rank };
    }
  }

  const fallbackRank = classifyTextRank(norm, false);
  if (fallbackRank !== null) {
    const rule = TIER_RULES.find((r) => r.rank === fallbackRank)!;
    return { kind: 'tier', tier: rule.tier, rank: rule.rank };
  }

  return { kind: 'raw', raw: norm };
}

export function classifyThinkingOptionRank(opt: BridgeThinkingOption): number | null {
  const fromName = classifyTextRank(opt.name, true);
  if (fromName !== null) return fromName;

  if (opt.id) {
    const fromId = classifyTextRank(opt.id, true);
    if (fromId !== null) return fromId;
  }

  if (opt.description) {
    const fromDesc = classifyTextRank(opt.description, true);
    if (fromDesc !== null) return fromDesc;
  }

  return null;
}

export function resolveThinkingLevelSelection(
  target: string,
  options: BridgeThinkingOption[],
): ThinkingLevelResolution {
  const trimmed = target.trim();
  if (!trimmed || options.length === 0) {
    return {
      matched: null,
      matchedIndex: -1,
      exact: false,
      downgraded: false,
      reason: '没有可用的思考等级选项',
    };
  }

  const indexed = options.map((option, index) => ({
    option,
    index,
    rank: classifyThinkingOptionRank(option),
  }));
  const enabled = indexed.filter((item) => !item.option.disabled);

  if (enabled.length === 0) {
    return {
      matched: null,
      matchedIndex: -1,
      exact: false,
      downgraded: false,
      reason: '当前没有可选择的思考等级选项',
    };
  }

  const intent = parseThinkingTarget(trimmed);

  // 1. Highest enabled tier mode (e.g. Orchestrator or unknown Antigravity thinking level).
  if (intent.kind === 'highest') {
    const ranked = enabled.filter((item) => item.rank !== null);
    let best = enabled[enabled.length - 1];
    if (ranked.length > 0) {
      best = ranked.reduce((acc, cur) => {
        const accRank = acc.rank as number;
        const curRank = cur.rank as number;
        if (curRank > accRank) return cur;
        if (curRank === accRank && cur.index > acc.index) return cur;
        return acc;
      });
    }
    return {
      matched: best.option,
      matchedIndex: best.index,
      exact: true,
      downgraded: false,
    };
  }

  // 2. Direct exact id or name match among enabled options.
  const lowerTarget = normalizeText(trimmed);
  const exactId = enabled.find((item) => item.option.id && normalizeText(item.option.id) === lowerTarget);
  if (exactId) {
    return {
      matched: exactId.option,
      matchedIndex: exactId.index,
      exact: true,
      downgraded: false,
    };
  }

  const exactName = enabled.find((item) => normalizeText(item.option.name) === lowerTarget);
  if (exactName) {
    return {
      matched: exactName.option,
      matchedIndex: exactName.index,
      exact: true,
      downgraded: false,
    };
  }

  // 3. Semantic tier matching with closest lower enabled downgrade (Option A).
  if (intent.kind === 'tier') {
    const exactRank = enabled.find((item) => item.rank === intent.rank);
    if (exactRank) {
      return {
        matched: exactRank.option,
        matchedIndex: exactRank.index,
        exact: true,
        downgraded: false,
      };
    }

    const lower = enabled.filter((item) => item.rank !== null && item.rank < intent.rank);
    if (lower.length > 0) {
      const bestLower = lower.reduce((acc, cur) => {
        const accRank = acc.rank as number;
        const curRank = cur.rank as number;
        if (curRank > accRank) return cur;
        if (curRank === accRank && cur.index > acc.index) return cur;
        return acc;
      });
      return {
        matched: bestLower.option,
        matchedIndex: bestLower.index,
        exact: false,
        downgraded: true,
        reason: `当前无「${trimmed}」档位，已降级为「${bestLower.option.name}」`,
      };
    }

    const higher = enabled.filter((item) => item.rank !== null && item.rank > intent.rank);
    if (higher.length > 0) {
      const bestHigher = higher.reduce((acc, cur) => {
        const accRank = acc.rank as number;
        const curRank = cur.rank as number;
        if (curRank < accRank) return cur;
        if (curRank === accRank && cur.index < acc.index) return cur;
        return acc;
      });
      return {
        matched: bestHigher.option,
        matchedIndex: bestHigher.index,
        exact: false,
        downgraded: false,
        reason: `当前无「${trimmed}」或更低档位，已调整为「${bestHigher.option.name}」`,
      };
    }

    // Positional fallback when all enabled options use unrecognized localized labels.
    let posIdx: number;
    if (enabled.length >= 5) {
      posIdx = Math.round((intent.rank / 4) * (enabled.length - 1));
    } else if (enabled.length === 4) {
      posIdx = intent.rank - 1;
    } else {
      posIdx = Math.round(((intent.rank - 1) / 2) * (enabled.length - 1));
    }
    posIdx = Math.min(enabled.length - 1, Math.max(0, posIdx));
    const chosen = enabled[posIdx];
    return {
      matched: chosen.option,
      matchedIndex: chosen.index,
      exact: false,
      downgraded: true,
      reason: `未能识别选项语义，已按位置选择「${chosen.option.name}」`,
    };
  }

  // 4. Raw substring fallback on name / description.
  const subMatch = enabled.find((item) => {
    const nameMatch = normalizeText(item.option.name).includes(intent.raw);
    const descMatch = item.option.description
      ? normalizeText(item.option.description).includes(intent.raw)
      : false;
    return nameMatch || descMatch;
  });
  if (subMatch) {
    return {
      matched: subMatch.option,
      matchedIndex: subMatch.index,
      exact: true,
      downgraded: false,
    };
  }

  return {
    matched: null,
    matchedIndex: -1,
    exact: false,
    downgraded: false,
    reason: '未找到匹配的思考等级',
  };
}

const BUILTIN_THINKING_SUFFIXES = [
  'extra high',
  'extra-high',
  'x-high',
  'xhigh',
  'minimal',
  'medium',
  'high',
  'low',
  '极高',
  '超高',
  '极低',
  '高',
  '中',
  '低',
];

export function splitModelAndThinkingLabel(
  rawLabel: string,
  availableModels?: BridgeModelOption[],
  availableThinkingLevels?: BridgeThinkingOption[],
): ParsedModelButtonLabel {
  const trimmed = rawLabel.trim().replace(/\s+/g, ' ');
  if (!trimmed) {
    return { model: '' };
  }

  const lowerTrimmed = trimmed.toLowerCase();
  const exactModel = availableModels?.find(
    (m) => normalizeText(m.name) === lowerTrimmed,
  );
  if (exactModel) {
    return { model: exactModel.name };
  }

  const suffixMap = new Map<string, string | undefined>();
  if (availableThinkingLevels) {
    for (const opt of availableThinkingLevels) {
      const name = opt.name.trim();
      if (!name) continue;
      const key = normalizeText(name);
      if (!suffixMap.has(key)) {
        suffixMap.set(key, name);
      }
    }
  }
  for (const builtin of BUILTIN_THINKING_SUFFIXES) {
    const key = normalizeText(builtin);
    if (!suffixMap.has(key)) {
      suffixMap.set(key, undefined);
    }
  }

  const sortedSuffixes = Array.from(suffixMap.entries()).sort(
    (a, b) => b[0].length - a[0].length,
  );

  for (const [lowerSuffix, canonicalOptionName] of sortedSuffixes) {
    const tail = ` ${lowerSuffix}`;
    if (!lowerTrimmed.endsWith(tail)) continue;
    const rawPrefix = trimmed.slice(0, trimmed.length - lowerSuffix.length - 1).trim();
    if (!rawPrefix) continue;
    const rawSuffix = trimmed.slice(trimmed.length - lowerSuffix.length);
    const matchedModel = availableModels?.find(
      (m) => normalizeText(m.name) === normalizeText(rawPrefix),
    );
    return {
      model: matchedModel ? matchedModel.name : rawPrefix,
      thinkingLevel: canonicalOptionName ?? rawSuffix,
    };
  }

  return { model: trimmed };
}

export function syncThinkingOptionSelection(
  options: BridgeThinkingOption[] | undefined,
  currentLevel?: string,
): BridgeThinkingOption[] | undefined {
  if (!options || options.length === 0 || !currentLevel?.trim()) {
    return options;
  }
  const norm = normalizeText(currentLevel);
  const matchIdx = options.findIndex(
    (opt) =>
      normalizeText(opt.name) === norm ||
      (opt.id !== undefined && normalizeText(opt.id) === norm),
  );
  if (matchIdx < 0) {
    return options;
  }
  return options.map((opt, idx) => ({
    ...opt,
    selected: idx === matchIdx,
  }));
}

export function syncModelOptionSelection(
  options: BridgeModelOption[] | undefined,
  currentModel?: string,
): BridgeModelOption[] | undefined {
  if (!options || options.length === 0 || !currentModel?.trim()) {
    return options;
  }
  const norm = normalizeText(currentModel);
  const matchIdx = options.findIndex(
    (opt) =>
      normalizeText(opt.name) === norm ||
      (opt.id !== undefined && normalizeText(opt.id) === norm),
  );
  if (matchIdx < 0) {
    return options;
  }
  return options.map((opt, idx) => ({
    ...opt,
    selected: idx === matchIdx,
  }));
}
