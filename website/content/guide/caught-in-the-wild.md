---
title: Caught in the Wild — Real Production Agent Bugs
description: Real-world stop, cancel, and async side-effect bugs caught in AnythingLLM, Cherry Studio, and Mastra using SurfaceLoom's three-way verification, plus what shipped in 0.2.0-alpha.3.
---

# Caught in the Wild

Pure UI tests pass when the screen says **Canceled**. Pure unit tests miss real browser-to-runtime cancellation races.

SurfaceLoom reconciles **UI state**, **tool/execution ledgers**, and **independent external side-effect probes** under one completion barrier. Below are verified, merged or upstream-fixed bugs found in popular open-source AI agent projects.

## 1. AnythingLLM (`69k+ ★`) — Stop clicked, HTTP POST still fired

- **Upstream PRs:** [Mintplex-Labs/anything-llm#7649](https://github.com/Mintplex-Labs/anything-llm/pull/7649) (**Merged**) and [Mintplex-Labs/anything-llm#7650](https://github.com/Mintplex-Labs/anything-llm/pull/7650) (**Merged**)
- **What the UI showed:** The user clicked **Stop** during a multi-step agent flow and the UI showed the run as stopped.
- **What actually happened:** The agent flow executor did not stop launching subsequent HTTP steps after abort, so an external HTTP POST side effect still executed after cancellation.
- **How SurfaceLoom caught it:** Driving the real browser UI while recording external deliveries in an independent out-of-band HTTP ledger (`createHttpLedger()`) exposed the divergence immediately: UI said stopped, ledger proved a post-abort HTTP delivery.
- **Companion fix (#7650):** Also caught and fixed non-streaming `directOutput` agent replies being hidden because `usageMetrics` was emitted before `fullTextResponse`.

## 2. Cherry Studio (`54k+ ★`) — Stale async upload mutated closed editor state

- **Upstream PR:** [CherryHQ/cherry-studio#27485](https://github.com/CherryHQ/cherry-studio/pull/27485) (**Merged**)
- **What the UI showed:** Closing or replacing an active image upload appeared to reset the rich editor cleanly.
- **What actually happened:** An in-flight async image read was not invalidated when the dialog closed or the upload was replaced, allowing a late callback to write stale state back into the editor.
- **Why it matters:** Classic cancel/replace race condition where timing-sensitive async callbacks violate user intent after the UI already moved on.

## 3. Mastra (`30k+ ★`) — Canceled workflow still retried and executed side effects

- **Upstream Issue:** [mastra-ai/mastra#33180](https://github.com/mastra-ai/mastra/issues/33180) (**Fixed & Closed as Completed**)
- **What the UI / status showed:** The workflow run reported status `canceled`.
- **What actually happened:** Failed steps inside a canceled workflow run continued retrying and executing external side effects after cancellation.
- **How SurfaceLoom caught it:** Pairing cancellation state with an independent side-effect count check caught the false green that any status-only UI assertion misses.

---

## What shipped in `@surfaceloom/*@0.2.0-alpha.3`

All nine packages are live on npm (`latest` and `alpha` tags):

```bash
npm install -D @surfaceloom/test @surfaceloom/service @surfaceloom/browser-playwright
```

- **Verdict Ledger:** Runner-side accounting ensures green verdicts can only come from real checks—blocking swallowed `try/catch` assertion failures, ignored failed `waitForObservation` calls, `return false` criteria, and unawaited checks. Same-check retries surface explicitly as warnings rather than silent passes.
- **Out-of-band external ledgers (`createHttpLedger` & `createAgentProvider`):** Capture real HTTP side effects outside the app under test without writing custom inbox boilerplate from scratch.
- **Zero-boilerplate MCP verification (`createV3Service`, `surfaceloom-mcp doctor`, `surfaceloom-mcp verify`):** Validate repository/service setup and run end-to-end verification directly from the CLI or MCP host.
- **Ergonomic browser helpers (`expectReply`, `browserEffects`, `role` locator `name`/`exact`, `browser.context` `locale`/`viewport`):** Cleaner browser agent tests without weakening audit boundaries.
- **Four official coding-agent skills:** Install via `npx skills add LeonEvo1103/surfaceloom` (`surfaceloom-author`, `surfaceloom-adapter`, `surfaceloom-verify`, and `surfaceloom-review`).
