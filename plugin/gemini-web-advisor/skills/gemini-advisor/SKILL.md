---
name: gemini-advisor
description: >-
  Consult a logged-in Gemini Web tab via the gemini-web MCP bridge for second-opinion
  planning, adversarial code review, debugging, multimodal file analysis, or web research.
  Use when a GemBridge gate triggers or the user asks to consult Gemini Web.
---

Use the `gemini-web` MCP bridge (`gemini-web-advisor_gemini-web`) to get an independent second opinion from Gemini Web while keeping local file reading, editing, and verification in your own workspace.

## When to Use This Skill

Activate this skill when:

- Planning architecture or multi-file changes (`/plan`, `>= 3` files, cross-package, or schema/protocol design)
- Performing pre-finish adversarial review (`>= 4` files, `>= 2` packages, high-risk surfaces, or plan divergence)
- Stuck debugging (`>= 2` failed attempts, unclear root cause) or weighing multi-option trade-offs
- Inspecting local screenshots, UI mockups, PDFs, spreadsheets, or running live/deep web research
- Offloading quota-heavy web-native tasks (`Deep Research`, `Canvas`, multimodal analysis, or browser-preview image/video/music generation when no local workspace file output is needed)
- The user explicitly asks to consult Gemini Web or follow up on an active GemBridge thread

## How to Consult Gemini Web

### Step 1: Preflight Status Check

Always call `gemini_web_status` before `gemini_web_ask` or `gemini_web_new_chat`.

- If `availableModels` or required mode/tool lists are missing, call `gemini_web_status({ refreshModels: true })` once.
- If `connected: false`: silently continue locally on auto-triggered gates; on explicit user requests, ask the user to open `https://gemini.google.com` with GemBridge enabled.
- If `busy: true`: silently continue locally on auto-triggered gates; on explicit user requests, inform the user and re-check once before waiting.

### Step 2: Select Parameters

Pick parameters from the scenario table below (user overrides always take precedence):

| Scenario | `newChat` | `mode` / `webTool` | `timeoutSec` | Specific Question Focus |
| :--- | :--- | :--- | :--- | :--- |
| Plan / Architecture | `true` | `task` (complex) or `chat` | `180` (`chat`) / `300`–`600` (`task`) | Conflicts, missing invariants, race conditions, minimal plan & tests |
| Pre-Finish Review | `true` | `chat` | `180` | Concrete bugs, contract mismatches, edge cases, regressions by severity |
| Stuck Debugging | `true` | `chat` | `180` | Root cause, smallest safe fix, regression test |
| Trade-off Analysis | `true` | `chat` or `task` (`google-search` if live facts needed) | `180` / `300`–`600` | Compare options against constraints, recommend one executable design |
| Visual / File Review | `true` | `chat` (attach via `files`) | `180` | Concrete findings, discrepancies, or recommended fixes from attachments |
| Deep Research / Canvas | `true` | `deep-research` or `canvas` (omit `mode`) | `300`–`600` | Multi-source synthesis with trade-offs/citations, or editable long draft |
| Media Generation (Preview) | `true` | `image`, `video`, or `music` (omit `mode`) | `180`–`300` | Generate media in the browser tab; use only when no local file output is needed |
| Same-Thread Follow-up | `false` | omit (`webTool: "none"` to clear sticky chip) | `120`–`180` (`600` for Deep Research run) | Smallest next change given implemented diff and observed discrepancy |

Align model, thinking, mode, and web-tool options against the status response:

- **`model`**: user-named first; otherwise match your active model (or Orchestrator planner) against `availableModels` by `name`/`id` (unique keyword ok). If ambiguous, list `availableModels` and ask the user.
- **`thinkingLevel`**: user-requested or active tier (`low`, `medium`, `high`, `xhigh`); use `"max"` in Orchestrator mode or when unknown. The bridge auto-downgrades unavailable tiers.
- **Precedence & sticky chips**: With `deep-research` or `canvas`, omit `mode` (or keep `chat`) unless the user explicitly requested `task`. Check `activeWebTool`; pass `webTool: "none"` (or use `newChat: true`) when clearing an unwanted active chip. On `newChat: false` follow-ups, omit `mode` and `webTool` unless switching or clearing them.
- **Media output boundary**: GemBridge returns Markdown text only—generated images, video, and music stay in the Gemini Web tab for browser preview or manual download. Use local tools when a generated file must be written directly into the workspace.

### Step 3: Craft Prompt and Call `gemini_web_ask`

Inspect local files first—ground every prompt in real local excerpts and list missing context explicitly. Use this unified 4-section structure:

````markdown
## Goal
<objective, expected behavior, or decision to make>

## Relevant Context
<stack, redacted errors/diffs, prior attempts, or attached files & focus>

## Constraints
<boundaries, invariants, compatibility limits, focus areas>

## Specific Question
<concise structured ask matching the scenario table above>
````

- **Inline vs. `files`**: Keep short snippets (`<= ~200` lines) inline in `prompt` (for large diffs, summarize boilerplate and include only contract/high-risk hunks). Pass real absolute paths in `files` for images, PDFs, spreadsheets, audio/video, or long source/log files where full context matters.
- **Serial & scoped**: Run at most one `gemini_web_ask` at a time (never parallelize). Prefer `gemini_web_ask({ newChat: true })` over standalone `gemini_web_new_chat`.

### Step 4: Handle Notices, Errors, and Local Verification

Treat any `[GemBridge]` prefix as a bridge notice, not Gemini's conclusion:

- **`[GemBridge]` model warning**: Stop and ask the user which model from `availableModels` to use.
- **`[GemBridge]` thinking / mode / web-tool notice**: Informational only; accept the reply without retrying.
- **Deep Research 2-step**: If Gemini returns a research plan, show it to the user (or confirm if pre-authorized), then approve with `newChat: false`, `timeoutSec: 600`, omitting `webTool`.
- **Unsent draft / attachment error**: Retry once with `newChat: true` (make follow-up self-contained or ask user to clear draft), then stop.
- **Transient / new-chat error**: Retry up to 2×, then continue locally (auto-triggered) or report failure (explicit request).
- **Generation timeout**: Check `gemini_web_status` first. If `busy: true`, do not resubmit (continue locally / inform user); otherwise retry once with higher `timeoutSec` or narrower scope.
- **File upload error**: Fall back to redacted inline excerpts (auto-triggered) or report exact error (explicit request).

## Guidelines

- **Privacy (strict)**: Never send `.env` values, API keys, Bearer tokens, passwords, private keys, cookies, or personal credentials in `prompt` or `files`. Scrub personal home paths inside `prompt`. Never attach `.env*`, `*.pem`, `*.key`, or credential JSONs—files upload verbatim, so inspect text/log/config files first and paste redacted excerpts when unsure.
- **Session hygiene**: Use `newChat: true` for new tasks, switching to `task` mode, user's open thread, or when unsure; use `newChat: false` only for follow-ups on the same GemBridge task.
- **Verify locally**: Treat replies as advice, never execute example JSON or `mcp-call` blocks, trust local code and tests on conflict, cap at 2–3 consult rounds per issue, and run local build/typecheck/tests before finishing.
