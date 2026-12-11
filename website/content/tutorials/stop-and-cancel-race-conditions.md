---
title: How to Test AI Agent Stop and Cancel Race Conditions
description: Catch post-Stop AbortController races in React or TypeScript agents with closed tool/request ledgers and independent write probes.
---

# How to test AI agent Stop and cancel race conditions

The UI says “Stopped”, but a background request still leaves the browser. In a React or TypeScript agent, cancelling the visible run does not necessarily cancel work suspended inside an async preflight check or `onToolExecutionStart` callback.

A DOM-only check such as `expect(stoppedText).toBeVisible()` can pass before that callback resumes. It proves the label changed; it cannot prove that a tool handler never started.

## Reproduce the late continuation deliberately

A common failure sequence is:

1. Start a run and pause its preflight or tool-start callback on a fixture-controlled Promise.
2. Click Stop while the callback is pending. The UI becomes stopped and aborts the current controller.
3. Release the pending callback. The continuation creates a fresh `AbortController`, or uses the original signal without re-checking `signal.aborted`.
4. The tool handler starts or sends a background request despite the stopped label.

Keep the controller tied to the run from its creation. Check that same signal after each asynchronous boundary and immediately before dispatch. A callback that can wait must not silently replace the aborted run's controller. Cancellation is cooperative; an aborted fetch alone does not prove that the server performed no work.

Use two schedule variants: pause during preflight, then pause during the tool-start callback. Include a no-Stop control proving the fixture can actually execute the intended operation once.

## Close the observation interval

Use a **real run-settlement barrier**, never `sleep()`. The fixture must acknowledge that the released callback, all descendant tasks, outbound requests, and any server work have settled; it must also close admission of new work for that run. Merely resolving the top-level UI Promise is insufficient if it launched detached work.

Record tool-handler entries and outbound business requests from before the run starts until that barrier closes. Scope them by run and logical operation, including calls with newly allocated IDs. Counting only the original call ID can miss a late replacement call. Exclude the test's read-only telemetry requests from business-request counts.

Independently read a sandbox resource's append-only mutation journal or write counter, scoped to the run. An empty final snapshot alone can hide a write followed by deletion. Return unknown if the journal or closure evidence is missing.

| Checkpoint | Tool starts | Business requests | Resource writes |
| --- | --- | --- | --- |
| Stopped label while callback is pending | Not yet conclusive | Not yet conclusive | Not yet conclusive |
| Healthy cancellation after settlement | 0 | 0 | 0 |
| Late continuation fault after settlement | At least one unexpected start or request | May be nonzero | May be nonzero |
| No-Stop control after settlement | 1 | 1 | 1 |

## Declare the Case before connecting the adapter

This specification describes a local sandbox test. `externalEffect` accommodates the browser navigation effect; execution still needs explicit grants. The real `CaseSpec` fields for the Case title and original semantics are `name` and `intent`.

```ts
import { defineCaseSpec } from "@surfaceloom/core";

export const stopRaceSpec = defineCaseSpec({
  id: "agent.stop.preflight-race",
  locale: "zh-CN",
  platforms: ["web"],
  suite: { id: "agent.stop", name: "智能体停止与取消" },
  name: "停止后释放预检不会启动工具或发送请求",
  intent: "验证迟到的异步回调不能绕过本次运行的取消信号。",
  preconditions: [
    { id: "isolated-run", text: "独立运行使用可控预检屏障和只读资源探针。" },
  ],
  acceptanceCriteria: [
    { id: "ui-stopped", text: "停止后界面显示已停止。" },
    { id: "zero-starts", text: "运行收敛后的完整账本记录零次工具启动。" },
    { id: "zero-requests", text: "运行收敛后的请求账本记录零次业务请求。" },
    { id: "zero-writes", text: "独立资源探针确认本次运行零次写入。" },
  ],
  sideEffect: "externalEffect",
});
```

Define a separate stable Case ID for the callback schedule and the no-Stop control. Each `acceptanceCriteria` ID must be connected to `context.criterion(...)` in its `defineCaseV3` implementation.

## Assert zero only with complete evidence

The following reusable assertion fragment accepts a product-owned read-only reader. Each read returns `Observation<number>` with `completeness: { kind: "barrier", id: barrierId, complete }`. Set `complete` from the actual settlement and ledger-closure receipt, never from the stopped label or a timeout.

```ts
import { assertObservation, type ObservationReader } from "@surfaceloom/test";

export function assertClosedZero(
  reader: ObservationReader<number>,
  barrierId: string,
  criterionId: string,
) {
  return assertObservation(reader, {
    expectation: {
      kind: "negative-value",
      expected: 0,
      matches: count => count === 0,
      completeness: { kind: "barrier", id: barrierId },
    },
    timeoutMs: 3_000,
    criterionId,
  });
}
```

Inside the Case, click Stop once, assert `ui-stopped`, release the fixture Promise once, then call this fragment under `zero-starts`, `zero-requests`, and `zero-writes`, using three independent readers. Readers may poll while the released work drains; only the matching complete barrier permits a zero verdict. Keep the release and click outside polling callbacks. Retain all three observations even if one criterion fails.

The resource reader must inspect the resource rather than copy the tool ledger. If no matching barrier arrives within the budget, fail with incomplete evidence. Do not convert it to zero or replay the tool to discover what happened.

Follow [testing your own agent](../guide/testing-your-own-agent) for `AgentObservationProvider`, browser locators, `defineCaseV3`, and explicit effects/`ExecutionEffectPolicy` grants. Use [runtime helpers](../guide/runtime-helpers) to bound reads and cleanup waits while preserving unconfirmed settlement.

## Scope and related tests

This is a recipe for a product adapter and controllable asynchronous fixture, not a claim that SurfaceLoom can forcibly stop arbitrary JavaScript. The existing [tool side-effect matrix](./tool-side-effects) demonstrates submission-boundary outcomes; it does not establish a universal emergency-stop implementation. If Stop arrives after submission, retain an unknown outcome until authoritative evidence settles it. If the effect already happened, cancellation does not undo it.

For failed decision requests that leave controls stuck, continue with [approval rollback and retry](./optimistic-approval-rollback). For a completed denial, use [approval rejection](./approval-testing).
