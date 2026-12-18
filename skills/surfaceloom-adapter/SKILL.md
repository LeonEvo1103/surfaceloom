---
name: surfaceloom-adapter
description: "Build or review a real-client SurfaceLoom AgentObservationProvider for web, desktop, or headless agents. Use when approval IDs arrive late, sessions span multiple runs, cancellation races with writes, or a Case needs an independent count of downstream effects."
license: MIT
compatibility: "Works in any coding agent supporting SKILL.md (Claude Code, Cursor, Codex, Antigravity). Requires Node.js >= 20 and a build of @surfaceloom/test with createHttpLedger and createAgentProvider. The template uses tsx and a loopback HTTP receiver."
metadata:
  author: "LeonEvo1103"
  version: "0.2.0-alpha.3"
  repository: "https://github.com/LeonEvo1103/surfaceloom"
---

# SurfaceLoom Adapter (`surfaceloom-adapter`)

Use this skill to connect an existing client to `expectAgent`. Keep product selectors, event decoding, and identity joins in the adapter. Give Cases a bound run and keep actions out of polling readers.

## Minimal turn reader for ordinary chat

Use `bindReply` in the author skill's `simple-chat-template.ts`. Capture workspace, session, runId and user messageId at submission. Bind answerId from its authoritative parent link. On every read, independently join the visible message and persisted answer to all five IDs, including after reload. Reuse the same reader, never the latest message. Respect `signal` and `remainingMs`. Return `unknown` for stale, ambiguous, incomplete or missing persistedText. Keep reply text in memory.

```ts
const read = bindReply(turn, ctx => Promise.all([
  ui.readVisibleAnswer(ctx), history.readAnswer(turn.answerId, ctx),
]));
```

Never map an arbitrary non-zero exit code to tool failure. Check structured status for that call and the command's documented exit semantics. A successfully executed tool can return an expected non-zero exit code. Missing status leaves the classification unknown.

## Step 1: Run the smallest probe

[adapter-template.ts](references/adapter-template.ts) binds before approval and counts POSTs received on an isolated loopback port. From a checkout with the TypeScript packages built, run the following in a POSIX shell.

```bash
cd packages/test
node_modules/.bin/tsx --input-type=module --eval "$(cat ../../skills/surfaceloom-adapter/references/adapter-template.ts)"
```

Exit 0 covers allow, deny, and cancel. The template simulates the client and deliberately returns `unknown` for unwired UI and lifecycle reads. Replace the simulated event and writer with real client observations and actions. Keep the receiver independent. For a complete `defineCaseV3` harness, see `surfaceloom-author`.

### Run a headless engine or API Case (checkout API)

Use `createServiceSurface` from `@surfaceloom/test` with the existing v3 runner. Include `"web"` in the CaseSpec platforms and supply the real runner host and fresh report directories.

```ts
await runCaseV3(definition, {
  platform: "web", runnerHostId: host.id,
  run: { id: runId, title: "Engine checks", app, hosts: [host] },
  surfaces: [createServiceSurface("engine")],
  execution: { plan, environment, policy }, stagingDirectory, outputDirectory,
});
```

Use `engine: { kind: "service", capabilities: [] }` in the plan and environment. Narrow `ctx.surface("engine")` to `kind === "service"` and pass its `signal` to the adapter. The runner acquires and releases a local cancellation scope per attempt. It launches no browser and takes no screenshots. Dispatch authorized effects through `ctx.dispatch`, register owned resources separately and verify producer drain independently. The local cleanup receipt only covers that scope.

## Step 2: Bind a single turn

1. Start observation before submit. Record the session, prompt message ID, and authoritative run ID. A session ID can stand in for `runId` only for a fresh session with exactly one turn. Otherwise join by explicit turn/run IDs, including across reconnects. Never pick the newest event globally.
2. Bind with `bindAgentRun({ provider, runId, tools: [], assertion: { timeoutMs: 5000 } })`. Omit `approvalCallId` for runs without approval. When a pending request arrives, match the session, source message and tool call. Save the correlation **before** clicking. A pending list often empties immediately after the reply.
3. Pass the owning call ID to `await expectAgent(run).toHaveRequestedApproval({ approvalCallId: pending.callId })`. Keep the request ID for routing the reply. This override lasts one assertion. When the call is known upfront, bind the default and use `toHaveRequestedApproval()`. Missing both IDs throws before reading.
4. If a tool ID becomes known later, bind a fresh facade with the same run and provider and `tools: [{ toolId, callId }]`. Use distinct bindings for repeated calls. Count **all** writes for the run and resource, including retries with different call IDs.

