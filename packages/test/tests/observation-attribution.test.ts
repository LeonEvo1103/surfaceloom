import assert from "node:assert/strict";
import test from "node:test";
import {
  assertObservation, assertObservationBounded, bindAgentRun, createAgentProvider, expectAgent, ObservationAssertionError,
  type AgentObservationProvider, type ObservationPendingReason,
} from "../src/index.js";
import { recordedFailureOrigin } from "../src/failure-origin.js";

const runId = "run-a";
const resource = "inbox";
const barrier = { kind: "barrier", id: "drain" } as const;
const completeness = { ...barrier, complete: true };
const value = { runId, resource, count: 0, boundary: "external" } as const;
const closed = { state: "available", value, completeness } as const;

function bind(readers: Partial<AgentObservationProvider>) {
  let now = 0;
  const clock = { now: () => now, sleep: async (ms: number) => { now += ms; } };
  return bindAgentRun({ runId, tools: [{ toolId: "post", callId: "call" }],
    provider: createAgentProvider(readers), assertion: { timeoutMs: 2, pollIntervalMs: 1, clock } });
}

async function check(promise: Promise<unknown>, reason: ObservationPendingReason | "settledViolation") {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof ObservationAssertionError);
    const failure = error.result.failure;
    assert.equal(failure?.code, reason === "settledViolation" ? reason : "deadlineExceeded");
    assert.equal(failure?.pendingReason, reason === "settledViolation" ? undefined : reason);
    const business = reason === "settledViolation" || reason === "valueMismatch";
    for (const phase of ["step", "criterion"]) {
      assert.equal(recordedFailureOrigin(phase, error, true), business ? "business" : "infrastructure");
    }
    return true;
  });
}

const cases: [ObservationPendingReason, object][] = [
  ["incompleteBarrier", { state: "available", value }],
  ["incompleteBarrier", { ...closed, completeness: { ...completeness, complete: false } }],
  ["barrierMismatch", { ...closed, completeness: { ...completeness, id: "other" } }],
  ["missingValue", { state: "absent", completeness }],
  ["unknown", { state: "unknown", reason: "missing history" }],
  ["unknown", { ...closed, truncated: true }],
  ["unknown", { ...closed, completeness: { ...completeness, truncated: true } }],
  ["read-failed", { state: "read-failed", error: new Error("offline") }],
  ...[{ runId: "other" }, { resource: "other" }, { boundary: "local" }, { count: -1 }, { truncated: true }]
    .map(fields => ["scopeMismatch", { ...closed, value: { ...value, ...fields } }] as [ObservationPendingReason, object]),
];

for (const [index, [reason, input]] of cases.entries()) {
  test(`ineligible receipt #${index} never proves or disproves a count (${reason})`, async () => {
    const target = expectAgent(bind({ readExternalEffects: () => structuredClone(input) as never }).resource(resource));
    for (const n of [0, 1]) await check(target.toHaveExternalEffectCount(n, { barrier }), reason);
  });
}

test("positive assertions distinguish unrelated runs/calls from valid mismatches and final read loss", async () => {
  const run = bind({
    readRunState: () => ({ state: "available", value: { runId: "other", state: "idle" } }),
    readApproval: () => ({ state: "available", value: { runId, callId: "other", requested: true } }),
    readToolCall: () => ({ state: "available", value: { runId, callId: "other",
      requested: 1, started: 1, completed: 1 } }),
    readExternalEffects: () => ({ ...closed }),
  });
  await check(expectAgent(run).toHaveRunState("idle"), "scopeMismatch");
  await check(expectAgent(run).toHaveRequestedApproval({ approvalCallId: "call" }), "scopeMismatch");
  await check(expectAgent(run.tool("post")).toHaveLifecyclePhase("started"), "scopeMismatch");
  await check(expectAgent(run.resource(resource)).toHaveExternalEffectCount(1, { barrier }), "settledViolation");
  const wrong = { state: "available", value: { runId, state: "running" } } as const;
  await check(expectAgent(bind({ readRunState: () => ({ ...wrong }) })).toHaveRunState("idle"), "valueMismatch");
  await check(expectAgent(bind({ readRunState: (_, { attempt }) => {
    if (attempt === 2) throw new Error("offline");
    return wrong;
  } })).toHaveRunState("idle"), "read-failed");
});

test("omitted capabilities give fresh unknowns and bounded timeouts are not business failures", async () => {
  const run = bind({});
  await check(expectAgent(run).toHaveRunState("idle"), "unknown");
  await check(expectAgent(run.resource(resource)).toHaveNoExternalEffect({ barrier }), "unknown");
  await assert.rejects(assertObservationBounded(() => ({ state: "unknown", reason: "partial" }),
    { timeoutMs: 5, expectation: { kind: "absent", completeness: barrier } }),
  error => recordedFailureOrigin("criterion", error, true) === "infrastructure");
});

test("explicit incomplete positive matches and insufficient interval coverage cannot settle", async () => {
  const run = bind({ readRunState: () => ({ state: "available", value: { runId, state: "idle" },
    completeness: { ...barrier, complete: false } }) });
  await check(expectAgent(run).toHaveRunState("idle"), "incompleteBarrier");
  let now = 10;
  await check(assertObservation(() => ({ state: "absent",
    completeness: { kind: "interval", fromMs: 1, toMs: 9, complete: true } }), {
    timeoutMs: 2, clock: { now: () => now, sleep: async ms => { now += ms; } },
    expectation: { kind: "absent", completeness: { kind: "interval", fromMs: 0, toMs: 10 } },
  }), "incompleteInterval");
});
