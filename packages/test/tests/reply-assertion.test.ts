import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { expectReply, type ReplySnapshot, type BoundedObservationReader } from "../dist/index.js";
import { run, type CaseBody } from "./runner-v3-final-screenshot-fixture.js";

type Reader = BoundedObservationReader<ReplySnapshot>;
const answer = "private-reply";
const snapshot = {
  runId: "private-run", userMessageId: "private-question", answerId: "private-answer",
  visibleText: answer, persistedText: answer,
};
const available = (value = snapshot) => ({ state: "available", value } as const);
const read: Reader = () => available();
const options = { timeoutMs: 120, mode: "equals" } as const;
const check = (reader: Reader): CaseBody => (ctx) => expectReply(ctx, "verified", reader, answer, options);

test("a direct reply establishes criterion coverage with fresh visible and persisted reads", async (t) => {
  let reads = 0;
  const { result } = await run(t, { body: (ctx) => expectReply(ctx, "verified", ({ signal, remainingMs }) => {
    assert.ok(!signal.aborted && remainingMs <= 500);
    if (++reads === 1) return { state: "unknown", reason: "pending" };
    return available();
  }, "reply", { mode: "contains", timeoutMs: 500 }) });
  assert.equal(result.exitCode, 0);
  assert.equal(reads, 2);
});

test("omitting timeoutMs gives expectReply 30 seconds capped by the remaining Case budget", async (t) => {
  t.mock.method(performance, "now", () => 0);
  for (const [caseTimeoutMs, expectedMs] of [[60_000, 30_000], [12_000, 12_000]] as const) {
    let budget: { timeoutMs: number; remainingMs: number } | undefined;
    const { result } = await run(t, { timeoutMs: caseTimeoutMs, body: (ctx) =>
      expectReply(ctx, "verified", ({ startedAtMs, deadlineMs, remainingMs }) => {
        budget = { timeoutMs: deadlineMs - startedAtMs, remainingMs };
        return available();
      }, answer) });
    assert.equal(result.exitCode, 0);
    assert.deepEqual(budget, { timeoutMs: expectedMs, remainingMs: expectedMs });
  }
});

test("a global regex matches each source independently without changing caller state", async (t) => {
  const regex = /PRIVATE-reply/gi;
  regex.lastIndex = 3;
  const { result } = await run(t, { body: (ctx) => expectReply(ctx, "verified", read, regex) });
  assert.equal(result.exitCode, 0);
  assert.equal(regex.lastIndex, 3);
});

// Only the product reader can establish turn ownership; the same text alone is insufficient.
const bound = { workspace: "current", session: "selected", ...snapshot };
function turnReader(observed: typeof bound): Reader {
  return () => {
    for (const id of ["workspace", "session", "runId", "userMessageId", "answerId"] as const) {
      if (observed[id] !== bound[id]) return { state: "unknown", reason: "private-unbound" };
    }
    return available(observed);
  };
}

const unavailable: Record<string, Reader> = {
  "stale message": turnReader({ ...bound, userMessageId: "old" }),
  "wrong workspace": turnReader({ ...bound, workspace: "other" }),
  "wrong session": turnReader({ ...bound, session: "other" }),
  "wrong run": turnReader({ ...bound, runId: "old" }),
  "different answer after reload": turnReader({ ...bound, answerId: "old" }),
  "missing answer id": () => available({ ...snapshot, answerId: "" }),
  "missing persistedText": () => available({ ...snapshot, persistedText: undefined } as unknown as ReplySnapshot),
  "empty persistedText": () => available({ ...snapshot, persistedText: " " }),
  "absent message": () => ({ state: "absent" }),
  "truncated reply": () => ({ ...available(), truncated: true }),
  "incomplete read": () => ({ ...available(), completeness: { kind: "barrier", id: "private-id", complete: false } }),
  "reader exception": () => { throw new Error("private-error"); },
  "read failure": () => ({ state: "read-failed", error: "private-error" }),
};
for (const [label, reader] of Object.entries(unavailable)) {
  test(label + " cannot pass or establish a business mismatch", async (t) => {
    const { result } = await run(t, { body: check(reader) });
    assert.equal(result.exitCode, 1);
    assert.equal(result.failureOrigin, "infrastructure");
    assert.doesNotMatch(JSON.stringify(result.bundle.report), /private-/);
  });
}

