# GemBridge Routing Rules

You have access to the local `gemini-web` MCP bridge (`gemini_web_status`, `gemini_web_ask`, `gemini_web_new_chat`), which connects to the user's logged-in Gemini Web tab (`gemini.google.com`). Treat Gemini Web as an on-demand **senior advisor / planner** while you remain the **executor** who inspects the repo, edits files, and verifies with tests.

## 1. Check Availability & Silent Fallback

- Before calling `gemini_web_ask` or `gemini_web_new_chat`, call `gemini_web_status`.
- **Dynamic model selection (never hardcode model names)**: `gemini_web_status` reports `currentModel` and (once observed) `availableModels` with Google's live descriptions. If `availableModels` is missing and you want to pick a different model for the task, call `gemini_web_status` once with `refreshModels: true`. Pass a matching `name` or `id` from `availableModels` as `model` to `gemini_web_ask` when a stronger or faster model clearly helps, or omit `model` to use the currently selected model.
- If `connected` is `false` or the bridge is unreachable:
  - **When the user did NOT explicitly ask to use Gemini Web**: silently continue solving the task yourself without failing or nagging the user.
  - **When the user DID explicitly ask to use Gemini Web**: briefly inform them to open `https://gemini.google.com` in Chrome with the GemBridge extension enabled.

## 2. When TO Consult Gemini Web (`gemini_web_ask`)

Proactively consult Gemini Web when the extra reasoning pass adds clear leverage:

1. **Architecture & Multi-File Planning**: New features, architecture trade-offs, protocol/schema design, or refactors touching **>= 3 files**. Use `newChat: true` for a fresh thread and ask for a step-by-step plan and edge-case checklist before editing.
2. **Stuck Debugging**: After **2 failed fix attempts** on the same issue, or when an error's root cause is unclear. Send the relevant code excerpt, exact error output, and what you already tried.
3. **Independent Code Review**: After high-risk changes (auth, concurrency, data migrations, security-sensitive logic, or complex state machines). Send a concise diff summary and ask for bugs, edge cases, and regressions.
4. **Long Specification / Trade-off Synthesis**: Comparing multiple implementation options or distilling complex requirements into an executable design.

## 3. When NOT to Consult Gemini Web

Handle these directly without calling the browser bridge:

- Simple Q&A, factual lookups, or explaining a small function.
- Single-file minor edits, formatting, renames, or typos.
- Running routine shell commands, builds, or reading files.

## 4. Context Packing, Privacy & Verification

- **Pack structured context first**: Read relevant files locally before calling `gemini_web_ask`. Include `Goal`, `Relevant Code/Logs`, `Constraints`, and `Specific Question`. Use the `gemini-advisor` skill for reusable prompt templates.
- **Privacy guardrail**: **NEVER** include secrets in prompts sent to Gemini Web—strip or redact `.env` values, API keys, Bearer tokens, passwords, private keys, cookies, or personal credentials.
- **Verify locally**: Gemini Web cannot see the full repo or run tests. Always inspect its advice against the actual codebase, adapt as needed, and run local build/typecheck/tests before reporting completion.
- **Keep iterations bounded**: Follow up in the same Gemini Web chat (`newChat: false`) for refinements on the same task; avoid looping indefinitely.
