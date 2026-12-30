import type { BridgeModeOption, BridgeWebToolOption } from './types.js';

export type CanonicalChatMode = 'chat' | 'task';

export interface ModeSelectionResolution {
  matched: BridgeModeOption | null;
  matchedIndex: number;
  reason?: string;
}

export type CanonicalWebTool =
  | 'google-search'
  | 'image'
  | 'video'
  | 'music'
  | 'canvas'
  | 'deep-research'
  | 'guided-learning';

export interface WebToolSelectionResolution {
  matched: BridgeWebToolOption | null;
  matchedIndex: number;
  reason?: string;
}

function normalizeText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

interface ModeRule {
  mode: CanonicalChatMode;
  aliases: Set<string>;
  pattern: RegExp;
}

const MODE_RULES: ModeRule[] = [
  {
    mode: 'chat',
    aliases: new Set([
      'chat',
      'chat mode',
      'chat-mode',
      'chat_mode',
      'conversation',
      'dialogue',
      'dialog',
      'normal',
      'default',
      '对话',
      '对话模式',
      '聊天',
      '聊天模式',
    ]),
    pattern: /(?:^|[\s_-])(?:chat|conversation|dialogue)(?:$|[\s_-])|^对话(?:模式)?$/,
  },
  {
    mode: 'task',
    aliases: new Set([
      'task',
      'tasks',
      'task mode',
      'task-mode',
      'task_mode',
      'agent',
      'agent mode',
      'mission',
      '任务',
      '任务模式',
    ]),
    pattern: /(?:^|[\s_-])(?:tasks?|agent)(?:$|[\s_-])|^任务(?:模式)?$/,
  },
];

export function classifyChatMode(text: string): CanonicalChatMode | null {
  const norm = normalizeText(text);
  if (!norm) return null;
  for (const rule of MODE_RULES) {
    if (rule.aliases.has(norm)) return rule.mode;
  }
  for (const rule of MODE_RULES) {
    if (rule.pattern.test(norm)) return rule.mode;
  }
  return null;
}

export function resolveModeSelection(
  target: string,
  options: BridgeModeOption[],
): ModeSelectionResolution {
  const trimmed = target.trim();
  if (!trimmed || options.length === 0) {
    return { matched: null, matchedIndex: -1, reason: '没有可用的模式选项' };
  }

  const enabled = options
    .map((option, index) => ({ option, index }))
    .filter((item) => !item.option.disabled);

  if (enabled.length === 0) {
    return { matched: null, matchedIndex: -1, reason: '当前没有可切换的模式选项' };
  }

  const normTarget = normalizeText(trimmed);

  // 1. Direct id or name exact match.
  const exactId = enabled.find(
    (item) => item.option.id && normalizeText(item.option.id) === normTarget,
  );
  if (exactId) {
    return { matched: exactId.option, matchedIndex: exactId.index };
  }

  const exactName = enabled.find((item) => normalizeText(item.option.name) === normTarget);
  if (exactName) {
    return { matched: exactName.option, matchedIndex: exactName.index };
  }

  // 2. Canonical chat/task alias match.
  const canonical = classifyChatMode(trimmed);
  if (canonical) {
    const byCanonical = enabled.find((item) => {
      if (classifyChatMode(item.option.name) === canonical) return true;
      if (item.option.id && classifyChatMode(item.option.id) === canonical) return true;
      return false;
    });
    if (byCanonical) {
      return { matched: byCanonical.option, matchedIndex: byCanonical.index };
    }
  }

  // 3. Substring fallback.
  const sub = enabled.find((item) => {
    const name = normalizeText(item.option.name);
    return name.includes(normTarget) || normTarget.includes(name);
  });
  if (sub) {
    return { matched: sub.option, matchedIndex: sub.index };
  }

  return { matched: null, matchedIndex: -1, reason: '未找到匹配的模式' };
}

const CLEAR_WEB_TOOL_ALIASES = new Set([
  'none',
  'off',
  'clear',
  'reset',
  'default',
  '无',
  '关闭',
  '取消',
  '清除',
]);

export function isClearWebToolTarget(target: string): boolean {
  return CLEAR_WEB_TOOL_ALIASES.has(normalizeText(target));
}

const UPLOAD_ACTION_PATTERNS: RegExp[] = [
  /^上传文件$/i,
  /^upload\s*files?$/i,
  /^从云端硬盘添加$/i,
  /^add\s*from\s*(google\s*)?drive$/i,
  /^更多上传选项$/i,
  /^more\s*upload\s*options?$/i,
  /^拍照$|^拍摄照片$/i,
  /^take\s*(a\s*)?photo$/i,
  /^导入代码$|^import\s*code$/i,
  /^github$/i,
];

export function isUploadMenuActionLabel(text: string): boolean {
  const norm = normalizeText(text);
  if (!norm) return false;
  return UPLOAD_ACTION_PATTERNS.some((re) => re.test(norm));
}

const MORE_TOOLS_EXPANDER_PATTERNS: RegExp[] = [
  /^更多工具$/,
  /^more\s*tools$/i,
  /^显示更多工具$/,
  /^show\s*more\s*tools$/i,
];

export function isMoreToolsExpanderLabel(text: string): boolean {
  const norm = normalizeText(text);
  if (!norm) return false;
  return MORE_TOOLS_EXPANDER_PATTERNS.some((re) => re.test(norm));
}