for (const field of ["visibleText", "persistedText"] as const) {
  test(field + " mismatch fails even if swallowed and leaves only sanitized diagnostics", async (t) => {
    const { result } = await run(t, { body: async (ctx) => {
      await ctx.criterion("verified", async () => {
        const mismatch = () => ({ ...available({ ...snapshot, [field]: "private-wrong" }), evidenceIds: ["private-id"] });
        await assert.rejects(expectReply(ctx, "verified", mismatch, answer, options), /Observation assertion/);
      });
    } });
    assert.equal(result.exitCode, 1);
    assert.equal(result.failureOrigin, "business");
    const report = JSON.stringify(result.bundle.report);
    assert.match(report, /equals/);
    assert.match(report, /valueMismatch/);
    for (const file of ["report.json", "ai-review.md", "index.html"]) {
      assert.doesNotMatch(await readFile(path.join(result.bundle.directory, file), "utf8"), /private-/);
    }
  });
}

for (const retry of ["same", "different reader", "different text", "different mode", "different regex flags"]) {
  test("caught assertion retried with " + retry, async (t) => {
    const { result } = await run(t, { body: (ctx) => ctx.criterion("verified", async () => {
      let ready = false;
      const reader: Reader = () => ready ? available() : available({ ...snapshot, visibleText: "wrong" });
      if (retry === "different regex flags") {
        await assert.rejects(expectReply(ctx, "verified", reader, /private-reply/, { timeoutMs: 40 }));
        ready = true;
        return expectReply(ctx, "verified", reader, /private-reply/i);
      }
      await assert.rejects(expectReply(ctx, "verified", reader, retry === "different text" ? "other" : answer, options));
      ready = true;
      await expectReply(ctx, "verified", retry === "different reader" ? read : reader, answer,
        { mode: retry === "different mode" ? "contains" : "equals" });
    }) });
    assert.equal(result.exitCode, retry === "same" ? 0 : 1);
    if (retry === "same") assert.match(JSON.stringify(result.bundle.report), /Warning.*managed/);
    else assert.equal(result.failureOrigin, "business");
  });
}

test("an unresponsive reader receives cancellation and fails within its own budget", async (t) => {
  let signal: AbortSignal | undefined;
  const { result } = await run(t, { body: check((context) => {
    signal = context.signal;
    return new Promise<never>(() => {});
  }) });
  assert.equal(signal?.aborted, true);
  assert.equal(result.failureOrigin, "infrastructure");
  assert.match(JSON.stringify(result.bundle.report), /observationAssertion/);
  assert.equal(result.cleanup.status, "passed");
});

test("a caught standalone criterion failure is still recorded", async (t) => {
  const { result } = await run(t, { body: async (ctx) => {
    await assert.rejects(expectReply(ctx, "verified", read, "wrong", options));
    await expectReply(ctx, "verified", read, answer);
  } });
  assert.equal(result.failureOrigin, "business");
});

test("a linked step detects a missing await before a late pass", async (t) => {
  const { result } = await run(t, { body: (ctx) => ctx.step({
    id: "check", title: "本轮回复", criterionIds: ["verified"],
  }, () => { void expectReply(ctx, "verified", read, answer); }) });
  assert.equal(result.failureOrigin, "infrastructure");
  assert.match(JSON.stringify(result.bundle.report), /still pending/);
});

test("an active criterion cannot stand in for a different undeclared ID", async (t) => {
  const { result } = await run(t, { body: (ctx) => ctx.criterion("verified", () =>
    expectReply(ctx, "undeclared", read, answer)) });
  assert.equal(result.exitCode, 1);
  assert.match(JSON.stringify(result.bundle.report), /Unknown acceptance criterion/);
});

test("cancelling the Case aborts pending work without another real read", async (t) => {
  let reads = 0;
  const stop = new AbortController();
  const { result } = await run(t, { body: (ctx) => expectReply({ ...ctx, signal: stop.signal }, "verified",
    ({ signal }) => {
      reads++;
      stop.abort();
      assert.ok(signal.aborted);
      return available();
    }, answer) });
  assert.equal(reads, 1);
  assert.equal(result.failureOrigin, "infrastructure");
});

test("equals cannot be weakened to contains to recover a substring mismatch", async (t) => {
  const { result } = await run(t, { body: (ctx) => ctx.criterion("verified", async () => {
    await assert.rejects(expectReply(ctx, "verified", read, "reply", options), /Observation assertion/);
    await expectReply(ctx, "verified", read, "reply", { mode: "contains" });
  }) });
  assert.equal(result.failureOrigin, "business");
});

test("a swallowed setup error cannot be repaired with valid reply text", async (t) => {
  const { result } = await run(t, { body: (ctx) => ctx.criterion("verified", async () => {
    assert.throws(() => expectReply(ctx, "verified", read, " "), /nonempty/);
    await expectReply(ctx, "verified", read, answer);
  }) });
  assert.equal(result.exitCode, 1);
  assert.match(JSON.stringify(result.bundle.report), /nonempty/);
});
