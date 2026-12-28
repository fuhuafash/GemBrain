---
name: gemini-advisor
description: Structured prompt templates for consulting Gemini Web via gemini_web_ask. Load before drafting prompts for architecture planning, stuck debugging, high-risk code review, trade-off analysis, or multi-turn follow-ups.
---

# Gemini Web Advisor Templates

Choose one template below when calling `gemini_web_ask`. Ground every prompt in local excerpts only—do not invent file paths, APIs, or stack traces. If critical context is missing, list it explicitly.

## Quick Selector

| Template | Use When | `newChat` | Suggested `thinkingLevel` / `timeoutSec` |
| :--- | :--- | :--- | :--- |
| [1. Architecture](#1-architecture) | Multi-file feature, schema/protocol design, or refactor (`>= 3` files) | `true` | `high` or `max` / `180` |
| [2. Debugging](#2-debugging) | Failed 2+ fix attempts or unclear root cause | `true` | `high` or `max` / `180` |
| [3. Code Review](#3-code-review) | Post-change review of auth, concurrency, migrations, or state logic | `true` | `high` or `max` / `180` |
| [4. Trade-off](#4-trade-off) | Comparing competing designs or distilling long requirements | `true` | `medium`–`high` / `150` |
| [5. Follow-up](#5-follow-up) | Next iteration on the same GemBridge task | `false` | match prior / `120` |

## Before Sending

- Redact `.env` values, API keys, Bearer tokens, passwords, private keys, cookies, and personal paths.
- Include only the minimal relevant excerpts and exact error output—skip full files unless needed.
- Ask for a concise, structured answer (files, edge cases, tests) to keep latency low.
- Issue one `gemini_web_ask` at a time (single browser tab).

## 1. Architecture

````markdown
## Goal
<what to build or change>

## Relevant Code/Logs
- Stack: <runtime and key dependencies>
- Files:
  - `<path>`: <role or excerpt>

## Constraints
- <boundaries, invariants, and what must not change>

## Specific Question
Propose a minimal plan covering files to change, contracts/interfaces, edge cases, and verification tests.
````

## 2. Debugging

````markdown
## Goal
<what fails, expected behavior, and when it triggers>

## Relevant Code/Logs
```text
<exact error output — redacted>
```
```<lang>
<minimal relevant code excerpt>
```
- Attempts so far:
  - <change tried> -> <observed result>

## Constraints
- <behavior or compatibility that must remain intact>

## Specific Question
Identify the root cause, the smallest safe fix, and a regression test.
````

## 3. Code Review

````markdown
## Goal
<summary of the change and why it was made>

## Relevant Code/Logs
```diff
<focused diff — redacted>
```
- Verification: <commands run and pass/fail summary>

## Constraints
- Focus: <auth / concurrency / state / security / performance>
- Ignore style nits unless they mask a bug.

## Specific Question
List concrete bugs, edge cases, and regression or security risks, ordered by severity.
````

## 4. Trade-off

````markdown
## Goal
<decision to make or requirements to distill>

## Relevant Code/Logs
- Current behavior: <summary>
- Options:
  - Option A: <approach and known pros/cons>
  - Option B: <approach and known pros/cons>

## Constraints
- <non-negotiable limits, dependencies, or timeline>

## Specific Question
Compare the options across key trade-offs and recommend one executable design.
````

## 5. Follow-up

````markdown
## Goal
<same task — next step>

## Relevant Code/Logs
- Prior advice: <short summary>
- Implemented: <what changed>
- Result: <pass/fail and exact discrepancy>

## Constraints
- <keep the diff minimal; do not revert working pieces>

## Specific Question
What is the smallest next change to resolve the discrepancy?
````
