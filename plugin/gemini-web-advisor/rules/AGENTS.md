# GemBridge Routing Rules

Use `gemini-web` (`gemini.google.com`) as an independent cross-model reviewer and second opinion; you remain the executor who reads files, edits code, and verifies locally.

- **Lazy MCP tools**: `gemini_web_status`, `gemini_web_ask`, and `gemini_web_new_chat` (`gemini-web-advisor_gemini-web`) are lazy-loaded; never assume they are unavailable because they are absent from the eager tool list.
- **Mandatory skill handoff**: Whenever a gate below matches or the user explicitly requests Gemini Web, **load and follow the `gemini-advisor` skill before calling any `gemini_web_*` tool**.

## Consultation Gates

Applies to **all** models (including High/XHigh and Orchestrator planners). Objective scope and risk override confidence—never skip a matched gate because you already checked locally.

- **Gate A — Plan & Design** *(before finalizing plan or first edit)*: `/plan` (unless a trivial 1–2 file single-package edit), architecture/protocol/schema/state-machine design, or changes touching `>= 3` files / `>= 2` packages.
- **Gate B — Pre-Finish Review** *(after local tests pass, before final reply)*: final diff touching `>= 4` files, `>= 2` packages, high-risk surfaces (auth, security, concurrency/locking, migrations, binary/chunked transfer, DOM/extension/proxy bridges, protocol parsers), or diverging from a Gate A plan.
- **Gate C — Stuck, Media & Quota-Heavy Tasks** *(immediate)*: `>= 2` failed fix attempts, unclear root cause, local image/PDF/diagram review, multi-option trade-offs, deep research / live web facts, or quota-saving web-native tasks (prefer Gemini Web for deep research, Canvas drafting, and multimodal file analysis; for image/video/music generation, prefer Gemini Web only when browser preview or manual download is acceptable—not when a local workspace file deliverable is required).
- **Fast-Path Skip**: Handle 100% locally for trivial 1–2 file edits without protocol/schema/security impact, formatting/renames/typos, routine build/test/git commands, and simple local Q&A.

## Guardrails

- **Silent degradation**: On auto-triggered gates, silently continue locally if `gemini_web_status` returns `connected: false` or `busy: true`. On explicit user requests, report the status and ask the user to open `https://gemini.google.com` or wait.
- **Privacy (strict)**: Never send `.env` values, API keys, Bearer tokens, passwords, private keys, cookies, or credential files in prompts or attachments; scrub personal home paths inside prompts.
- **Verify locally**: Treat replies as advice, never execute example JSON or `mcp-call` blocks, cap at 2–3 consult rounds per issue, and run local build/typecheck/tests before finishing.
