export {
  loadConfig,
  validateConfig,
  inferTransport,
  isStdioConfig,
  getAntigravityConfigPath,
  isSelfServerEntry,
  loadMergedConfig,
  type MergedConfigOptions,
  type MergedConfigResult,
} from './config.js';
export { McpManager } from './mcp-manager.js';
export { BridgeManager } from './bridge-manager.js';
export {
  BRIDGE_TOOLS,
  createMcpServerFromBackend,
  createBridgeMcpServer,
  type BridgeToolBackend,
} from './mcp-bridge-server.js';
export { createProxyServer, type ProxyServerOptions } from './server.js';
