import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import type { BridgeJobResult, BridgeStatus } from '@gemini-mcp/shared';
import type { BridgeManager } from './bridge-manager.js';

export interface BridgeToolBackend {
  getStatus(options?: { refreshModels?: boolean }): Promise<BridgeStatus>;
  ask(options: {
    prompt: string;
    newChat?: boolean;
    model?: string;
    thinkingLevel?: string;
    mode?: string;
    webTool?: string;
    files?: string[];
    timeoutMs?: number;
  }): Promise<BridgeJobResult>;
  newChat(timeoutMs?: number): Promise<BridgeJobResult>;
}

export const BRIDGE_TOOLS = [
  {
    name: 'gemini_web_status',
    description:
      'Fast, read-only local health check (<100ms). Call first at /plan, multi-file design, pre-finish diff review, or debugging gates to check whether Gemini Web is connected/idle and report currentModel, availableModels, currentThinkingLevel, availableThinkingLevels, currentMode, availableModes, activeWebTool, and availableWebTools.',
    annotations: {
      title: 'Check Gemini Web Bridge Status',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: 'object',
      properties: {
        refreshModels: {
          type: 'boolean',
          description:
            'If true, inspect the live Gemini Web model menu, thinking level submenu, chat/task mode switcher, and + web tools menu to refresh all available options before returning status.',
          default: false,
        },
      },
    },
  },
  {
    name: 'gemini_web_ask',
    description:
      'Send a prompt (with optional local file attachments, chat/task mode, model, thinking level, and + menu web tool) to the connected Gemini Web browser tab and return its complete Markdown response.',
    annotations: {
      title: 'Ask Gemini Web',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
    inputSchema: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description: 'The prompt to send to Gemini Web.',
        },
        newChat: {
          type: 'boolean',
          description: 'If true, start a new Gemini Web conversation before sending the prompt.',
          default: false,
        },
        model: {
          type: 'string',
          description:
            'Optional model name, keyword, or option id from gemini_web_status.availableModels. Omit to use the currently selected model. Falls back to the current model if unavailable.',
        },
        thinkingLevel: {
          type: 'string',
          description:
            'Optional thinking level: "low", "medium", "high", "xhigh", "max" (highest enabled tier), or an exact option name/id from gemini_web_status.availableThinkingLevels. Automatically falls back to the closest lower enabled tier if unavailable.',
        },
        mode: {
          type: 'string',
          description:
            'Optional Gemini Web mode: "chat" (对话) or "task" (任务), or an exact option name/id from gemini_web_status.availableModes. Omit to keep the current mode.',
        },
        webTool: {
          type: 'string',
          description:
            'Optional + menu web tool: "google-search", "deep-research", "canvas", "image", "video", "music", "guided-learning", "none" (clear active tool), or an exact option name/id from gemini_web_status.availableWebTools.',
        },
        files: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Optional list of local file paths (images, PDFs, spreadsheets, logs, source files, audio/video) to attach and upload to Gemini Web before sending the prompt.',
        },
        timeoutSec: {
          type: 'number',
          description:
            'Maximum seconds to wait for Gemini Web to finish responding (default: 180; 300 for task mode or deep-research; max: 900).',
          default: 180,
        },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'gemini_web_new_chat',
    description: 'Open a fresh conversation in the connected Gemini Web browser tab.',
    annotations: {
      title: 'Start New Gemini Web Chat',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
];

export const BRIDGE_MCP_INSTRUCTIONS = [
  'Use the gemini-web MCP bridge to consult a logged-in Gemini Web browser tab as a second-opinion reviewer, multimodal analyzer, or research partner.',
  '',
  'Workflow:',
  '- Always call gemini_web_status first (use refreshModels: true once if available options are missing).',
  '- Run gemini_web_ask serially (never in parallel). Prefer gemini_web_ask({ newChat: true }) over standalone gemini_web_new_chat.',
  '- Use newChat: true for new tasks, switching to task mode, or clearing an unrelated active webTool; use newChat: false only for same-task follow-ups.',
  '- With webTool "deep-research" or "canvas", omit mode unless task mode was requested; pass webTool: "none" to clear a sticky tool chip.',
  '- If deep-research returns a plan, confirm with the user and continue with newChat: false, timeoutSec: 600, omitting webTool.',
  '- Media tools ("image", "video", "music") generate inside the browser tab and return text only; use local tools when a file deliverable is required.',
  '',
  'Safety & Fallback:',
  '- Never send secrets, .env values, API keys, tokens, cookies, passwords, or private keys in prompts or file attachments.',
  '- If connected is false or busy is true on a proactive/optional consultation, continue locally without failing; on an explicit user request, report the status.',
  '- Treat [GemBridge] prefixes as bridge notices rather than Gemini conclusions, and verify all advice locally.',
].join('\n');

export function createMcpServerFromBackend(backend: BridgeToolBackend): Server {
  const server = new Server(
    { name: 'gemini-web', version: '0.1.1' },
    { capabilities: { tools: {} }, instructions: BRIDGE_MCP_INSTRUCTIONS },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: BRIDGE_TOOLS,
  }));

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const args = (req.params.arguments ?? {}) as Record<string, unknown>;

    if (req.params.name === 'gemini_web_status') {
      const status = await backend.getStatus({ refreshModels: Boolean(args.refreshModels) });
      return {
        content: [{ type: 'text', text: JSON.stringify(status, null, 2) }],
      };
    }

    if (req.params.name === 'gemini_web_ask') {
      const prompt = typeof args.prompt === 'string' ? args.prompt : '';
      const newChat = Boolean(args.newChat);
      const model =
        typeof args.model === 'string' && args.model.trim() ? args.model.trim() : undefined;
      const thinkingLevel =
        typeof args.thinkingLevel === 'string' && args.thinkingLevel.trim()
          ? args.thinkingLevel.trim()
          : undefined;
      const mode =
        typeof args.mode === 'string' && args.mode.trim() ? args.mode.trim() : undefined;
      const webTool =
        typeof args.webTool === 'string' && args.webTool.trim() ? args.webTool.trim() : undefined;
      const files = Array.isArray(args.files)
        ? args.files
            .filter((item): item is string => typeof item === 'string')
            .map((item) => item.trim())
            .filter(Boolean)
        : undefined;
      const timeoutMs =
        typeof args.timeoutSec === 'number' && args.timeoutSec > 0
          ? Math.min(args.timeoutSec, 900) * 1000
          : undefined;
      const result = await backend.ask({
        prompt,
        newChat,
        ...(model ? { model } : {}),
        ...(thinkingLevel ? { thinkingLevel } : {}),
        ...(mode ? { mode } : {}),
        ...(webTool ? { webTool } : {}),
        ...(files && files.length > 0 ? { files } : {}),
        ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      });

      if (!result.ok) {
        return {
          isError: true,
          content: [{ type: 'text', text: result.error || 'Gemini Web request failed.' }],
        };
      }
      const reply = result.reply ?? '';
      const notices: string[] = [];
      if (result.modelWarning) {
        notices.push(`[GemBridge] ${result.modelWarning}`);
      }
      if (result.thinkingWarning) {
        notices.push(`[GemBridge] 思考等级提示：${result.thinkingWarning}`);
      }
      if (result.modeWarning) {
        notices.push(`[GemBridge] 模式提示：${result.modeWarning}`);
      }
      if (result.webToolWarning) {
        notices.push(`[GemBridge] 网页工具提示：${result.webToolWarning}`);
      }
      if (result.fileWarning) {
        notices.push(`[GemBridge] 文件上传提示：${result.fileWarning}`);
      }
      return {
        content: [
          {
            type: 'text',
            text: notices.length > 0 ? `${notices.join('\n')}\n\n${reply}` : reply,
          },
        ],
      };
    }

    if (req.params.name === 'gemini_web_new_chat') {
      const result = await backend.newChat();
      if (!result.ok) {
        return {
          isError: true,
          content: [{ type: 'text', text: result.error || 'Failed to open a new Gemini Web chat.' }],
        };
      }
      return {
        content: [{ type: 'text', text: 'Opened a new conversation in Gemini Web.' }],
      };
    }

    return {
      isError: true,
      content: [{ type: 'text', text: `Unknown tool: ${req.params.name}` }],
    };
  });

  return server;
}

export function createBridgeMcpServer(bridge: BridgeManager): Server {
  return createMcpServerFromBackend({
    getStatus: async (opts) => {
      if (opts?.refreshModels) {
        await bridge.enqueueListModels().catch(() => {});
      }
      return bridge.getStatus();
    },
    ask: (opts) => bridge.enqueueAsk(opts),
    newChat: (timeoutMs) => bridge.enqueueNewChat(timeoutMs),
  });
}
