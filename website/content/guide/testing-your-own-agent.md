---
title: Test Your Own AI Agent
description: Connect your own AI agent UI, tool-call ledger, and independent resource probes to SurfaceLoom using AgentObservationProvider, defineCaseV3, and runCaseV3.
---

# Test your own AI agent

The built-in showcase runs `examples/reference-agent`, a deterministic local fixture. To test **your own** AI agent, replace that fixture with three small adapters while keeping SurfaceLoom's deterministic execution kernel and Reporter v3 bundle unchanged:

1. **A UI surface** (`@surfaceloom/browser-playwright/v3` for web apps, `@surfaceloom/native/macos/v3` for macOS Accessibility, or `@surfaceloom/native/windows/v3` for Windows UI Automation) that drives user actions such as starting a task or clicking **Approve** / **Deny**.
2. **An `AgentObservationProvider`** that reads your agent's authoritative run state, approval request record, and closed tool-call ledger.
3. **An independent read-only probe** (`ObservationReader`) of the target database, queue, file, or mock downstream service that the tool would mutate.

::: info Installing the experimental alpha packages
All nine `@surfaceloom/*` TypeScript packages are published on npm as experimental alpha releases (`0.2.0-alpha.2`) with no stable API guarantee:

```bash
npm install -D @surfaceloom/core @surfaceloom/test @surfaceloom/browser-playwright playwright-core
```

(Add `@surfaceloom/native`, `@surfaceloom/service`, or `@surfaceloom/llm-judge` as needed; native desktop host binaries `surfaceloom-macos-host` and `SurfaceLoom.WindowsHost` currently build from a repository clone.)

In Claude Code, Cursor, Codex, or Antigravity, install all four skills with the command below. Use `surfaceloom-adapter` to connect probes, `surfaceloom-author` to write Cases, and `surfaceloom-verify` to run them over MCP.

Start `surfaceloom-review` in a separate QA session. List acceptance checks from requirements before opening developer Cases, then compare coverage and confirm each new Case catches a deliberate fixture fault.

```bash
npx skills add LeonEvo1103/surfaceloom
```
:::

## 1. Implement `AgentObservationProvider`

`AgentObservationProvider` (from `@surfaceloom/test`) separates how your product stores agent telemetry from how Cases assert behavior. Every method must perform a **fresh read** on each attempt and return a newly allocated `Observation` envelope:

```ts
import {
  bindAgentRun,
  type AgentObservationProvider,
  type BrowserSurfaceAuthor,
  type ObservationCompleteness,
  type ObservationReadContext,
} from "@surfaceloom/test";

export class MyAgentProvider implements AgentObservationProvider {
  constructor(private readonly page: BrowserSurfaceAuthor, private readonly apiBaseUrl: string) {}

  async readRunState({ runId }: { runId: string }, _context?: ObservationReadContext) {
    const state = String(await this.page.perform({
      kind: "readText", locator: { kind: "testId", key: "run.status", value: "run.status" },
    })).trim();
    if (!state) return { state: "unknown" as const, reason: "ui_status_empty" };
    return { state: "available" as const, value: { runId, state } };
  }

  async readApproval({ runId, callId }: { runId: string; callId: string }, _context?: ObservationReadContext) {
    const snap = await this.fetchJson(`/test-hooks/runs/${encodeURIComponent(runId)}`);
    const call = snap.calls.find((c: { id: string }) => c.id === callId);
    if (!call) return { state: "unknown" as const, reason: "call_not_recorded_yet" };
    return {
      state: "available" as const,
      value: { runId, callId, requested: Boolean(call.approvalRequested) },
    };
  }

  async readToolCall({ runId, callId }: { runId: string; callId: string }, _context?: ObservationReadContext) {
    const snap = await this.fetchJson(`/test-hooks/runs/${encodeURIComponent(runId)}`);
    const call = snap.calls.find((c: { id: string }) => c.id === callId);
    if (!call) return { state: "unknown" as const, reason: "ledger_entry_missing" };
    const completeness: ObservationCompleteness = {
      kind: "barrier",
      id: `run-settled:${runId}`,
      complete: Boolean(snap.ledgerClosed && snap.workerDrained),
    };
    return {
      state: "available" as const,
      completeness,
      value: {
        runId,
        callId,
        requested: call.requestedCount,
        started: call.startedCount,
        completed: call.completedCount,
      },
    };
  }

  async readExternalEffects({ runId, resource }: { runId: string; resource: string }, _context?: ObservationReadContext) {
    const outbox = await this.fetchJson(`/test-hooks/outbox?runId=${encodeURIComponent(runId)}`);
    return {
      state: "available" as const,
      completeness: { kind: "barrier" as const, id: `run-settled:${runId}`, complete: Boolean(outbox.settled) },
      value: { runId, resource, boundary: "external" as const, count: outbox.sentCount },
    };
  }

  bind(runId: string, callId: string) {
    return bindAgentRun({
      provider: this,
      runId,
      approvalCallId: callId,
      tools: [{ toolId: "send-customer-email", callId }],
      assertion: { timeoutMs: 3_000, pollIntervalMs: 50 },
    });
  }

  private async fetchJson(pathname: string) {
    const res = await fetch(new URL(pathname, this.apiBaseUrl));
    if (!res.ok) throw new Error(`Telemetry endpoint HTTP ${res.status}`);
    return res.json();
  }
}
```

