export type TransportType = 'stdio' | 'streamable-http' | 'sse' | 'http';

export interface StdioServerConfig {
  type?: 'stdio';
  command: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  enabled?: boolean;
  timeoutMs?: number;
}

export interface RemoteServerConfig {
  type?: 'streamable-http' | 'sse' | 'http';
  url: string;
  headers?: Record<string, string>;
  enabled?: boolean;
  timeoutMs?: number;
}

export type McpServerConfig = StdioServerConfig | RemoteServerConfig;

export interface McpConfigFile {
  mcpServers: Record<string, McpServerConfig>;
}

export type ServerState = 'connected' | 'connecting' | 'error' | 'disabled';

export interface ServerStatus {
  name: string;
  transport: TransportType;
  state: ServerState;
  toolCount: number;
  error?: string;
  lastConnectedAt?: number;
}

export interface AggregatedTool {
  /** Globally unique tool ID: `${serverName}__${toolName}` */
  id: string;
  serverName: string;
  toolName: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface ParsedToolCall {
  id: string;
  rawTool: string;
  serverName?: string;
  toolName: string;
  arguments: Record<string, unknown>;
  rawBlock: string;
}

export interface ToolCallRequest {
  callId?: string;
  server?: string;
  tool: string;
  arguments?: Record<string, unknown>;
}

export interface ToolCallResult {
  ok: boolean;
  callId: string;
  server: string;
  tool: string;
  toolId: string;
  isError: boolean;
  content: string;
  durationMs: number;
  error?: string;
}

export interface BridgeTabInfo {
  tabId: string;
  url: string;
  title: string;
  streaming: boolean;
  hasDraft: boolean;
  lastSeenAt: number;
}

export type BridgeJobType = 'ask' | 'new_chat';

export interface BridgeJob {
  id: string;
  type: BridgeJobType;
  prompt?: string;
  newChat?: boolean;
  timeoutMs: number;
  createdAt: number;
}

export interface BridgeJobResult {
  ok: boolean;
  reply?: string;
  error?: string;
  durationMs: number;
}

export interface BridgeLastJobSummary {
  ok: boolean;
  durationMs: number;
  finishedAt: number;
  preview?: string;
}

export interface BridgeStatus {
  connected: boolean;
  activeTabs: number;
  busy: boolean;
  currentJobId?: string;
  currentPhase?: string;
  lastJobSummary?: BridgeLastJobSummary;
}
