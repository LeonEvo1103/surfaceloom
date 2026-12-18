import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import {
  bindAgentRun, createAgentProvider, expectAgent, ObservationAssertionError,
  type HttpLedgerOptions, type HttpLedgerRequest,
} from "../src/index.js";
import { context, extractRunId, resource, runId, scope, send, setup } from "./http-ledger-fixture.js";

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

test("record before respond, keep pending across out-of-order replies and isolate callback data",
  { timeout: 5000 }, async t => {
    const started = deferred<HttpLedgerRequest>();
    const release = deferred();
    const { ledger, proof, evidence } = await setup(t, { extractRunId, async respond(req) {
      if (req.sequence === 1) {
        started.resolve(req);
        await release.promise;
        return { status: 201, body: "first", headers: { "X-Answer": "custom" } };
      }
      return { body: new Uint8Array([65]), runId: "forged", sequence: 99 };
    } });
    const inbox = ledger.bind(runId);
    const first = send(ledger.url, runId, "payload");
    const req = await started.promise;
    assert.equal(req.path, new URL(ledger.url).pathname);
    assert.equal(req.method, "POST");
    assert.equal(req.headers["x-run"], runId);
    assert.equal(req.signal.aborted, false);
    assert.ok(Object.isFrozen(req) && Object.isFrozen(req.headers));
    assert.equal(Reflect.set(req, "sequence", 9), false);
    assert.equal(Reflect.set(req.headers, "x-run", "forged"), false);
    assert.equal(ledger.deliveries()[0]?.bodyBytes, 7);
    const second = await send(ledger.url);
    assert.equal(second.status, 200);
    assert.equal(await second.text(), "A");
    await assert.rejects(inbox.seal(proof), /pending/u);
    release.resolve();
    const reply = await first;
    assert.equal(reply.status, 201);
    assert.equal(reply.headers.get("x-answer"), "custom");
    assert.equal(await reply.text(), "first");
    await inbox.seal(proof);
    assert.deepEqual(ledger.deliveries().map(item => [item.sequence, item.runId]), [[1, runId], [2, runId]]);
    assert.doesNotMatch(JSON.stringify(evidence), /x-run|payload|forged|custom/u);
    const provider = createAgentProvider({ readExternalEffects: inbox.readExternalEffects });
    const run = bindAgentRun({ runId, tools: [], provider, assertion: { timeoutMs: 100 } });
    await assert.rejects(expectAgent(run.resource(resource)).toHaveNoExternalEffect({ barrier: inbox.barrier }),
      (e: unknown) => e instanceof ObservationAssertionError && e.result.failure?.code === "settledViolation");
  });

for (const status of [302, 307]) {
  test(`follow ${status} with separate, independently attributed receipts`, async t => {
    const destination = await setup(t, { method: status === 307 ? "POST" : "GET" });
    const source = await setup(t, { respond: () => ({ status, headers: { Location: destination.ledger.url } }) });
    const response = await send(source.ledger.url, runId, "body");
    assert.equal(response.status, 204);
    assert.equal(response.url, destination.ledger.url);
    assert.equal(source.ledger.deliveries()[0]?.bodyBytes, 4);
    assert.equal(destination.ledger.deliveries()[0]?.bodyBytes, status === 307 ? 4 : 0);
    for (const { ledger, proof } of [source, destination]) {
      const inbox = ledger.bind(runId);
      await inbox.seal(proof);
      assert.equal(ledger.deliveries().length, 1);
      assert.equal((await inbox.readExternalEffects(scope, context)).state, "available");
    }
  });
}

for (const reason of ["disconnect", "cancel", "close"]) {
  test(`a blocked response observes ${reason} without hiding delivery`, { timeout: 5000 }, async t => {
    const started = deferred<AbortSignal>();
    const stopped = deferred();
    const { ledger, controller, proof, cleanup } = await setup(t, { async respond({ signal }) {
      started.resolve(signal);
      await once(signal, "abort");
      stopped.resolve();
      return {};
    } });
    const inbox = ledger.bind(runId);
    const client = new AbortController();
    const disconnected = assert.rejects(fetch(ledger.url, { method: "POST", signal: client.signal }));
    const signal = await started.promise;
    assert.equal(signal.aborted, false);
    if (reason === "disconnect") client.abort();
    if (reason === "cancel") controller.abort();
    if (reason === "close") await ledger.close();
    await stopped.promise;
    await disconnected;
    assert.equal(signal.aborted, true);
    assert.equal(ledger.deliveries().length, 1);
    if (reason === "disconnect") {
      await inbox.seal(proof);
      const read = await inbox.readExternalEffects(scope, context);
      assert.equal(read.state, "available");
      assert.equal(read.value.count, 1);
      assert.equal(read.completeness?.complete, true);
    }
    assert.deepEqual(await cleanup(), { status: "released" });
  });
}

