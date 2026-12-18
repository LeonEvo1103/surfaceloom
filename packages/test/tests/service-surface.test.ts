import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import {
  bindAgentRun, createAgentProvider, createHttpLedger, createServiceSurface, defineCaseV3,
  defineExecutionPlan, expectAgent, runCaseV3, type CaseContextV3, type RunCaseV3Options,
} from "@surfaceloom/test";
import { RunnerExecutionAuthority, SurfaceAcquisitionRegistry } from "../src/evidence/index.js";

const spec = {
  id: "engine.delivery", locale: "zh-CN", platforms: ["web"],
  suite: { id: "engine", name: "服务执行契约" },
  name: "验证引擎投递", intent: "通过独立回环收件端验证执行结果与清理回执。",
  preconditions: [{ id: "local", text: "使用独占的本地测试环境。" }],
  acceptanceCriteria: [{ id: "delivered", text: "确认引擎投递结果。" }],
  sideEffect: "reversible",
} as const;
const effect = { resource: "inbox", operation: "execute", boundary: "local",
  securitySensitive: false, recovery: "resettable" } as const;
const surfaces = { engine: { kind: "service", capabilities: [] } } as const;
const config = createServiceSurface("engine");
const released = { id: "surface.service.engine", ownership: "owned", status: "released" };

