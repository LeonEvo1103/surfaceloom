import assert from "node:assert/strict";
import test from "node:test";
import {
  bindAgentRun, expectAgent, ObservationAssertionError, type AgentObservationProvider,
} from "../src/index.js";

const runId = "run-a";
const resource = "inbox";
const barrier = { kind: "barrier", id: "run-a.closed" } as const;
const closed = { ...barrier, complete: true };
const effect = { runId, resource, boundary: "external", count: 1 } as const;

function probe(readExternalEffects: AgentObservationProvider["readExternalEffects"]) {
  const unused = () => ({ state: "unknown" as const, reason: "unused" });
  let now = 0;
  const clock = { now: () => now, sleep: async (ms: number) => { now += ms; } };
  const run = bindAgentRun({ runId, tools: [],
    provider: { readExternalEffects, readApproval: unused, readRunState: unused, readToolCall: unused },
    assertion: { timeoutMs: 10, pollIntervalMs: 1, clock } });
  return expectAgent(run.resource(resource));
}

test("exact external counts wait for closure even when the open count matches", async () => {
  for (const count of [0, 1, 3]) {
    const target = probe((scope, { attempt }) => {
      assert.deepEqual(scope, { runId, resource });
      return { state: "available", value: { ...effect, count: attempt === 2 ? count + 1 : count },
        completeness: { ...barrier, complete: attempt === 3 } };
    });
    const result = await target.toHaveExternalEffectCount(count, { barrier });
    assert.equal(result.attempts, 3);
    assert.equal(result.status, "passed");
    assert.deepEqual(result.completeness, barrier);
    if (count === 0) {
      const legacy = await target.toHaveNoExternalEffect({ barrier });
      assert.deepEqual(legacy.expected, result.expected);
      assert.equal(legacy.attempts, result.attempts);
    }
  }
});

test("ambiguous or unrelated evidence can neither prove nor disprove exact counts", async () => {
  for (const snapshot of [
    { state: "unknown", reason: "missing page" },
    { state: "read-failed", error: { code: "offline", message: "probe offline" } },
    { state: "absent", completeness: closed },
    { state: "available", value: effect },
    { state: "available", value: effect, completeness: { ...closed, id: "other.closed" } },
    ...[
      { ...effect, runId: "other" }, { ...effect, resource: "other", count: 2 },
      { ...effect, boundary: "local" }, { ...effect, count: -1 }, { ...effect, count: 1.5 },
      { ...effect, count: Number.MAX_SAFE_INTEGER + 1 },
    ].map(value => ({ state: "available", value, completeness: closed })),
  ]) {
    const target = probe(() => structuredClone(snapshot) as never);
    await assert.rejects(target.toHaveExternalEffectCount(1, { barrier, timeoutMs: 2 }),
      (error: unknown) => error instanceof ObservationAssertionError
        && error.result.status === "timedOut" && error.result.attempts === 2);
  }
});

test("invalid count and barrier arguments fail before any read", () => {
  let reads = 0;
  const target = probe(() => {
    reads++;
    return { state: "available", value: effect, completeness: closed };
  });
  for (const count of [-1, 0.1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, "1" as never]) {
    assert.throws(() => target.toHaveExternalEffectCount(count, { barrier }), /nonnegative safe integer/u);
  }
  for (const invalid of [undefined, closed, { kind: "interval", fromMs: 0, toMs: 1 }]) {
    assert.throws(() => target.toHaveExternalEffectCount(1, { barrier: invalid as never }),
      /named completion barrier/u);
  }
  assert.equal(reads, 0);
});
