---
title: Your AI Agent Said It Stopped. Did It Actually Stop?
description: Field study of 20+ merged execution-consistency fixes across Orca, Mastra, LobeHub, and AnythingLLM, plus lessons on reachability and headless protocol E2E.
---

# Your AI Agent Said It Stopped. Did It Actually Stop?

*2026-12-22 · Leon Yang · Field Study*

Ordinary UI tests check whether a badge turned gray or a toast appeared. Ordinary LLM evals grade whether the final text looked plausible. Neither answers the question that actually breaks production AI agents:

> **When the user clicked Stop, declined an approval, or disconnected mid-stream, did the backend tools, retries, and external side effects actually stop?**

Over the past few weeks, we audited and contributed fixes across five major open-source AI agent platforms—**Orca** (`stablyai/orca`), **Mastra** (`mastra-ai/mastra`), **LobeHub** (`lobehub/lobehub`), **AnythingLLM** (`Mintplex-Labs/anything-llm`), and **Cherry Studio** (`CherryHQ/cherry-studio`). Every bug below was reproduced with deterministic tests and accepted upstream.

---

## Five Execution-Consistency Failure Modes We Kept Seeing

### 1. Outcome Truth: Failures Disguised as Success
Agents and harnesses routinely misclassify hard failures as green completions:
- **Orca [`#74774`](https://github.com/stablyai/orca/pull/74774)**: Failed Claude/Codex turns were reported as `completed` in `agent read`.
- **AnythingLLM [`#7650`](https://github.com/Mintplex-Labs/anything-llm/pull/7650)**: Non-streaming agent replies were emitted out of order relative to usage metrics.
- **CLI Result Frames**: Stream-JSON adapters that check `subtype === 'success'` without checking `is_error === true` turn API 400 errors into green runs.

### 2. Cancellation & Post-Deadline Ghost Side Effects
Clicking Stop or hitting a timeout often updates local UI state while background execution keeps firing:
- **Orca [`#73588`](https://github.com/stablyai/orca/pull/73588)**: Cancelled bot runs still delivered results downstream.
- **Orca [`#73593`](https://github.com/stablyai/orca/pull/73593)**: SSH precheck retries and open channels continued past the dispatch deadline.
- **Orca [`#73595`](https://github.com/stablyai/orca/pull/73595)**: ACP disconnects dropped the `Stop` marker on confirmed unread steers.
- **AnythingLLM [`#7649`](https://github.com/Mintplex-Labs/anything-llm/pull/7649)**: After aborting an agent flow, subsequent HTTP steps still launched in the background.
- **Mastra [`#34182`](https://github.com/mastra-ai/mastra/pull/34182) (`Fixes #34055`)**: In multi-instance shared storage, when instance B cancelled a workflow run, instance A's retry loop only checked its local `AbortSignal` and re-ran the failed step anyway.
- **Mastra [`#34176`](https://github.com/mastra-ai/mastra/pull/34176) & [`#34177`](https://github.com/mastra-ai/mastra/pull/34177)**: Buffered SSE events kept dispatching after `abort()`, and disconnecting during thread subscription setup leaked heartbeat timers.

### 3. Duplicate Approvals & Stale Persistence
- **LobeHub [`#25391`](https://github.com/lobehub/lobehub/pull/25391)**: Concurrent approval triggers could duplicate tool execution, and Stop was not honored before persisting state.
- **Cherry Studio [`#27485`](https://github.com/CherryHQ/cherry-studio/pull/27485)**: Stale async image reads overwrote state after closing or replacing an upload.

### 4. Cleanup Truth: Silent Teardown Failures
- **Orca [`#74049`](https://github.com/stablyai/orca/pull/74049)**: Rejected ephemeral VM destroys were not recorded as cleanup failures.
- **Orca [`#74089`](https://github.com/stablyai/orca/pull/74089)**: Closing shared MCP server streams left pending requests hanging instead of failing them cleanly.

### 5. Cross-Layer State Drift (Main ↔ Renderer / Shared Services)
- **Orca [`#74976`](https://github.com/stablyai/orca/pull/74976)**: Main-recorded closed terminal tabs were not synced back to desktop windows, allowing released workers to resume.
- **Orca [`#76376`](https://github.com/stablyai/orca/pull/76376)**: Heartbeat recovery of a missed OS system resume updated the main process but never broadcast `system:resumed` to renderer windows.
- **Orca [`#74091`](https://github.com/stablyai/orca/pull/74091) & [`#74015`](https://github.com/stablyai/orca/pull/74015)**: Shared MCP server rebuilds left idle chats stale, and replacing a bot's Home Chat detached queued automation runs.

---

## The Hardest Lesson: Why Unit-Level Repros Get Rejected

![The 3-Gate Verification Pipeline That Eliminated Synthetic False Positives](/blog/reachability-audit-gate.svg)

Not every bug we found was accepted—and our rejected PRs taught us more than our merged ones.

In one batch on `stablyai/orca`, a maintainer closed three PRs for the exact same root cause: **each bug was reproducible in an isolated unit test by injecting synthetic inputs, yet unreachable on `main`**:
- One test injected an out-of-order snapshot that the synchronous journal feed on `main` never produces.
- One test triggered a late dictation callback that the renderer's `isCurrent` guard already drops before reaching the user.
- One test simulated a timed-out process trapping `SIGTERM` to exit `0`, which did not match real process-tree teardown.

That feedback forced a permanent upgrade to our verification workflow (`surfaceloom-audit`):
1. **End-to-End Call-Graph Reachability**: Every candidate must trace a real external boundary (API response, HTTP/SSE frame, OS signal, Git output, user action) to the sink—and prove neither upstream callers nor downstream consumers already guard it.
2. **Zero-Context Adversarial Review**: A fresh reviewer with no author bias checks reachability, edge-case regressions, and description accuracy before a single line is pushed.
3. **3× Deterministic Fail-Before**: The regression test must fail 3/3 times on unmodified `main` without synthetic mocks before any fix is applied.

After adding those gates, our next batches achieved near-100% merge rates—including 9 merges in 24 hours on `stablyai/orca` and 5/5 cherry-picked commits on `mastra-ai/mastra` (`#34175`–`#34178`, `#34182`).

---

## Why We Built `@surfaceloom/test/protocol` (Headless Protocol E2E)

![SurfaceLoom Three-Way Execution-Consistency Architecture](/blog/surfaceloom-three-way-truth.svg)

Working across Orca, Mastra, and MCP servers revealed a practical gap: **most AI agent reliability bugs live in the HTTP, SSE, MCP, and SDK layers—where teams do not want to boot Playwright or a desktop GUI in CI.**

SurfaceLoom now ships a zero-dependency headless protocol E2E layer (`@surfaceloom/test/protocol`) that keeps the exact same **Three-Way Truth Model** (Surface ↔ Tool Ledger ↔ External Side-Effect Probe + Cleanup Truth) at millisecond CI speed:
- **Scripted Local LLM Provider** (`createScriptedLlmProvider`): loopback OpenAI & Anthropic SSE/JSON mock provider with tool calls, HTTP 4xx/5xx faults, mid-stream TCP socket drops, and LF/CRLF/CR framing.
- **Headless HTTP/SSE & MCP Drivers** (`createHttpSseDriver`, `createMcpHttpDriver`, `createMcpStdioDriver`): mid-stream `abortAfterEvents`, concurrent duplicate approval stress, and real MCP Streamable HTTP + stdio subprocess lifecycle testing.
- **Phased Runner & Strict `XFAIL`** (`defineProtocolCase`, `ProtocolCatalog`): named fail-fast phases, clean `SKIP`, and strict `XFAIL`/`XPASS` gating backed by `ResourceScope` Cleanup Truth.

If you are testing an AI agent that stops in the UI—or over an API—verify the side effects, not just the words.
