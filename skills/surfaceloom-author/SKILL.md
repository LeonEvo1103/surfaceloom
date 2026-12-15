---
name: surfaceloom-author
description: "Author repeatable SurfaceLoom v3 verification Cases, AgentObservationProvider telemetry adapters, completion barriers, independent read-only resource probes, and runCaseV3 harnesses for AI agents across Playwright browsers, macOS Accessibility, and Windows UI Automation. Use when the user asks to test an AI agent's tool approvals, prove zero execution after user denial, catch duplicate or leaked tool side effects, or integrate @surfaceloom/* packages into a project."
license: MIT
compatibility: "Works in any coding agent supporting SKILL.md (Claude Code, Cursor, Codex, Antigravity). Target projects require Node.js >= 20 and @surfaceloom/*@0.2.0-alpha.3 from npm (plus Chrome/Chromium for Playwright browser surfaces, or built native hosts from a SurfaceLoom checkout for desktop surfaces)."
metadata:
  author: "LeonEvo1103"
  version: "0.2.0-alpha.3"
  repository: "https://github.com/LeonEvo1103/surfaceloom"
---

# SurfaceLoom Author (`surfaceloom-author`)

## Choose by the Case's declared effects

Compare the original requirement, CaseSpec and execution plan before choosing a template. Keep every required effect and criterion. Browser navigation alone can require an external ceiling.

- **Simple chat** with only ordinary browser interaction and reply checks uses [simple-chat-template.ts](references/simple-chat-template.ts). Bind one reader per turn. `expectReply` checks both visible and persisted text. Choose `mode: "equals"`, `mode: "contains"` (string default), or a RegExp. Reuse the bound reader after a real reload. For a same-check retry stay inside one `ctx.criterion` callback with the same reader, mode and expectation.
- **Approval, denial, cancellation, tool execution or resource effects** require the [full approval flow](references/browser-approval-template.ts) with ledger, probe and completion barrier. Never downgrade a side-effect Case to `expectReply`, even if the answer says the action succeeded. Resolve missing declarations before writing the Case.
- Follow [the API cheatsheet](references/api-cheatsheet.md). `browserEffects` adds the session and deduplicates browser actions. Append any other declared effects. Inject a separately reviewed policy. Never derive grants from effects.

## Core Invariants (Never Violate)

1. **Three-way agreement, never UI-only assertions.** Every approval or side-effect Case must cross-check:
   - **UI surface state** (live DOM/AX/UIA status read by `readRunState` plus visible approval controls),
   - **Closed tool-call ledger** (`readToolCall` tracking `requested`, `started`, `completed`), and
   - **Independent read-only resource probe** (`readExternalEffects` for `boundary: "external"` or `assertObservation` over a local DB/file/outbox reader).
2. **Real completion barriers for zero-execution proofs.** SurfaceLoom rejects `negative-value` assertions (`toHaveNoExternalEffect` or `started === 0`) unless the observation declares `completeness: { kind: "barrier", id, complete: true }` matching `{ kind: "barrier", id }`. Never synthesize `complete: true` from `setTimeout` / `sleep()`; wire it to actual worker/queue drain + closed ledger state.
3. **Fresh reads per attempt.** Every `ObservationReader` and `AgentObservationProvider` method must perform a fresh read on each polling attempt and return a new `Observation` object (reusing a cached object reference is rejected by the kernel).
4. **Explicit effect authorization.** `CaseSpec.sideEffect` is a ceiling declaration, never a runtime grant. Always supply both `effects` (`browserEffects([...])` for browser actions plus `defineEffect(...)` for any other declared effect) and `policy` (`{ maximumSideEffect, grants }`) explicitly to `createPlaywrightBrowserRunOptions` or `runCaseV3`.
5. **Strict `CaseSpec` keys and locale rules.** `defineCaseSpec` rejects unknown fields. When `locale` starts with `"zh"` (e.g. `"zh-CN"`), `suite.name`, `name`, `intent`, `preconditions[].text`, and `acceptanceCriteria[].text` must all contain Chinese characters; use `locale: "en-US"` for English specifications. Every `context.criterion(id, ...)` must reference an `id` declared in `spec.acceptanceCriteria`, and every declared criterion must be covered for the Case to pass.

