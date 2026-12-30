import type {
  AggregatedTool,
  BridgeJobResult,
  BridgeModeOption,
  BridgeModelOption,
  BridgeStatus,
  BridgeThinkingOption,
  BridgeWebToolOption,
  ServerStatus,
  ToolCallRequest,
} from './types.js';

export interface HealthResponse {
  ok: boolean;
  version: string;
  uptimeMs: number;
  authRequired: boolean;
  connectedServers: number;
  totalServers: number;
  toolCount: number;
  bridgeConnected: boolean;
}

export interface StatusResponse {
  servers: ServerStatus[];
  tools: AggregatedTool[];
  updatedAt: number;
  bridge?: BridgeStatus;
  configSources?: string[];
}

export interface ToolsResponse {
  tools: AggregatedTool[];
}

export interface ReloadResponse {
  ok: boolean;
  status: StatusResponse;
}

export interface ReconnectResponse {
  ok: boolean;
  server?: ServerStatus;
  status: StatusResponse;
}

export interface BridgeFileChunkResponse {
  base64: string;
  size: number;
  offset: number;
  eof: boolean;
}

export type ExtensionRequest =
  | { type: 'PROXY_HEALTH' }
  | { type: 'PROXY_STATUS' }
  | { type: 'PROXY_CALL_TOOL'; payload: ToolCallRequest }
  | { type: 'PROXY_RELOAD' }
  | { type: 'PROXY_RECONNECT'; server: string }
  | {
      type: 'BRIDGE_POLL';
      tabId: string;
      url: string;
      title: string;
      streaming: boolean;
      hasDraft: boolean;
      currentModel?: string;
      availableModels?: BridgeModelOption[];
      currentThinkingLevel?: string;
      availableThinkingLevels?: BridgeThinkingOption[];
      currentMode?: string;
      availableModes?: BridgeModeOption[];
      activeWebTool?: string;
      availableWebTools?: BridgeWebToolOption[];
      timeoutMs?: number;
    }
  | {
      type: 'BRIDGE_GET_FILE_CHUNK';
      jobId: string;
      fileId: string;
      offset: number;
      length: number;
    }
  | { type: 'BRIDGE_PROGRESS'; jobId: string; phase: string }
  | { type: 'BRIDGE_COMPLETE'; jobId: string; result: BridgeJobResult };

export type ExtensionResponse<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: string; status?: number };

export function makeToolId(serverName: string, toolName: string): string {
  return `${serverName}__${toolName}`;
}