test("shutdown refuses to confirm a response that ignores cancellation", { timeout: 5000 }, async t => {
  const started = deferred();
  const release = deferred();
  const { ledger, cleanup, controller } = await setup(t, { async respond() {
    started.resolve();
    await release.promise;
    return {};
  } });
  const closed = assert.rejects(send(ledger.url));
  await started.promise;
  controller.abort();
  await closed;
  await assert.rejects(ledger.close(), /did not stop/u);
  release.resolve();
  await assert.rejects(async () => cleanup(), /did not stop/u);
});

test("a blocked late arrival invalidates the sealed ledger immediately and permanently",
  { timeout: 5000 }, async t => {
    const started = deferred();
    const release = deferred();
    const { ledger, proof, cleanup } = await setup(t, { async respond() {
      started.resolve();
      await release.promise;
      return { status: 302, headers: { Location: "/" } };
    } });
    const inbox = ledger.bind(runId);
    await inbox.seal(proof);
    const late = fetch(ledger.url, { method: "POST", redirect: "manual" });
    await started.promise;
    assert.equal((await inbox.readExternalEffects(scope, context)).state, "unknown");
    release.resolve();
    assert.equal((await late).status, 302);
    assert.equal((await inbox.readExternalEffects(scope, context)).state, "unknown");
    await assert.rejects(async () => cleanup(), { code: "settledViolation" });
  });

const failures: Record<string, HttpLedgerOptions["respond"]> = {
  throw: () => { throw new Error("private failure"); },
  reject: async () => { await setImmediate(); throw new Error("private failure"); },
  status: () => ({ status: 103 }),
  header: () => ({ headers: { "X-Test": "bad\nvalue" } }),
  body: () => ({ body: {} as never }),
};
for (const [name, fail] of Object.entries(failures)) {
  test(`respond ${name} leaves a sticky failed ledger and a working server`, async t => {
    const { ledger, evidence, proof } = await setup(t, { respond: req => req.sequence === 1 ? fail!(req) : {} });
    const inbox = ledger.bind(runId);
    const response = await send(ledger.url);
    assert.equal(response.status, 500);
    assert.equal(await response.text(), "");
    assert.equal((await send(ledger.url)).status, 200);
    assert.equal(ledger.deliveries().length, 2);
    await inbox.seal(proof);
    assert.equal((await inbox.readExternalEffects(scope, context)).state, "read-failed");
    assert.equal(evidence[0]?.completeness?.state, "incomplete");
    assert.doesNotMatch(JSON.stringify(evidence), /private failure/u);
  });
}

test("respond cannot override method, path, attribution, truncation or configuration checks", async t => {
  await assert.rejects(setup(t, { respond: true as never }), /function/u);
  await assert.rejects(setup(t, { respond: () => ({}), reply: { status: 202 } }), /reply/u);
  let calls = 0;
  const respond = () => { calls++; return { status: 202, runId, truncated: false }; };
  const { ledger, proof } = await setup(t, { respond });
  assert.equal((await fetch(ledger.url)).status, 404);
  assert.equal((await send(ledger.url + "/wrong")).status, 404);
  assert.equal(calls, 0);
  const inbox = ledger.bind(runId);
  await inbox.seal(proof);
  assert.equal((await inbox.readExternalEffects(scope, context)).state, "unknown");
  for (const options of [{ extractRunId }, { snippetBytes: 1 }]) {
    const entry = await setup(t, { respond, ...options });
    assert.equal((await send(entry.ledger.url, "other", "abc")).status, 202);
    const binding = entry.ledger.bind(runId);
    await binding.seal(entry.proof);
    assert.equal((await binding.readExternalEffects(scope, context)).state, "unknown");
  }
});