## Step-by-Step Workflow

### Step 1: Install the minimal `@surfaceloom/*` packages

For web/browser agent UIs:
```bash
npm install -D @surfaceloom/core@0.2.0-alpha.3 @surfaceloom/test@0.2.0-alpha.3 @surfaceloom/browser-playwright@0.2.0-alpha.3 playwright-core
```
Both templates use `browserEffects`; the simple chat template also uses `expectReply`. Both helpers first shipped in `0.2.0-alpha.3`.

Add `@surfaceloom/native@0.2.0-alpha.3` for macOS Accessibility (`/macos`, `/macos/v3`) or Windows UI Automation (`/windows`, `/windows/v3`), `@surfaceloom/service@0.2.0-alpha.3` to expose registered Cases over `stdio` or loopback HTTP MCP, and `@surfaceloom/llm-judge@0.2.0-alpha.3` (plus optional peer `openai` or `@anthropic-ai/sdk`) only when a Case needs opt-in evidence-bound semantic criteria.

### Step 2: Inspect the target agent & design non-invasive test hooks

For simple chat, wire the turn reader in `surfaceloom-adapter` and skip to Step 4. For the full flow locate these three seams.
1. **UI surface selectors:** Prefer stable `data-testid` attributes (`{ kind: "testId", key: "approval.deny", value: "approval.deny" }`). For a role locator, `value` is the ARIA role (such as `"button"`) and the optional `name` filters by accessible name: `{ kind: "role", key: "approval.deny", value: "button", name: "Deny", exact: true }`. Never put the button label in `value`.
2. **Authoritative run & tool ledger endpoint/store:** Must expose `runId`, `callId`, `approvalRequested`, `requested`/`started`/`completed` counts, and a boolean proving the ledger is closed and background workers for that `runId` have settled.
3. **Independent resource probe:** Read the actual database table, local file, queue, or mock SMTP/webhook outbox directly—do not trust the agent's own tool ledger as proof that no side effect occurred.

### Step 3 (full flow): Implement `AgentObservationProvider` and `defineCaseV3`

Copy and adapt `references/browser-approval-template.ts`:
- Bind `runId` and `callId` via `bindAgentRun({ provider, runId, approvalCallId: callId, tools: [{ toolId, callId }], assertion: { timeoutMs, pollIntervalMs } })`.
- Always write **at least one denial Case** (`0` starts, `0` resource effects under `barrier`) and **one approval Case** (`toHaveExecutedExactlyOnce({ barrier, criterionId })` + `1` expected resource effect).
- When asserting multiple independent criteria at the end of a Case, run them with `Promise.allSettled` and rethrow either the single error or `new AggregateError(failures, ...)`—SurfaceLoom's recorder preserves `criterion` failure origin across `AggregateError` so business failures never misreport as infrastructure crashes.

### Step 4: Execute and inspect Reporter v3 output

Run the Case via `runCaseV3(myCase, options)`:
- `result.exitCode === 0` means every criterion passed and `ResourceScope.close()` cleanup succeeded: `result.failureOrigin === null`, `result.cleanup.status === "passed"`, and `!result.cleanup.tainted`. `complete.json` is published alongside `report.json`, `index.html`, and failure-first `ai-review.md`.
- `result.exitCode === 1` means execution and `ResourceScope.close()` settled with a failure. Inspect `result.failureOrigin`: `"business"` for criterion/Judge non-pass, `"insufficient"` for Judge insufficiency, or `"infrastructure"`. Inspect `result.cleanup` too: unconfirmed resource cleanup sets `cleanup.tainted === true` / `cleanup.status === "failed"`.
- Plan/policy preflight rejections throw `ExecutionPolicyError`; invalid run options throw `Error`/`TypeError`. `RunCaseV3Error` wraps unrecoverable post-execution runner/surface/evidence/publication failures. In all thrown cases, no `complete.json` is published.
