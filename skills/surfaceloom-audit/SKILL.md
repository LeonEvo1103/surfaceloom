---
name: surfaceloom-audit
description: "Audit any AI agent, workflow engine, or automation codebase for real cancellation, approval-race, timeout-retry, and side-effect consistency bugs—with zero @surfaceloom/* dependencies. Enforces skeptical maintainer counter-checks and FAIL-before/PASS-after regression tests using the repository's own test runner."
license: MIT
compatibility: "Works in any coding agent supporting SKILL.md (Claude Code, Cursor, Codex, Antigravity) on any TypeScript, JavaScript, Python, or Go repository. No @surfaceloom/* installation required."
metadata:
  author: "LeonEvo1103"
  version: "0.2.0-alpha.3"
  repository: "https://github.com/LeonEvo1103/surfaceloom"
---

# SurfaceLoom Audit (`surfaceloom-audit`)

Find real, high-signal execution-consistency bugs in AI agent and workflow codebases where the UI or run status claims a run stopped, was denied, or timed out—yet background loops, retries, or external deliveries still run or corrupt state.

This skill requires **no `@surfaceloom/*` packages**. Use it directly on any target repository with its existing test runner (`vitest`, `jest`, `node:test`, `pytest`, etc.).

## Scope modes

Run `surfaceloom-audit` in either mode:
- **Repository audit** (default): inspect the runtime modules that own run lifecycle, tool execution, approvals, retries, and external delivery.
- **PR diff audit**: scope inspection to a specific PR or branch diff (`git diff <base>...HEAD`) and trace its callers/callees to catch newly introduced cancellation, approval, retry, or state-leak regressions before merge.

## Step 1: Target the 5 high-signal consistency boundaries

Do not scan cosmetically or review happy paths. Read the runtime modules that own run lifecycle, tool execution, approvals, retries, and external delivery, and trace the 5 bug classes in [audit patterns](references/audit-patterns.md):

1. **Post-stop / post-cancel execution & delivery leaks** — Stop or Cancel updates UI/history, but loops, watchers, or external delivery callbacks (`postAsBot`, webhook, HTTP POST, sub-workflow) still fire.
2. **Approval & human-gate races** — Concurrent approve/deny clicks execute a tool twice, stale post-cancel approvals still resume or mutate external chat messages before an atomic DB/state claim, or batch "Approve all" loops keep advancing after Stop.
3. **Deadline & retry leaks** — Outer timeout marks a run failed, but the underlying HTTP/SSH/tool retry loop never receives an `AbortSignal` (or `continueOnFail` swallows cancellation errors and keeps iterating).
4. **Disconnect & persistence races** — Stopping mid-batch drops already-completed tool results (causing duplicate re-execution on retry), or connection teardown clears cancellation state before settling queued messages.
5. **One-shot / dedup state wedging** — A skipped or failed precheck neither consumes the one-shot slot nor permits a retry row, leaving a scheduled run permanently stuck.

## Step 2: Run a skeptical maintainer review (GO / NO-GO)

Before writing a patch or reporting a finding, act as a hostile maintainer trying to reject it:

- Trace **every caller** and **every middleware, lock, CAS/DB predicate, and `AbortSignal`** along the call chain.
- Check existing tests and docs/comments to confirm the behavior is **not `by design`** (for example, an explicit contract that cancelling a watcher intentionally lets the underlying agent finish).
- Check whether an upstream compensation layer already prevents user-visible impact.
- **Protect the hot path:** reject fixes that add extra DB queries, network calls, or subprocess spawns on normal success paths for rare edge cases.
- **Drop any candidate** that depends on contrived internal-only mocks, violates documented product semantics, or cannot be traced to a concrete user-visible failure. Keep only 100% undeniable `GO` findings.

## Step 3: Prove FAIL-before / PASS-after with minimal fixes

For each `GO` finding:

1. **Write a mutation-resistant regression test first (test files only):** Do **not** touch production code while reproducing the bug. Use controlled async doubles (deferred promises, virtual timers, local loopback HTTP server—never arbitrary `sleep()` waits) and verify that deleting or flipping the eventual fix line causes the test to fail.
2. **Verify deterministic FAIL-before (3× consecutive red):** Run the new test **3 consecutive times** against unmodified production code and confirm it fails deterministically on the exact invariant every time (eliminating flaky async failures).
3. **Apply the minimal surgical fix:** Propagate the existing `AbortSignal` / cancellation check, add an atomic claim or in-flight guard, or preserve terminal state before teardown. Avoid unrelated refactors.
4. **Verify PASS-after:** Re-run the full target test file plus repository typecheck and lint rules.
5. **Run a zero-context adversarial review before submitting:** Inspect the final diff from a fresh reviewer perspective (or fresh subagent session) to catch newly introduced edge-case regressions, unhandled rejections, cleanup leaks, or cross-version/platform mismatches.

## Step 4: Output & optional upgrade to runtime enforcement

For each confirmed finding, report:
- Exact `file:line` call chain and why existing unit tests missed it;
- Skeptical counter-check summary (what guards/callers were verified);
- FAIL-before and PASS-after test results;
- Performance impact, risk level, and plain-revert safety.

When a project needs **end-to-end browser or native desktop verification** (real UI actions + out-of-band `createHttpLedger()` probe + runner-owned Verdict Ledger that prevents AI-written tests from swallowing assertion failures), upgrade the regression check into a repeatable SurfaceLoom Case using `surfaceloom-adapter` and `surfaceloom-author`.
