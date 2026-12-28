---
name: gemini-advisor
description: Structured prompt templates for consulting Gemini Web via gemini_web_ask (architecture planning, root-cause debugging, independent code review, and iterative follow-up).
---

# Gemini Web Advisor Templates

Use these concise, high-signal templates when calling `gemini_web_ask` so Gemini Web returns actionable advice without guessing repo details.

Always run `gemini_web_status` first (and silently fall back if offline). **Never** include secrets (`.env`, API keys, tokens, passwords, private keys, cookies).

## 1. Architecture Plan (`newChat: true`)

```markdown
## Goal
<1-2 sentences describing what we are building or changing>

## Current Context
- Stack / runtime: <languages, frameworks, key dependencies>
- Relevant files:
  - `path/to/fileA`: <brief role / excerpt>
  - `path/to/fileB`: <brief role / excerpt>

## Constraints
- <backward compatibility, performance, minimal deps, etc.>

## Question
Propose a minimal, concrete implementation plan:
1. Exact files to add/modify and their responsibilities.
2. Key data structures or contracts.
3. Edge cases, failure modes, and risks to watch for.
4. Verification steps / test cases.
```

## 2. Root-Cause Debugging (`newChat: true` or follow-up)

```markdown
## Problem
<What fails and when>

## Exact Error / Output
```text
<relevant stack trace or test failure — redacted>
```

## Relevant Code
```<lang>
<minimal excerpt with context>
```

## Already Tried
1. <attempt 1> -> <observed result>
2. <attempt 2> -> <observed result>

## Question
Identify the most likely root cause(s), explain why previous attempts missed it, and suggest the smallest safe fix plus a regression test.
```

## 3. Independent Code Review (`newChat: true`)

```markdown
## Change Summary
<what changed and why>

## Diff / Key Changes
```diff
<focused diff excerpt — redacted>
```

## Risk Focus
<concurrency / auth / error handling / state transitions / performance>

## Question
Review critically for:
1. Concrete bugs or subtle edge cases.
2. Security or data-integrity risks.
3. Unnecessary complexity.
Ignore trivial style nitpicks unless they obscure a bug.
```

## 4. Follow-Up Refinement (`newChat: false`)

```markdown
## Verification Update
- Implemented: <brief summary>
- Test / runtime result: <pass/fail + exact discrepancy>

## Question
Given this result, what should be adjusted next? Keep the fix minimal.
```

## Privacy Checklist Before Sending

- [ ] No `.env` contents, API keys, Bearer tokens, session cookies, or private keys.
- [ ] No real customer emails, phone numbers, or production database dumps.
- [ ] Only the minimal code excerpts needed to answer the question.
