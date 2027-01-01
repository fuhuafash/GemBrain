# Contributing to GemBrain

Thanks for your interest in contributing! This project stays intentionally lean and dependency-light:

- `packages/shared`: Zero runtime dependencies (types, API contracts, `mcp-call` / `mcp-result` protocol).
- `packages/proxy`: Only `@modelcontextprotocol/sdk` (local HTTP proxy, `BridgeManager`, `/mcp` Streamable HTTP endpoint, auto-launching `mcp-stdio.js`).
- `packages/extension`: Zero frontend frameworks (vanilla TypeScript, Shadow DOM, esbuild).
- `plugin/gemini-web-advisor`: Native Antigravity plugin (manifest, advisor routing rules, prompt templates skill).

## Engineering Docs

- [Architecture](docs/architecture.md): module boundaries, sequence diagrams, HTTP/SSE/`/mcp` contracts, and config sync rules.
- [Chrome Extension Guide](docs/extension-guide.md): `SiteAdapter`, DOM selectors, SPA history guard, thinking filter, and theme sync.
- [MCP Clients](docs/mcp-clients.md): Cursor / Claude Code / Windsurf stdio and HTTP `/mcp` setup.
- [Testing and Release](docs/testing-and-release.md): offline test suites, browser smoke checklist, and release checks.

## Local Development

```bash
npm install
npm run build
npm run typecheck
npm test
```

## Updating Gemini Web DOM Selectors

Gemini Web updates its DOM periodically. Selectors and page interaction helpers are split across:

- `packages/extension/src/gemini-adapter.ts` (input, stop button, new chat, and `SiteAdapter` entry points)
- `packages/extension/src/dom-utils.ts` (shared `SEND_BUTTON_SELECTORS` and visibility helpers)
- `packages/extension/src/gemini-model-menu.ts` (model and thinking-level submenu selectors and probing)
- `packages/extension/src/response-markdown.ts` (thinking/code-block filtering and Markdown extraction)

See [Chrome Extension Guide](docs/extension-guide.md) for current 2026 Gemini Web DOM notes and invariants.

If you add support for another web AI UI (e.g., Google AI Studio), implement the `SiteAdapter` interface in a new file under `packages/extension/src/` and register it in `content.ts`.

## Pull Request Checklist

- Run `npm run build`, `npm run typecheck`, and `npm test` locally.
- Do not commit local `config.json`, `.bak` files, or machine-specific paths.
- Keep `plugin/gemini-web-advisor/rules/AGENTS.md` concise (well under Antigravity's 24 KB per-file rule cap).
- Add or update unit/integration tests when changing protocol parsing, proxy routing, or config sync logic.