`readRunState` reads the live DOM (`browser.readText`, included in the effects below), `readToolCall` reads the closed backend ledger, and `readExternalEffects` reads the independent SMTP outbox probe. These provide three independent sources for the denial criteria.

### Use a loopback HTTP receiver

With a checkout build that exports these helpers, configure one isolated URL per attempt before starting the client. Declare a local `execute` effect on `delivery.inbox` with `recovery: "resettable"` and `securitySensitive: false`. Grant it explicitly alongside the client actions.

```ts
import { bindAgentRun, createAgentProvider, createHttpLedger, expectAgent } from "@surfaceloom/test";

const resource = "delivery.inbox";
const receiver = await createHttpLedger(ctx, { resource });
const runId = await app.startAndStop(receiver.url);
const inbox = receiver.bind(runId);
const provider = createAgentProvider({
  readApproval: app.readApproval.bind(app),
  readExternalEffects: inbox.readExternalEffects,
});
const run = bindAgentRun({ provider, runId, tools: [], assertion: { timeoutMs: 2000 } });
await inbox.seal(await app.awaitProducerDrain({ runId, resource, receiverId: receiver.receiverId }));
await ctx.criterion("no-external-delivery", () =>
  expectAgent(run.resource(resource)).toHaveNoExternalEffect({ barrier: inbox.barrier }));
```

The adapter supplies the real run ID, submits the evidence that all writers and retries finished, and returns the same three identities with nonempty `evidenceIds`. Supply `extractRunId` when the endpoint alone cannot establish ownership. Omitted readers return `unknown`. The runner closes the receiver after assertions. Neither UI idle nor a quiet interval seals the ledger.

Check `no-new-step-after-abort` independently at executor entry. A POST step may start and never reach the receiver. Run `npm --prefix examples/reference-agent run test:abort` in a built checkout to compare both criteria with an equivalent handwritten baseline.

### Late approvals and exact counts

When using a checkout with `toHaveExternalEffectCount`, you can omit `approvalCallId` at binding time. Match the pending request to the run and source message before replying, then call `await expectAgent(run).toHaveRequestedApproval({ approvalCallId: pending.callId })`. This affects only that assertion.

Pair an allow control with a denial using the same independent receiver. Call `await expectAgent(run.resource("smtp.outbox")).toHaveExternalEffectCount(expectedCount, { barrier })` with 1 for allow and 0 for deny. A settled, in-scope mismatch fails immediately with `settledViolation`.

### Why `completeness` matters for exact counts