interface WebToolRule {
  tool: CanonicalWebTool;
  aliases: Set<string>;
  pattern: RegExp;
}

const WEB_TOOL_RULES: WebToolRule[] = [
  {
    tool: 'deep-research',
    aliases: new Set([
      'deep-research',
      'deep_research',
      'deep research',
      'deepresearch',
      'research',
      '深度研究',
      '深度调研',
    ]),
    pattern: /deep[\s_-]*research|深度研究|深度调研/i,
  },
  {
    tool: 'canvas',
    aliases: new Set(['canvas', '画布']),
    pattern: /(?:^|[\s_-])canvas(?:$|[\s_-])|画布/i,
  },
  {
    tool: 'google-search',
    aliases: new Set([
      'google-search',
      'google_search',
      'google search',
      'search',
      'web-search',
      'web_search',
      'web search',
      '在 google 上搜索',
      '在google上搜索',
      'google 搜索',
      'google搜索',
      '谷歌搜索',
      '联网搜索',
    ]),
    pattern: /google[\s_-]*search|search\s+on\s+google|在\s*google\s*上搜索|谷歌搜索|联网搜索/i,
  },
  {
    tool: 'image',
    aliases: new Set([
      'image',
      'images',
      'create-image',
      'create_image',
      'create image',
      'generate-image',
      'generate_image',
      'generate image',
      'imagen',
      '生成图片',
      '创作图片',
      '图像生成',
      '画图',
    ]),
    pattern: /(?:create|generate)[\s_-]*images?|生成图片|创作图片|图像生成/i,
  },
  {
    tool: 'video',
    aliases: new Set([
      'video',
      'videos',
      'create-video',
      'create_video',
      'create video',
      'generate-video',
      'generate_video',
      'generate video',
      'veo',
      '创作视频',
      '生成视频',
      '视频生成',
    ]),
    pattern: /(?:create|generate)[\s_-]*videos?|创作视频|生成视频|视频生成/i,
  },
  {
    tool: 'music',
    aliases: new Set([
      'music',
      'create-music',
      'create_music',
      'create music',
      'generate-music',
      'generate_music',
      'generate music',
      'lyria',
      '创作音乐',
      '生成音乐',
      '音乐生成',
    ]),
    pattern: /(?:create|generate)[\s_-]*music|创作音乐|生成音乐|音乐生成/i,
  },
  {
    tool: 'guided-learning',
    aliases: new Set([
      'guided-learning',
      'guided_learning',
      'guided learning',
      'learning',
      'study',
      'tutor',
      '学习辅导',
      '辅导学习',
    ]),
    pattern: /guided[\s_-]*learning|学习辅导|辅导学习/i,
  },
];

export function classifyWebTool(text: string): CanonicalWebTool | null {
  const norm = normalizeText(text);
  if (!norm) return null;
  for (const rule of WEB_TOOL_RULES) {
    if (rule.aliases.has(norm)) return rule.tool;
  }
  for (const rule of WEB_TOOL_RULES) {
    if (rule.pattern.test(norm)) return rule.tool;
  }
  return null;
}

export function resolveWebToolSelection(
  target: string,
  options: BridgeWebToolOption[],
): WebToolSelectionResolution {
  const trimmed = target.trim();
  if (!trimmed || options.length === 0) {
    return { matched: null, matchedIndex: -1, reason: '没有可用的网页工具选项' };
  }

  const enabled = options
    .map((option, index) => ({ option, index }))
    .filter((item) => !item.option.disabled);

  if (enabled.length === 0) {
    return { matched: null, matchedIndex: -1, reason: '当前没有可启用的网页工具' };
  }

  const normTarget = normalizeText(trimmed);

  // 1. Exact id or name match (allowed for both regular tools and explicitly named toggles).
  const exactId = enabled.find(
    (item) => item.option.id && normalizeText(item.option.id) === normTarget,
  );
  if (exactId) {
    return { matched: exactId.option, matchedIndex: exactId.index };
  }

  const exactName = enabled.find((item) => normalizeText(item.option.name) === normTarget);
  if (exactName) {
    return { matched: exactName.option, matchedIndex: exactName.index };
  }

  // Subsequent fuzzy / canonical matching skips persistent preference toggles (e.g. Personalization Labs).
  const toolCandidates = enabled.filter((item) => item.option.kind !== 'toggle');

  // 2. Canonical tool alias match.
  const canonical = classifyWebTool(trimmed);
  if (canonical) {
    const byCanonical = toolCandidates.find((item) => {
      if (classifyWebTool(item.option.name) === canonical) return true;
      if (item.option.id && classifyWebTool(item.option.id) === canonical) return true;
      if (item.option.description && classifyWebTool(item.option.description) === canonical) {
        return true;
      }
      return false;
    });
    if (byCanonical) {
      return { matched: byCanonical.option, matchedIndex: byCanonical.index };
    }
  }

  // 3. Substring fallback on name / description among non-toggle tools.
  const sub = toolCandidates.find((item) => {
    const name = normalizeText(item.option.name);
    if (name.includes(normTarget) || normTarget.includes(name)) return true;
    if (item.option.description) {
      return normalizeText(item.option.description).includes(normTarget);
    }
    return false;
  });
  if (sub) {
    return { matched: sub.option, matchedIndex: sub.index };
  }

  return { matched: null, matchedIndex: -1, reason: '未找到匹配的网页工具' };
}
