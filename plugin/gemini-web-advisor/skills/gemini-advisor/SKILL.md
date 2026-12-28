---
name: gemini-advisor
description: Prompt templates for consulting Gemini Web via gemini_web_ask.
---

# Gemini Web Advisor Templates

Fill one template below for `gemini_web_ask`. Use only the given excerpts; if something is missing, list it. Do not invent file paths or APIs.

## 1. Architecture

```markdown
## Goal
<what to build or change>

## Relevant Code/Logs
- Stack: <runtime and key deps>
- Files: `path`: <role / excerpt>

## Constraints
- <limits and do-not-change boundaries>

## Specific Question
Give a minimal plan: files to change, contracts, edge cases, and tests.
```

## 2. Debugging

````markdown
## Goal
<what fails and when>

## Relevant Code/Logs
```text
<error — redacted>
```
```<lang>
<code excerpt>
```
- Tried: <attempt> -> <result>

## Constraints
- <must keep working>

## Specific Question
Find the root cause, the smallest safe fix, and a regression test.
````

## 3. Review

````markdown
## Goal
<what changed and why>

## Relevant Code/Logs
```diff
<diff — redacted>
```
- Tests: <commands and results>

## Constraints
- Focus: <auth / concurrency / state / security>
- Skip style nits unless they hide a bug.

## Specific Question
Find bugs, edge cases, and security or data risks.
````

## 4. Trade-off

```markdown
## Goal
<decision or requirements to distill>

## Relevant Code/Logs
- Now: <current behavior>
- Options: <A>; <B>

## Constraints
- <limits>

## Specific Question
Compare the options and recommend one executable design.
```

## 5. Follow-up

```markdown
## Goal
<same task>

## Relevant Code/Logs
- Original advice: <...>
- Implemented: <...>
- Result: <pass/fail + discrepancy>

## Specific Question
What should change next? Keep the fix minimal.
```