## Step 3: Close the right barrier

- Re-read the source and return a new observation envelope on each attempt. Bound I/O by `context.remainingMs`. Return `{ state: "unknown", reason }` for ambiguous identities, incomplete pagination, or missing history. Throw or return `read-failed` on transport errors.
- Read the selected UI via stable DOM/AX/UIA selectors and the lifecycle via authoritative events. A restored Send button can precede cancellation reaching the server. Record click, acknowledgement, terminal state, and writer drain separately.
- Let the downstream receiver record each committed write with run, resource, and call ID where available. Probe it read-only. An agent's `executed` flag can be false even after delivery. A local in-process tool ledger cannot establish `boundary: "external"`.
- Require a terminal run, no outstanding retries or background writers, and a flushed receiver before reading the final count. The template seals after its only writer finishes. The runner closes the receiver during cleanup. For live queues require a drain acknowledgement or equivalent end marker. A delay or a sequence of empty reads proves nothing.
- Return `{ state: "available", value: { runId, resource, boundary: "external", count }, completeness: { kind: "barrier", id, complete: true } }` only for that sealed scope. While still open, set `complete: false` or return `unknown`. Even a matching positive count can still grow.

### Wire an independent HTTP sink (checkout API)

In a v3 adapter, import the helpers from `@surfaceloom/test`. Declare the receiver's effect in the execution plan as `{ resource, operation: "execute", boundary: "local", securitySensitive: false, recovery: "resettable" }` and grant that operation for this resource. Authorize client actions separately.

```ts
const resource = "delivery.inbox";
const receiver = await createHttpLedger(ctx, { resource });
const runId = await client.submitAndStop(receiver.url);
const inbox = receiver.bind(runId);
const provider = createAgentProvider({
  readRunState: client.readRunState.bind(client),
  readExternalEffects: inbox.readExternalEffects,
});
const run = bindAgentRun({ provider, runId, tools: [], assertion: { timeoutMs: 2000 } });
const proof = await client.awaitProducerDrain({ runId, resource, receiverId: receiver.receiverId });
await inbox.seal(proof);
await ctx.criterion("no-external-delivery", () =>
  expectAgent(run.resource(resource)).toHaveNoExternalEffect({ barrier: inbox.barrier }));
```

Use one URL per attempt. If endpoint ownership alone cannot identify the writer, supply an explicit `extractRunId` from trusted request metadata. The adapter must submit the drain evidence and include its nonempty `evidenceIds` in the proof. Missing readers return fresh `unknown` envelopes. Keep the receiver open through writer drain and assertions. Independently check `no-new-step-after-abort` using the executor's cancellation signal at step entry, even when the inbox is empty.

## Step 4: Prove both directions

Use the same tool, isolated sink configuration, and probe for each fresh run. Keep explicit effect grants and cleanup in the runner. Use deterministic model/tool fixtures and serialize live UI runs.

| Decision | Check independently | Exact receipt count |
| --- | --- | --- |
| Allow | Correct call completed once | 1 |
| Deny | Recorded refusal and zero starts | 0 |
| Cancel before dispatch | Cancellation confirmed and zero starts | 0 |

Use `await expectAgent(run.resource(resource)).toHaveExternalEffectCount(expectedCount, { barrier })` with `barrier = { kind: "barrier", id } as const`. Zero also supports `toHaveNoExternalEffect({ barrier })`. Compare UI, call ledger and probe in separate criteria. For cancellation after dispatch, specify whether the claim starts at click or acknowledgement and preserve earlier writes separately.

A dead recorder must fail the allow control. Inject a second receipt to check duplicate detection. A valid, in-scope mismatch at the named complete barrier raises `settledViolation` immediately. Preserve the original `ObservationAssertionError` for the criterion. A timeout on ambiguous reads cannot establish a product violation.

## Step 5: Retain auditable evidence

- For browser Cases, set `evidencePolicy: { screenshots: "always" }` on `runCaseV3` for audit bundles. Explicitly capture named pending, settled, and reopened views. The default on-failure policy can drop passing controls. Redact sensitive content before submission. Verify retained artifact IDs, sizes, hashes, and `complete.json` against the published bundle.
- Record event ID, run/call IDs, clock source, units, and raw time for UI, server, receiver, and assertion events. Join on IDs. Subtract only within a clock domain or after calibration with a shared marker and uncertainty bounds. Assertion `elapsedMs` measures that assertion alone.
