---
title: How to Test Tool Approval Rollback on Request Failures
description: Test HTTP 503 and network-failure approval rollback with cleared decisions, idle controls, and zero backend executions.
---

# How to test tool approval rollback on request failures

A human-in-the-loop approval UI marks a tool approved or declined, sets `isRunning` to true, and disables both controls. The decision request then fails with HTTP 503 or a network error. Without rollback in `catch` and pending-state cleanup in `finally`, the optimistic decision remains and the controls can stay permanently disabled—even when backend execution count is **0**.

A test that only checks “Approved” or “Declined” can therefore pass while the user cannot retry. Verify the failed attempt's UI recovery and its closed execution evidence together.

## Make failure observable at the right boundary

Use an isolated local approval endpoint with a fixture-controlled response Promise. For the failure Case, configure it to reject the decision **before acceptance or tool dispatch**, then release an HTTP 503 response. Run a separate transport-failure variant that closes the connection before acceptance.

A fetch resolves normally for HTTP 503, so application code must check `response.ok` and throw. Only a transport failure rejects fetch directly. Wait for the resulting rejected decision Promise to be handled, including rollback, `finally`, and the committed UI update. Close the attempt ledger after server handlers and owned workers drain. This is the rejected-Promise settlement barrier; an elapsed delay is not a replacement.

A generic network error can also occur *after* the server accepted the decision. That outcome is unknown until reconciled with server evidence. Do not blindly retry that case: use the same logical operation identity and a backend deduplication/reconciliation contract. The zero-execution assertions below apply to the controlled pre-acceptance failure.

## Restore the state that was actually pending

The following is application pseudocode, not a SurfaceLoom API. It assumes one pending submission for the approval gate and a fixture where the idle gate was undecided. A React implementation must wait for committed render state before UI assertions.

```text
previousDecision = decision
isRunning = true
decision = optimisticChoice
try:
    response = await submitDecision(choice)
    if not response.ok: throw requestFailure
    decision = confirmedChoice
catch error:
    decision = previousDecision
    showRetryableError(error)
finally:
    isRunning = false
```

Here `isRunning` tracks the pending decision request. If the application also uses it for actual tool execution, model those states separately; a successful request must not falsely mark a still-running tool idle. Roll back only the matching request/run so a stale failure cannot overwrite a newer decision.

## Define failure, retry, and success criteria

Test both Approve and Decline failures. A failed Decline can lock out the user just as a failed Approve can. Use separate stable Case IDs for each choice and fault mode.

| Case / phase | UI after settlement | Backend execution starts | Independent writes |
| --- | --- | --- | --- |
| 503 before accepting Approve or Decline | Idle; decision cleared; both controls enabled; retryable error | 0 | 0 |
| Connection failure before acceptance | Same rollback state | 0 | 0 |
| Explicit Approve retry with 200 | Confirmed approval; request no longer pending | 1 | 1 |
| Fresh 200 Approve control | Confirmed approval; request no longer pending | 1 | 1 |
| Fresh 200 Decline control | Confirmed decline; request no longer pending | 0 | 0 |

Assert the failure phase before retrying. Use an attempt-scoped ledger for its zero count, and an operation-scoped ledger across both attempts to prove that the retry executes exactly once. The failed approval HTTP request itself counts as one request; it must not be mistaken for a tool execution.

These two specifications cover a 503 Approve failure followed by explicit retry, and a fresh 200 Approve control. Extend the same structure for Decline and transport failures.

```ts
import { defineCaseSpec } from "@surfaceloom/core";

const shared = {
  locale: "zh-CN",
  platforms: ["web"] as const,
  suite: { id: "agent.approval-recovery", name: "审批请求失败恢复" },
  preconditions: [
    { id: "isolated-gate", text: "审批尚未决定，本地端点和资源探针按运行隔离。" },
  ],
  sideEffect: "externalEffect" as const,
};

export const rollbackSpec = defineCaseSpec({
  ...shared,
  id: "agent.approval.503-retry",
  name: "审批请求失败后回滚并允许显式重试",
  intent: "验证接受前的请求失败不会锁死审批界面或启动工具。",
  acceptanceCriteria: [
    { id: "rollback", text: "失败处理完成后恢复空闲、清除决定并启用审批控件。" },
    { id: "zero-executions", text: "失败尝试的完整账本确认零次工具执行。" },
    { id: "zero-writes", text: "失败尝试的独立探针确认零次资源写入。" },
    { id: "retry-once", text: "显式重试成功，操作完整账本与探针均确认一次执行和写入。" },
  ],
});

export const successSpec = defineCaseSpec({
  ...shared,
  id: "agent.approval.200-control",
  name: "成功审批正常完成且只执行一次",
  intent: "验证故障注入没有使所有审批都失效。",
  acceptanceCriteria: [
    { id: "confirmed", text: "请求成功后保留确认决定并结束请求等待状态。" },
    { id: "executed-once", text: "收敛后的完整账本和独立探针确认一次执行和写入。" },
  ],
});
```

## Connect the evidence to SurfaceLoom

Implement each specification with `defineCaseV3` and matching `context.criterion` IDs. In `rollback`, read the committed UI state: `isRunning === false`, the decision is absent, both buttons are enabled, and the retryable error is visible. Read actual DOM disabled properties through a product-owned read-only observation adapter; the v3 browser action surface does not provide a generic `isEnabled` action. Prove usable recovery by performing the explicit retry once.

For `zero-executions`, use `assertObservation` with `kind: "negative-value"`, expected zero starts and completions, and the failure-attempt barrier. The provider's `ObservationCompleteness` must be `{ kind: "barrier", id, complete }`, with `complete` based on real settlement. Use a separate read-only resource mutation probe for `zero-writes`. The [closed-zero assertion fragment](./stop-and-cancel-race-conditions#assert-zero-only-with-complete-evidence) works for both counts.

For retry and 200 controls, assert exact counts against a closed operation ledger and independent write journal. A transient count of one while workers are still active cannot exclude a duplicate later execution. Retain the HTTP outcome, rollback observation, settlement receipt, ledger, and probe in the report; a screenshot alone cannot establish zero execution.

Use [testing your own agent](../guide/testing-your-own-agent) for real provider signatures, `DomLocator` shapes, and explicit effects/`ExecutionEffectPolicy` grants, and [runtime helpers](../guide/runtime-helpers) for bounded reads. Keep submissions and fixture releases outside retrying observation callbacks.

This tutorial specifies an adapter-level regression design; it does not add a live-tested rollback fixture or claim production delivery guarantees. Compare [approval rejection](./approval-testing) for denial semantics and [Stop/cancel races](./stop-and-cancel-race-conditions) for late asynchronous work.