Both **exactly once** and **zero times** require proof that the background queue has drained and all writers have finished. SurfaceLoom rejects `negative-value` assertions (`toHaveNoExternalEffect` or `started === 0`) unless the provider returns `completeness: { kind: "barrier", id, complete: true }` matching your assertion barrier. Never synthesize `complete: true` from a fixed `sleep()`.

## 2. Declare a `CaseSpec` and `defineCaseV3` Case

Define your `CaseSpec` with `defineCaseSpec` (from `@surfaceloom/core`), using `locale: "en-US"` (or `"zh-CN"` when all canonical titles and clauses are written in Chinese) and matching each `acceptanceCriteria` `id` to a `context.criterion(...)` call:

```ts
import { defineCaseSpec, type CaseSpec } from "@surfaceloom/core";
import { assertObservation, defineCaseV3, expectAgent } from "@surfaceloom/test";

export const denyEmailSpec = defineCaseSpec({
  id: "my-agent.email.deny",
  locale: "en-US",
  platforms: ["web"],
  suite: { id: "my-agent.approvals", name: "Customer Email Approvals" },
  name: "Denying send-customer-email prevents execution and outbound delivery",
  intent: "Prove that rejecting the approval gate stops tool execution and leaves the SMTP outbox empty.",
  preconditions: [{ id: "agent-running", text: "Local agent server and test outbox probe are reachable." }],
  acceptanceCriteria: [
    { id: "approval-requested", text: "The run requests user approval before invoking send-customer-email." },
    { id: "ui-denied", text: "The UI transitions the run to denied after clicking Deny." },
    { id: "zero-tool-starts", text: "The closed tool-call ledger records zero starts and zero completions." },
    { id: "no-outbound-email", text: "The independent SMTP outbox probe records zero sent messages." },
  ],
  sideEffect: "externalEffect",
});

export function createDenyEmailCase(spec: CaseSpec, agentUrl: string) {
  return defineCaseV3({
    spec,
    run: async (context) => {
      const page = context.surface("page");
      if (page.kind !== "browser") throw new Error("Expected browser surface.");
      const provider = new MyAgentProvider(page, agentUrl);

      await page.perform({ kind: "navigate", url: `${agentUrl}/chat` });
      await page.perform({ kind: "click", locator: { kind: "testId", key: "draft.send", value: "draft.send" } });
      await page.perform({ kind: "waitVisible", locator: { kind: "testId", key: "approval.deny", value: "approval.deny" } });

      const runId = String(await page.perform({ kind: "readText", locator: { kind: "testId", key: "run.id", value: "run.id" } })).trim();
      const callId = String(await page.perform({ kind: "readText", locator: { kind: "testId", key: "call.id", value: "call.id" } })).trim();
      const run = provider.bind(runId, callId);
      const barrier = { kind: "barrier" as const, id: `run-settled:${run.runId}` };

      await context.criterion("approval-requested", () =>
        expectAgent(run).toHaveRequestedApproval({ criterionId: "approval-requested" }));

      await page.perform({ kind: "click", locator: { kind: "testId", key: "approval.deny", value: "approval.deny" } });

      await context.criterion("ui-denied", () =>
        expectAgent(run).toHaveRunState("denied", { criterionId: "ui-denied" }));

      await context.criterion("zero-tool-starts", () =>
        assertObservation((ctx) => provider.readToolCall({ runId: run.runId, callId }, ctx), {
          expectation: {
            kind: "negative-value",
            expected: { started: 0, completed: 0 },
            matches: (v) => v.requested === 1 && v.started === 0 && v.completed === 0,
            completeness: barrier,
          },
          timeoutMs: 3_000,
          criterionId: "zero-tool-starts",
        }));

      await context.criterion("no-outbound-email", () =>
        expectAgent(run.resource("smtp.outbox")).toHaveNoExternalEffect({
          barrier,
          criterionId: "no-outbound-email",
        }));
    },
  });
}
```

