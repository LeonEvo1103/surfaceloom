import { readFile } from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import * as dist from "../dist/index.js";
import * as src from "../src/index.js";
import { executeCaseWithRunnerContext as execute } from "../src/execute.js";
import { run as runV3 } from "./runner-v3-final-screenshot-fixture.js";
import { spec, validReport } from "./support.js";

const expectation = { kind: "value", expected: true, matches: (value: boolean) => value } as const;
const available = () => ({ state: "available", value: true } as const);
const unreadable = () => { throw new Error("reader offline"); };
const bounded = { expectation, timeoutMs: 0 };
const linked = { id: "check", title: "检查结果", criterionIds: ["verified"] };

function options() {
  let now = 0;
  const clock = { now: () => now, sleep: async (ms: number) => { now += ms; } };
  return { expectation, timeoutMs: 5, clock };
}

const mismatch = () => ({ state: "available", value: false } as const);
const pass = () => src.assertObservation(available, options());
const failedWait = () => src.waitForObservation(unreadable, options());
const swallow = async (fn: () => unknown) => { try { await fn(); } catch { /* author ignored it */ } };

/** Retries the same reader and expectation after the observed value becomes true. */
async function retried() {
  let ready = false;
  const flaky = () => ({ state: "available", value: ready } as const);
  await swallow(() => src.assertObservation(flaky, options()));
  ready = true;
  await src.assertObservation(flaky, options());
}

/** A clock that waits for the test to open it; a jump past the timeout forces the next poll to time out. */
function gated(jumpMs?: number) {
  let now = 0;
  let open!: () => void;
  const gate = new Promise<void>((resolve) => { open = resolve; });
  const clock = { now: () => now, sleep: async (ms: number) => { await gate; now += jumpMs ?? ms; } };
  return { open, options: { expectation, timeoutMs: 100, clock } };
}

async function run(body: Parameters<typeof execute>[2]) {
  const { report, failureOrigin } = await execute({ spec: spec(), run() {} }, { platform: "web" }, body);
  validReport(report);
  return { ...report.result, failureOrigin,
    checks: report.result.steps.filter((step) => step.criterionIds?.length) };
}

for (const kind of ["criterion", "step"] as const) {
  const check = (fn: () => unknown) => run(async (ctx) => {
    if (kind === "step") await ctx.step(linked, fn);
    else await ctx.criterion("verified", fn);
  });

  for (const value of [false, Promise.resolve(false)]) test(kind +
    (value === false ? " rejects false once" : " rejects promised false once"), async () => {
    const result = await check(() => value);
    assert.equal(result.status, "failed");
    assert.equal(result.error?.category, kind);
    assert.match(result.error!.message, /false/);
    assert.equal(result.steps.filter((s) => s.status === "failed").length, 1);
  });

  for (const [label, fn] of Object.entries({
    ignored: async () => { await failedWait(); },
    returned: failedWait,
    mixed: async () => { await failedWait(); await pass(); },
    reversed: async () => { await pass(); await failedWait(); },
  })) test(kind + " rejects " + label + " failed wait", async () => {
    const result = await check(fn);
    assert.equal(result.status, "failed");
    assert.equal(result.failureOrigin, "infrastructure");
    assert.equal(result.error?.expected, true);
    assert.match(String(result.error?.actual), /reader offline/);
    assert.equal(JSON.parse(result.checks[0]!.diagnostic!).details.data.failure.pendingReason, "read-failed");
  });

  test(kind + " retains the last unrecovered throw", async () => {
    const result = await check(async () => {
      await pass();
      await swallow(() => src.assertObservationBounded(available, bounded));
    });
    assert.equal(result.status, "failed");
    assert.equal(result.failureOrigin, "infrastructure");
    assert.equal(result.error?.expected, true);
    assert.equal(JSON.parse(result.checks[0]!.diagnostic!).details.data.status, "timedOut");
  });

  test(kind + " rejects a caught failure followed by a different passing check", async () => {
    const result = await check(async () => {
      await swallow(() => src.assertObservation(mismatch, options()));
      await pass();
    });
    assert.equal(result.status, "failed");
    assert.equal(result.failureOrigin, "business");
    assert.equal(result.error?.actual, false);
  });

  test(kind + " passes with a visible warning only after the same check passes on retry", async () => {
    const result = await check(async () => {
      await swallow(() => src.assertObservationBounded(available, bounded));
      await pass();
    });
    assert.equal(result.status, "passed");
    assert.equal(result.failureOrigin, null);
    assert.equal(result.error, undefined);
    assert.match(result.checks[0]!.diagnostic!, /warning.*managed/i);
  });
}

const agent = () => src.expectAgent(src.bindAgentRun({ runId: "run", tools: [], assertion: options(),
  provider: src.createAgentProvider({ readRunState: unreadable }) }));

