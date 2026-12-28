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
    timeoutMs?: number;
  }): Promise<BridgeJobResult>;
  newChat(timeoutMs?: number): Promise<BridgeJobResult>;
}

export const BRIDGE_TOOLS = [
  {
    name: 'gemini_web_status',
    description:
      'Check whether a Gemini Web browser tab (gemini.google.com) is currently connected and report currentModel, availableModels, currentThinkingLevel, and availableThinkingLevels.',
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
            'If true, inspect the live Gemini Web model menu (and thinking level submenu) to refresh availableModels and availableThinkingLevels before returning status.',
          default: false,
        },
      },
    },
  },
  {
    name: 'gemini_web_ask',
    description:
      'Send a prompt to the connected Gemini Web browser tab (using your existing web subscription/quota) and return its complete Markdown response.',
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
        timeoutSec: {
          type: 'number',
          description: 'Maximum seconds to wait for Gemini Web to finish responding (default: 180).',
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

export function createMcpServerFromBackend(backend: BridgeToolBackend): Server {
  const server = new Server(
    { name: 'gemini-web', version: '0.1.0' },
    { capabilities: { tools: {} } },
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
      const timeoutSec =
        typeof args.timeoutSec === 'number' && args.timeoutSec > 0 ? args.timeoutSec : 180;
      const result = await backend.ask({
        prompt,
        newChat,
        ...(model ? { model } : {}),
        ...(thinkingLevel ? { thinkingLevel } : {}),
        timeoutMs: Math.min(timeoutSec, 600) * 1000,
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
