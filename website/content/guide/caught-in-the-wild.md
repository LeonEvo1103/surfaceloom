---
title: Caught in the Wild — Real Production Agent Bugs
description: Real-world stop, cancel, and async side-effect bugs caught and merged upstream in Orca, AnythingLLM, Cherry Studio, and Mastra using SurfaceLoom's consistency methodology and three-way verification.
---

# Caught in the Wild

Pure UI tests pass when the screen says **Canceled**. Pure unit tests miss real browser-to-runtime cancellation races.

SurfaceLoom reconciles **UI state**, **tool/execution ledgers**, and **independent external side-effect probes** under one completion barrier. Below are verified, merged or upstream-fixed bugs found in popular open-source AI agent projects.

## 1. Orca (`194k+ ★`) — Three execution-consistency fixes merged in 2.5 hours

- **Upstream PRs:** [stablyai/orca#73588](https://github.com/stablyai/orca/pull/73588) (**Merged**), [stablyai/orca#73593](https://github.com/stablyai/orca/pull/73593) (**Merged**), and [stablyai/orca#73595](https://github.com/stablyai/orca/pull/73595) (**Merged**)
- **Post-cancel Slack delivery (#73588):** Cancelling a dispatched bot automation recorded `runCancelled`, yet the completion watcher lacked a cancellation signal and still delivered the bot's reply to Slack when the turn finished.
- **Post-deadline SSH retry (#73593):** After the outer dispatch deadline marked an SSH precheck `dispatch_failed`, the underlying SSH channel-open retry loop never received the abort signal and still fired another remote `exec`.
- **Disconnect after Stop (#73595):** Dropping an ACP connection after Stop cleared cancellation state before teardown settled confirmed unread follow-up steers, losing their `notAnswered: 'stop'` marker.
- **Methodology packaged as a zero-dependency skill:** Every one of these checks is now built into [`surfaceloom-audit`](https://github.com/LeonEvo1103/surfaceloom/blob/main/skills/surfaceloom-audit/SKILL.md) so any team can run the same audit on their own repo without installing `@surfaceloom/*`.

## 2. AnythingLLM (`69k+ ★`) — Stop clicked, HTTP POST still fired

- **Upstream PRs:** [Mintplex-Labs/anything-llm#7649](https://github.com/Mintplex-Labs/anything-llm/pull/7649) (**Merged**) and [Mintplex-Labs/anything-llm#7650](https://github.com/Mintplex-Labs/anything-llm/pull/7650) (**Merged**)
- **What the UI showed:** The user clicked **Stop** during a multi-step agent flow and the UI showed the run as stopped.
- **What actually happened:** The agent flow executor did not stop launching subsequent HTTP steps after abort, so an external HTTP POST side effect still executed after cancellation.
- **How SurfaceLoom caught it:** Driving the real browser UI while recording external deliveries in an independent out-of-band HTTP ledger (`createHttpLedger()`) exposed the divergence immediately: UI said stopped, ledger proved a post-abort HTTP delivery.
- **Companion fix (#7650):** Also caught and fixed non-streaming `directOutput` agent replies being hidden because `usageMetrics` was emitted before `fullTextResponse`.

## 3. Cherry Studio (`54k+ ★`) — Stale async upload mutated closed editor state

- **Upstream PR:** [CherryHQ/cherry-studio#27485](https://github.com/CherryHQ/cherry-studio/pull/27485) (**Merged**)
- **What the UI showed:** Closing or replacing an active image upload appeared to reset the rich editor cleanly.
- **What actually happened:** An in-flight async image read was not invalidated when the dialog closed or the upload was replaced, allowing a late callback to write stale state back into the editor.
- **Why it matters:** Classic cancel/replace race condition where timing-sensitive async callbacks violate user intent after the UI already moved on.

## 4. Mastra (`30k+ ★`) — Canceled workflow still retried and executed side effects

- **Upstream Issue:** [mastra-ai/mastra#33180](https://github.com/mastra-ai/mastra/issues/33180) (**Fixed & Closed as Completed**)
- **What the UI / status showed:** The workflow run reported status `canceled`.
- **What actually happened:** Failed steps inside a canceled workflow run continued retrying and executing external side effects after cancellation.
- **How SurfaceLoom caught it:** Pairing cancellation state with an independent side-effect count check caught the false green that any status-only UI assertion misses.

## Additional confirmed findings in review

- **LobeHub (`86k+ ★`):** Founder-confirmed on `canary` — sequential "Approve all" continuing after Stop ([lobehub/lobehub#25388](https://github.com/lobehub/lobehub/issues/25388) / PR [#25389](https://github.com/lobehub/lobehub/pull/25389)) and duplicate concurrent tool approvals + missing local cancellation re-check ([lobehub/lobehub#25390](https://github.com/lobehub/lobehub/issues/25390) / PR [#25391](https://github.com/lobehub/lobehub/pull/25391)).
- **n8n (`214k+ ★`):** Tracked in n8n Linear (`GHC-10003`, `GHC-10004`, `GHC-10005`) with CLA-green PRs for waiting-webhook/HITL claim order ([#48254](https://github.com/n8n-io/n8n/pull/48254)) and `Execute Sub-workflow` cancellation propagation ([#48255](https://github.com/n8n-io/n8n/pull/48255)).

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
- **Five official coding-agent skills:** Install via `npx skills add LeonEvo1103/surfaceloom` (`surfaceloom-audit` for zero-dependency execution-consistency audits, plus `surfaceloom-author`, `surfaceloom-adapter`, `surfaceloom-verify`, and `surfaceloom-review`).