test("swallowed Agent read failure retains its exact error and origin", async () => {
  let original: unknown, recorded: unknown;
  const result = await run(async (ctx) => {
    try {
      await ctx.criterion("verified", async () => {
        try { await agent().toHaveRunState("ready"); } catch (error) { original = error; }
      });
    } catch (error) { recorded = error; }
  });
  assert.equal(result.status, "failed");
  assert.ok(original instanceof src.ObservationAssertionError);
  assert.equal(recorded, original);
  assert.equal(result.failureOrigin, "infrastructure");
  assert.deepEqual(result.error?.expected, { runId: "run", state: "ready" });
  assert.match(String(result.error?.actual), /reader offline/);
});

for (const [label, fn] of Object.entries({
  approvalCallId: () => agent().toHaveRequestedApproval(),
  nonnegative: () => src.assertAgentResourceExternalEffectCount(src.createAgentProvider({}),
    { runId: "r", resource: "x" }, -1, { timeoutMs: 1, completeness: { kind: "barrier", id: "b" } }),
  timeoutMs: () => src.assertObservation(available, { ...options(), timeoutMs: -1 }),
})) test("caught pre-poll validation preserves " + label + " and original attribution", async () => {
  if (label === "approvalCallId") assert.throws(fn, /approvalCallId/);
  const direct = await run(async (ctx) => { await ctx.criterion<unknown>("verified", fn); });
  const caught = await run(async (ctx) => { await ctx.criterion("verified", () => swallow(fn)); });
  assert.equal(caught.status, "failed");
  assert.match(caught.error!.message, new RegExp(label));
  assert.equal(caught.failureOrigin, direct.failureOrigin);
});

test("a failed matcher cannot be rescued by a nested criterion", async () => {
  const result = await run(async (ctx) => { await ctx.criterion("verified", async () => {
    await src.waitForObservation(available, { ...options(), expectation: { ...expectation, matches: unreadable } });
    await ctx.criterion("verified", pass);
  }); });
  assert.deepEqual(result.checks.map((s) => s.status), ["failed", "passed"]);
  assert.equal(JSON.parse(result.checks[0]!.diagnostic!).details.data.status, "failed");
});

test("bounded wait cancellation survives a later successful assertion", async () => {
  const result = await run(async (ctx) => {
    await ctx.criterion("verified", async () => {
      await src.waitForObservationBounded(available, { expectation, timeoutMs: 100, signal: AbortSignal.abort() });
      await pass();
    });
  });
  assert.equal(result.status, "failed");
  assert.equal(result.failureOrigin, "infrastructure");
  assert.equal(JSON.parse(result.checks[0]!.diagnostic!).details.data.status, "cancelled");
});

test("pending defeats a retry, late rejection stays in the closed scope", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const result = await run(async (ctx) => {
    await swallow(() => ctx.criterion("verified", async () => {
      await retried();
      void src.assertObservation(async () => { await gate; return unreadable(); }, options());
    }));
    await ctx.criterion("verified", async () => { release(); await nextTurn(); });
  });
  assert.equal(result.status, "failed");
  assert.match(result.error!.message, /pending|await/i);
  assert.deepEqual(result.checks.map((s) => s.status), ["failed", "passed"]);
  assert.equal(result.checks[1]!.diagnostic, undefined);
});

test("parallel scopes isolate throws from passing checks", async () => {
  const result = await run(async (ctx) => {
    await Promise.allSettled([
      ctx.criterion("verified", async () => {
        await swallow(() => src.assertObservation(unreadable, options()));
        await nextTurn();
      }),
      ctx.criterion("verified", async () => { await nextTurn(); await pass(); }),
    ]);
  });
  assert.deepEqual(result.checks.map((s) => s.status), ["failed", "passed"]);
  assert.equal(result.checks[1]!.diagnostic, undefined);
});

for (const order of ["failure first", "pass first"] as const) {
  test("parallel runs of the same check never recover each other: " + order, async () => {
    const failing = gated(1000);
    const passing = gated();
    let ready = false;
    const reader = () => ({ state: "available", value: ready } as const);
    const result = await run(async (ctx) => { await ctx.criterion("verified", async () => {
      const first = swallow(() => src.assertObservation(reader, failing.options));
      const second = src.assertObservation(reader, passing.options);
      await nextTurn();
      if (order === "failure first") {
        failing.open(); await first;
        ready = true; passing.open(); await second;
      } else {
        ready = true; passing.open(); await second;
        ready = false; failing.open(); await first;
      }
    }); });
    assert.equal(result.status, "failed");
    assert.equal(result.failureOrigin, "business");
    assert.equal(result.checks[0]!.diagnostic?.startsWith("⚠️"), false);
  });
}

