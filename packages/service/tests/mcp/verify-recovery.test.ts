import assert from "node:assert/strict";
import test from "node:test";
import { createV3Service } from "../../src/cli/index.js";
import { withLocalClient } from "../../src/mcp/client.js";
import { runRegistered } from "../../src/mcp/run-registered.js";
import { entry, repository } from "./verify-fixture.js";

test("lost run response is recovered by original requestId through the SDK with one dispatch", async t => {
  const { repo, revision } = await repository(t);
  let launches = 0;
  const item = entry();
  const runtime = await createV3Service({ repositoryRoot: repo }, [
    { ...item, options: () => { launches++; return item.options(); } },
  ]);
  t.after(runtime.close);
  const signal = AbortSignal.timeout(15_000);
  let requestId, runCalls = 0, recoveries = 0;
  const run = await withLocalClient(runtime.service, signal, call =>
    runRegistered(async (name, args, active) => {
      const result = await call(name, args, active);
      if (name === "run") {
        runCalls++;
        requestId = args.requestId;
        throw new Error("Dropped after dispatch");
      }
      if (name === "status" && args.kind === "request") {
        assert.equal(args.requestId, requestId);
        recoveries++;
      }
      return result;
    }, revision, new Set(), item.testId, undefined, signal));
  assert.equal(run.requestId, requestId);
  assert.equal(run.outcome, "passed");
  assert.deepEqual([runCalls, recoveries, launches], [1, 1, 1]);
});

test("deadline after dispatch cancels explicitly and polls to terminal with a separate budget", async t => {
  const { repo, revision } = await repository(t);
  const item = entry(undefined, { waitForCancellation: true });
  const runtime = await createV3Service({ repositoryRoot: repo }, [item]);
  t.after(runtime.close);
  const controller = new AbortController();
  const calls: string[] = [];
  await withLocalClient(runtime.service, controller.signal, async call => {
    await assert.rejects(runRegistered(async (name, args, active) => {
      calls.push(name);
      if (name === "cancel") {
        assert.notEqual(active, controller.signal);
        assert.equal(active.aborted, false);
      }
      const result = await call(name, args, active);
      if (name === "run") controller.abort(new Error("Deadline reached"));
      return result;
    }, revision, new Set(), item.testId, undefined, controller.signal), /Deadline|Cleanup unconfirmed/);
  });
  assert.equal(calls.filter(name => name === "cancel").length, 1);
  assert.equal(calls.at(-1), "get_result");
});