async function options(t: TestContext): Promise<RunCaseV3Options> {
  const root = await mkdtemp(path.join(os.tmpdir(), "service-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return {
    platform: "web", runnerHostId: "worker", surfaces: [config],
    run: { id: "engine-1", title: "服务契约", app: { id: "engine", name: "测试引擎" },
      hosts: [{ id: "worker", os: "linux" }] },
    stagingDirectory: path.join(root, "stage"), outputDirectory: path.join(root, "report"),
    execution: {}, evidencePolicy: { screenshots: "always" },
  };
}

function service(ctx: CaseContextV3) {
  const target = ctx.surface("engine");
  assert.equal(target.kind, "service");
  return target;
}

test("public service-only run publishes actual acquisition, HTTP proof and LIFO release without a browser",
  async t => {
    const opts = await options(t);
    let signal!: AbortSignal;
    let receiverId!: string;
    const definition = defineCaseV3({ spec, async run(ctx) {
      const target = service(ctx);
      assert.equal(Object.isFrozen(target), true);
      assert.deepEqual(target.capabilities, []);
      assert.equal("perform" in target, false);
      assert.throws(() => ctx.surface("page"), /not acquired/u);
      signal = target.signal;
      assert.equal(signal.aborted, false);
      const ledger = await createHttpLedger(ctx, { resource: "inbox", respond: () => ({ body: "accepted" }) });
      receiverId = ledger.receiverId;
      const inbox = ledger.bind("job");
      const response = await ctx.dispatch({ ...effect, resource: "writer" },
        async () => (await fetch(ledger.url, { method: "POST", signal })).text());
      assert.equal(response, "accepted");
      ctx.evidence.submit({ id: "drain", artifactId: "drain", correlationId: "job",
        content: { kind: "probe", probeId: "writer", resource: "writer", outcome: "observed" } });
      await inbox.seal({ resource: "inbox", runId: "job", receiverId, evidenceIds: ["drain"] });
      const provider = createAgentProvider({ readExternalEffects: inbox.readExternalEffects });
      const run = bindAgentRun({ provider, runId: "job", tools: [], assertion: { timeoutMs: 300 } });
      await ctx.criterion("delivered", () =>
        expectAgent(run.resource("inbox")).toHaveExternalEffectCount(1, { barrier: inbox.barrier }));
    } });
    const plan = defineExecutionPlan({ spec, requirements: { surfaces },
      effects: [effect, { ...effect, resource: "writer" }] });
    const result = await runCaseV3(definition, { ...opts, execution: {
      plan, environment: { platform: "web", host: { os: "linux" }, surfaces },
      policy: { grants: [{ resource: "inbox", operations: ["execute"] },
        { resource: "writer", operations: ["execute"] }] },
    } });
    assert.equal(result.exitCode, 0);
    assert.equal(result.failureOrigin, null);
    assert.equal(signal.aborted, true);
    assert.equal(result.cleanup.status, "passed");
    assert.deepEqual(result.cleanup.outcomes.slice(0, 2), [
      { id: receiverId, ownership: "owned", status: "released" }, released,
    ]);
    const { report, directory } = result.bundle;
    assert.deepEqual(report.run.surfaces, { state: "known", value: [{
      kind: "service", id: "engine", capabilities: [], hostId: { state: "known", value: "worker" },
    }] });
    const attempts = report.tests[0]!.attempts;
    assert.equal(attempts.state, "known");
    const attempt = attempts.items[0]!;
    assert.deepEqual(attempt.executionPlatforms, ["web"]);
    assert.deepEqual(attempt.surfaceIds, { state: "known", value: ["engine"] });
    assert.ok(!attempt.result.artifacts.some(item => item.kind === "screenshot"));
    assert.ok(attempt.result.artifacts.some(item => item.id === receiverId + ".receipts"));
    for (const [i, kind] of ["acquired", "cleanup"].entries()) {
      const item = attempt.result.artifacts.find(a => a.id === `surface.engine.${i + 1}`);
      const artifact = JSON.parse(await readFile(path.join(directory, item!.relativePath!), "utf8"));
      assert.deepEqual(artifact.content.value, { eventKind: kind, outcome: "succeeded" });
      assert.equal(artifact.source.producerId, "surface-provider");
    }
    assert.doesNotMatch(JSON.stringify(report), /chromium|browser\.session/u);
  });

test("reusable service config creates fresh scopes and still enforces criteria and cleanup failures", async t => {
  const signals = new Set<AbortSignal>();
  for (const failure of ["none", "criterion", "cleanup"]) {
    const result = await runCaseV3(defineCaseV3({ spec, async run(ctx) {
      const { signal } = service(ctx);
      signals.add(signal);
      assert.equal(signal.aborted, false);
      if (failure === "cleanup") ctx.registerResource({ id: "engine.process", ownership: "owned",
        cleanup: () => ({ status: "unconfirmed", reason: "Shutdown not confirmed." }) });
      await ctx.criterion("delivered", () => failure !== "criterion");
    } }), await options(t));
    assert.equal(result.exitCode, failure === "none" ? 0 : 1);
    assert.equal(result.failureOrigin, failure === "none" ? null :
      failure === "criterion" ? "business" : "infrastructure");
    assert.ok(result.cleanup.outcomes.some(item => item.id === released.id && item.status === "released"));
    assert.equal(result.cleanup.tainted, failure === "cleanup");
  }
  assert.equal(signals.size, 3);
  assert.ok([...signals].every(signal => signal.aborted));
});

test("Case cancellation reaches the service during the body and cannot pass", async t => {
  const controller = new AbortController();
  let cancelled = false;
  const result = await runCaseV3(defineCaseV3({ spec, async run(ctx) {
    const { signal } = service(ctx);
    await ctx.criterion("delivered", () => true);
    controller.abort();
    cancelled = signal.aborted;
    ctx.acknowledgeCancellation();
  } }), { ...await options(t), execution: { signal: controller.signal, cancellationGraceMs: 500 } });
  assert.ok(cancelled);
  assert.equal(result.exitCode, 1);
  assert.equal(result.failureOrigin, "infrastructure");
  assert.deepEqual(result.cleanup.outcomes[0], released);
});

test("no implicit effect grants or evidence, even with an active service scope", async t => {
  let calls = 0;
  const denied = defineCaseV3({ spec, async run(ctx) {
    await ctx.dispatch(effect, () => { calls++; });
  } });
  const opts = await options(t);
  const result = await runCaseV3(denied, opts);
  assert.equal(result.exitCode, 1);
  assert.equal(result.failureOrigin, "infrastructure");
  assert.equal(calls, 0);
  assert.deepEqual(result.cleanup.outcomes[0], released);
  const passing = defineCaseV3({ spec, async run(ctx) { await ctx.criterion("delivered", () => true); } });
  await assert.rejects(runCaseV3(passing, { ...await options(t),
    requiredEvidence: [{ artifactId: "missing", requireComplete: true }] }), /Required evidence/u);
});

test("rejects empty, forged, duplicate and inconsistent service configurations before the body", async t => {
  const opts = await options(t);
  let calls = 0;
  const definition = defineCaseV3({ spec, run() { calls++; } });
  assert.ok(Object.isFrozen(config));
  assert.throws(() => createServiceSurface("bad id"));
  await assert.rejects(runCaseV3(definition, { ...opts, surfaces: [] }), /at least one real surface/u);
  const getter = { kind: "service", get surfaceId() { calls++; return "engine"; } };
  for (const value of [getter, { kind: "service" }, { ...config, engine: "chromium" },
    { ...config, backend: {} }, { ...config, lease: {} }, { ...config, capabilities: ["browser.dom.inspect"] }]) {
    await assert.rejects(runCaseV3(definition, { ...opts, surfaces: [value as never] }));
  }
  await assert.rejects(runCaseV3(definition, { ...opts, surfaces: [config, config] }), /Duplicate/u);
  await assert.rejects(runCaseV3(definition, { ...opts, runnerHostId: "other" }), /runner host/u);
  await assert.rejects(runCaseV3(definition, { ...opts, platform: "macos" }), /web partition/u);
  assert.throws(() => defineExecutionPlan({ spec, requirements: { surfaces: {
    engine: { kind: "service", capabilities: ["browser.dom.inspect"] },
  } } }));
  const plan = defineExecutionPlan({ spec, requirements: { surfaces } });
  const ui = { page: { kind: "browser", capabilities: [] } } as const;
  await assert.rejects(runCaseV3(definition, { ...opts, execution: {
    plan: defineExecutionPlan({ spec, requirements: { surfaces: ui } }),
    environment: { platform: "web", host: { os: "linux" }, surfaces: ui },
  } }), /requirements/u);
  await assert.rejects(runCaseV3(definition, { ...opts, surfaces: [createServiceSurface("other")],
    execution: { plan } }), /requirements/u);
  await assert.rejects(runCaseV3(definition, { ...opts, execution: { plan, environment: {
    platform: "web", host: { os: "linux" }, surfaces: { engine: { kind: "browser", capabilities: [] } },
  } } }), /environment/u);
  assert.equal(calls, 0);
});

test("service options are snapshotted before async work and GUI acquisition is never marked", async t => {
  const mutable = { ...config };
  let releases = 0;
  const opts = await options(t);
  const pending = runCaseV3(defineCaseV3({ spec, async run(ctx) {
    await ctx.criterion("delivered", () => assert.equal(service(ctx).surfaceId, "engine"));
    ctx.registerResource({ id: "other", ownership: "owned", cleanup: () =>
      ({ status: "unconfirmed", reason: "missing receipt" }) });
  } }), { ...opts, surfaces: [mutable], executionGate: {
    id: "gui.gate", release: async () => { releases++; return { status: "released" }; },
    quarantine: async () => assert.fail("No GUI acquired"),
  } });
  mutable.surfaceId = "different";
  const result = await pending;
  assert.equal(result.exitCode, 1);
  assert.ok(result.cleanup.outcomes.some(item => item.id === released.id && item.status === "released"));
  assert.equal(releases, 1);
});

test("service registry rejects foreign hosts, UI capabilities, wrong platforms and borrowed receipts", () => {
  const scope = new RunnerExecutionAuthority({ reportRunId: "run", runnerHostId: "host" })
    .issue({ caseExecutionId: "case", attemptId: "attempt", ordinal: 1 });
  const registry = new SurfaceAcquisitionRegistry(scope);
  const provider = registry.authorizeProvider("kernel");
  const facts = { kind: "service", surfaceId: "api", scope, executionPlatform: "web", hostId: "host",
    effectiveCapabilities: [], ownership: "owned", cleanup: { status: "confirmed", resource: "api" } } as const;
  for (const change of [{ hostId: "other" }, { effectiveCapabilities: ["browser.dom.inspect"] },
    { executionPlatform: "windows" }, { ownership: "borrowed" }, { cleanup: { status: "notRequired", resource: "api" } },
    { cleanup: { status: "confirmed", resource: "other" } }] as const) {
    assert.throws(() => provider.submit({ ...facts, ...change }));
  }
  provider.submit(facts);
  assert.equal(registry.seal().acquisitions.length, 1);
  assert.throws(() => provider.submit(facts), /seal/u);
});