test("Agent retries match by provider and expected scope, not by any later pass", async () => {
  let state = "running";
  const provider = src.createAgentProvider({
    readRunState: (scope) => ({ state: "available", value: { ...scope, state } }),
  });
  const bound = () => src.expectAgent(src.bindAgentRun({ runId: "run", tools: [], assertion: options(), provider }));
  const other = await run(async (ctx) => { await ctx.criterion("verified", async () => {
    await swallow(() => bound().toHaveRunState("completed"));
    await bound().toHaveRunState("running");
  }); });
  assert.equal(other.status, "failed");
  assert.deepEqual(other.error?.expected, { runId: "run", state: "completed" });
  const same = await run(async (ctx) => { await ctx.criterion("verified", async () => {
    await swallow(() => bound().toHaveRunState("completed"));
    state = "completed";
    await bound().toHaveRunState("completed");
  }); });
  assert.equal(same.status, "passed");
  assert.match(same.checks[0]!.diagnostic!, /retry of the same managed check/);
});

test("recovering one caught failure leaves other caught failures in force", async () => {
  const result = await run(async (ctx) => { await ctx.criterion("verified", async () => {
    await swallow(() => src.assertObservation(unreadable, options()));
    await retried();
  }); });
  assert.equal(result.status, "failed");
  assert.match(String(result.error?.actual), /reader offline/);
});

test("a caught setup error cannot be recovered by a later pass", async () => {
  const result = await run(async (ctx) => { await ctx.criterion("verified", async () => {
    await swallow(() => agent().toHaveRequestedApproval());
    await pass();
  }); });
  assert.equal(result.status, "failed");
  assert.match(result.error!.message, /approvalCallId/);
});

test("custom assertions, unlinked steps and best-effort diagnostics remain valid", async () => {
  const result = await run(async (ctx) => {
    await failedWait();
    assert.equal(await ctx.step({ id: "read", title: "读取" }, () => false), false);
    await ctx.criterion("verified", () => assert.equal(2 + 2, 4));
    await ctx.criterion("verified", () => src.captureBoundedDiagnostic(failedWait, { timeoutMs: 100 }));
  });
  assert.equal(result.status, "passed");
  assert.ok(result.checks.every((step) => step.diagnostic === undefined));
});

test("runner-only Judge pending step covers its criterion", async () => {
  const result = await run(async (_, internals) => { await internals.judgePending("route", "verified"); });
  assert.equal(result.status, "passed");
  assert.equal(result.checks[0]!.id, "surfaceloom.judge.pending.route");
});

test("authors cannot reserve Judge coverage", async () => {
  const result = await run(async (ctx) => {
    await ctx.step({ ...linked, id: "surfaceloom.judge.pending.route" }, () => undefined);
  });
  assert.equal(result.status, "failed");
  assert.equal(result.error?.category, "authoring");
});

test("dist assertion shares src scope and structured mismatch metadata", async () => {
  assert.notEqual(src.assertObservation, dist.assertObservation);
  const result = await run(async (ctx) => {
    await ctx.criterion("verified", () => swallow(() =>
      dist.assertObservation(() => ({ state: "available", value: false }), options())));
  });
  assert.equal(result.status, "failed");
  assert.equal(result.failureOrigin, "business");
  assert.equal(result.error?.expected, true);
  assert.equal(result.error?.actual, false);
  assert.equal(JSON.parse(result.checks[0]!.diagnostic!).details.kind, "observationAssertion");
});

test("direct dist bounded timeout keeps infrastructure origin and diagnostic in src", async () => {
  const result = await run(async (ctx) => { await ctx.criterion("verified", () =>
    dist.assertObservationBounded(available, bounded)); });
  assert.equal(result.failureOrigin, "infrastructure");
  assert.equal(result.error?.expected, true);
  assert.equal(JSON.parse(result.checks[0]!.diagnostic!).details.kind, "boundedObservationAssertion");
});

test("only the outer deadline decides a bounded tie, even when the inner poll passed", async () => {
  let now = 0;
  const result = await run(async (ctx) => {
    await ctx.criterion("verified", async () => {
      const receipt = await src.waitForObservationBounded(() => { now = 10; return available(); }, {
        expectation, timeoutMs: 10, clock: { now: () => now, schedule: () => () => {} },
      });
      assert.equal(receipt.assertion?.status, "passed");
      assert.equal(receipt.status, "timedOut");
    });
  });
  assert.equal(result.failureOrigin, "infrastructure");
  assert.equal(JSON.parse(result.checks[0]!.diagnostic!).details.kind, "boundedObservationAssertion");
});

test("v3 renders retry warnings and captures only hard failures once", async (t) => {
  const { events, result } = await runV3(t, { body: async (ctx) => {
    await ctx.criterion("verified", () => retried());
  } });
  assert.equal(result.exitCode, 0);
  assert.ok(!events.includes("screenshot"));
  for (const name of ["report.json", "index.html", "ai-review.md"]) {
    assert.match(await readFile(path.join(result.bundle.directory, name), "utf8"), /Warning.*managed/);
  }
  const red = await runV3(t, { body: async (ctx) => { await ctx.step(linked, failedWait); } });
  assert.equal(red.result.failureOrigin, "infrastructure");
  assert.equal(red.events.filter((event) => event === "screenshot").length, 1);
});
