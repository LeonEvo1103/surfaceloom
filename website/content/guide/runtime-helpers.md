---
title: Bound Agent Test Waits and Diagnostics
description: Use SurfaceLoom runtime helpers for bounded waits, diagnostic capture, and Playwright configuration without hiding unknown execution or cleanup failures.
---

# Bound agent test waits and diagnostics

SurfaceLoom provides reusable helpers for workflows that combine browser actions, agent observations, evidence, and reports. Product adapters still own locators and business expectations.

## Choose the helper for the job

| Need | Public API | Behavior |
| --- | --- | --- |
| Wait for a read-only observation | `waitForObservationBounded` from `@surfaceloom/test` | Returns a structured outcome within the caller's budget |
| Assert an observation inside a criterion | `assertObservationBounded` from `@surfaceloom/test` | Throws a structured failure when the assertion cannot be satisfied |
| Collect optional diagnostics | `captureBoundedDiagnostic` from `@surfaceloom/test` | Bounds collection while preserving the original test failure |
| Check one agent reply | `expectReply` from `@surfaceloom/test` | Requires the on-screen text and the persisted text of the same turn to match the expected value |
| Declare browser effects | `browserEffects` from `@surfaceloom/test` | Builds effect declarations for the browser actions a Case uses; grants stay separate |
| Configure a browser run | `createPlaywrightBrowserRunOptions` from `@surfaceloom/browser-playwright/v3` | Builds configuration for the existing `runCaseV3` kernel |

All of these ship in the `@surfaceloom/*@0.2.0-alpha.3` npm packages. `expectReply` and `browserEffects` are new in that release.

## Check one agent reply

`await expectReply(ctx, criterionId, readReply, expected, options)` links the check to a declared criterion. Your adapter's `readReply` re-reads the UI and the stored conversation on every call and returns the turn's `runId`, `userMessageId`, `answerId`, `visibleText` and `persistedText` only after it confirms they belong to this turn. If ownership is unclear, it returns `unknown` instead.

Both texts must match. A string matches as a substring by default; pass `{ mode: "equals" }` for an exact match, or pass a `RegExp`. The default timeout is 30 seconds, capped by the Case's remaining budget. A reply cannot prove how many tools ran or how many side effects happened, so check those with a separate ledger or probe.

## Acceptance callback rules (since 0.2.0-alpha.3)

A `criterion` or a `step` with nonempty `criterionIds` fails if the callback returns `false` or resolves to `false`. To verify a false value, use `assert.equal(actual, false)`. A step without linked criteria can still return boolean data.

Await every managed check. An unfinished check at callback exit fails the step. A non-passing `waitForObservation` or `waitForObservationBounded` result also fails it, even if you ignore the result or another check passes. Keep exploratory waits outside acceptance callbacks.

Catching an assertion error from `expectAgent`, `assertObservation` or `assertObservationBounded` preserves the original failure. Only a retry of the same check can recover it: the same reader function (for `expectAgent`, the same provider) with the same expected value, started after the failure. If that retry passes and no other failures or pending checks remain, the step passes with a visible warning in its diagnostic. A different check passing, or a check running in parallel with the failure, does not count. Optional reads inside `captureBoundedDiagnostic` do not affect this verdict.

## Run the consumer recipe

After the [quick-start setup](./quick-start), run:

```bash
node examples/reference-agent/recipes/runtime-helpers.mjs
node --test examples/reference-agent/test/runtime-helpers.test.mjs
```

The recipe reads a temporary JSON file and local HTTP task state through public APIs, then removes the file and closes the service. It does not call an external service or real model. Its output is helper observation data, not a Case report.

See the [recipe source](https://github.com/LeonEvo1103/surfaceloom/blob/main/examples/reference-agent/recipes/runtime-helpers.mjs) and [full runtime helper guide](https://github.com/LeonEvo1103/surfaceloom/blob/main/docs/RUNTIME_HELPERS.md) for parameter examples and integration into `context.criterion()`.

## Preserve the execution guarantees

Observation callbacks may be repeated, so keep them read-only. Do not place clicks, submissions, emails, or payments inside a polling callback. Treat read errors and unknown evidence as such, rather than converting them to “nothing happened.”

Pass cancellation and the remaining time budget to the underlying operation. A timeout does not forcibly stop arbitrary JavaScript or prove that resources were released. Continue to use the kernel's cleanup receipts.

Diagnostics are supplemental. If a screenshot or ledger is required to establish a result, declare it through required-evidence handling. Best-effort diagnostic collection cannot waive that requirement. A timed-out capture may still be writing its file; do not publish it as complete evidence.

The v3 browser action interface does not currently expose an automatic failure-screenshot action. A diagnostic callback can use an existing screenshot API, but the configuration helper does not create new screenshot or cleanup guarantees.

## When Playwright's own fixtures are enough

For a browser-only test already using Playwright Test, its native fixtures and timeouts may be sufficient. Use SurfaceLoom's helpers where a Case needs to coordinate agent observations and evidence with the shared execution kernel.