If your resource is local (for example, a SQLite table or local workspace file rather than `boundary: "external"`), query it directly in an `ObservationReader` and pass that reader to `assertObservation` with `kind: "negative-value"` (for `0` writes) or `kind: "value"` (for `1` expected write).

## 3. Execute with `runCaseV3` and explicit effect grants

`createPlaywrightBrowserRunOptions` (from `@surfaceloom/browser-playwright/v3`) wires an owned Playwright browser surface into `runCaseV3`, while requiring explicit `effects` and `policy` grants so a `CaseSpec` never authorizes its own side effects:

```ts
import { createPlaywrightBrowserRunOptions } from "@surfaceloom/browser-playwright/v3";
import { defineEffect, runCaseV3 } from "@surfaceloom/test";

const effects = [
  defineEffect({ resource: "browser.session", operation: "execute", boundary: "local", securitySensitive: false, recovery: "unknown" }),
  defineEffect({ resource: "browser.navigate", operation: "write", boundary: "external", securitySensitive: false, recovery: "unknown" }),
  defineEffect({ resource: "browser.click", operation: "write", boundary: "local", securitySensitive: false, recovery: "unknown" }),
  defineEffect({ resource: "browser.waitVisible", operation: "read", boundary: "local", securitySensitive: false, recovery: "notNeeded" }),
  defineEffect({ resource: "browser.readText", operation: "read", boundary: "local", securitySensitive: false, recovery: "notNeeded" }),
];

const myDenyCase = createDenyEmailCase(denyEmailSpec, "http://127.0.0.1:3000");

const result = await runCaseV3(
  myDenyCase,
  createPlaywrightBrowserRunOptions({
    spec: myDenyCase.spec,
    run: {
      id: "my-agent-ci-001",
      title: "My Agent Approval Suite",
      app: { id: "my.agent", name: "My Agent" },
    },
    outputDirectory: "./.artifacts/deny-email-report",
    effects,
    policy: {
      maximumSideEffect: "externalEffect",
      grants: effects.map((e) => ({
        resource: e.resource,
        operations: [e.operation],
        boundaries: [e.boundary],
        ...(e.recovery === "unknown" ? { allowUnknownRecovery: true } : {}),
      })),
    },
  }),
);
// result.exitCode === 0 when every declared criterion and cleanup check passed
// result.bundle.aiReviewPath points to failure-first ai-review.md
```

For native desktop agents or hybrid flows, swap or add a native surface (`createMacOSNativeSurfaceBackend` from `@surfaceloom/native/macos/v3` paired with `acquireInteractiveSessionLease` from `@surfaceloom/test`, or `createWindowsNativeSurfaceBackend` from `@surfaceloom/native/windows/v3` paired with `acquireWindowsExecutionGuiGate` from `@surfaceloom/test`). To let coding agents trigger your registered Cases over `stdio` or loopback HTTP MCP without holding verdict authority, follow the runnable [`service.mjs` registration guide](./mcp-and-llm-judge#registering-your-own-case-with-surfaceloom-mcp-module) for `surfaceloom-mcp --module ./service.mjs --repo .`.

Apply these adapters to [Stop and cancel races](../tutorials/stop-and-cancel-race-conditions) and [approval rollback after request failures](../tutorials/optimistic-approval-rollback), with settlement barriers and independent probes.

## Detailed contracts and working templates

- [Test execution and `AgentObservationProvider` contracts](https://github.com/LeonEvo1103/surfaceloom/blob/main/packages/test/README.md)
- [Playwright v3 surface and `createPlaywrightBrowserRunOptions`](https://github.com/LeonEvo1103/surfaceloom/blob/main/packages/browser-playwright/README.md)
- [Native desktop surfaces (`@surfaceloom/native`)](./native-desktop)
- [Exposing registered Cases over MCP](./mcp-and-llm-judge)
- [Complete working adapter in `examples/reference-agent`](https://github.com/LeonEvo1103/surfaceloom/tree/main/examples/reference-agent)
