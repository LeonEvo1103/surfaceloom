import assert from "node:assert/strict";
import { request, Server } from "node:http";
import test, { type TestContext } from "node:test";
import { once } from "node:events";
import {
  bindAgentRun, createAgentProvider, createHttpLedger, expectAgent, ObservationAssertionError,
  type HttpLedgerOptions, type CaseEvidenceSubmissionV3, type ResourceRegistration,
} from "../src/index.js";

const runId = "run-1";
const resource = "inbox";
const scope = { runId, resource };
const context = { attempt: 1, startedAtMs: 0, deadlineMs: 1, remainingMs: 1 };
const extractRunId = ({ headers }: { headers: Record<string, unknown> }) => headers["x-run"] as string;
const send = (url: string, id = runId, body = "") =>
  fetch(url, { method: "POST", body, headers: { "x-run": id }, signal: AbortSignal.timeout(3000) });

async function setup(t: TestContext, options: Partial<HttpLedgerOptions> = {}) {
  const evidence: CaseEvidenceSubmissionV3[] = [];
  let registered!: ResourceRegistration;
  const ledger = await createHttpLedger({
    dispatch: async (effect, action) => {
      assert.deepEqual(effect, { resource, operation: "execute", recovery: "resettable",
        boundary: "local", securitySensitive: false });
      return action(effect);
    },
    signal: new AbortController().signal, remainingMs: () => 5000,
    registerResource: item => { registered = item; },
    evidence: { submit: item => evidence.push(item), submitImage: () => assert.fail("Unexpected image") },
  }, { resource, ...options });
  t.after(() => ledger.close().catch(() => undefined));
  assert.equal(registered.ownership, "owned");
  assert.equal(registered.id, ledger.receiverId);
  const proof = { ...scope, receiverId: ledger.receiverId, evidenceIds: ["writer.finished"] } as const;
  return { ledger, proof, cleanup: registered.cleanup!, evidence };
}

for (const count of [0, 1, 5]) {
  test(`explicit proof binds ${count} deliveries including pre-bind receipts`, async t => {
    const { ledger, proof, cleanup, evidence } = await setup(t, { reply: { status: 201, json: "ok" } });
    assert.match(ledger.url, /^http:\/\/127\.0\.0\.1:\d+\/http\./u);
    const replies = await Promise.all(Array.from({ length: count }, () => send(ledger.url, runId, "secret-body")));
    for (const reply of replies) {
      assert.equal(reply.status, 201);
      assert.equal(await reply.json(), "ok");
    }
    const inbox = ledger.bind(runId);
    assert.throws(() => ledger.bind("run-2"), /rebound/u);
    const provider = createAgentProvider({ readExternalEffects: inbox.readExternalEffect });
    const run = bindAgentRun({ runId, tools: [], provider, assertion: { timeoutMs: 100 } });
    const target = expectAgent(run.resource(resource));
    await assert.rejects(target.toHaveExternalEffectCount(count, { barrier: inbox.barrier, timeoutMs: 10 }),
      (e: unknown) => e instanceof ObservationAssertionError && e.result.failure?.pendingReason === "incompleteBarrier");
    await inbox.seal(proof);
    const result = await target.toHaveExternalEffectCount(count, { barrier: inbox.barrier });
    assert.deepEqual(result.evidenceIds, [...proof.evidenceIds, evidence[0]!.id]);
    assert.equal(evidence[0]!.completeness?.state, "complete");
    assert.ok(!JSON.stringify(evidence).includes("secret-body"));
    for (const [i, item] of ledger.deliveries().entries()) {
      assert.equal(item.sequence, i + 1);
      assert.equal(item.method, "POST");
      assert.equal(item.path, new URL(ledger.url).pathname);
      assert.equal(item.runId, runId);
      assert.equal(item.bodyBytes, 11);
      assert.equal(item.snippet, undefined);
      assert.ok(item.monotonicMs > 0 && item.wallMs > 0);
      assert.ok(Object.isFrozen(item));
    }
    await assert.rejects(inbox.seal(proof), /sealed/u);
    assert.deepEqual(await cleanup(), { status: "released" });
    await ledger.close();
    await assert.rejects(send(ledger.url));
    assert.equal((await inbox.readExternalEffects(scope, context)).state, "unknown");
  });
}

test("isolation rejects foreign receipts, scopes and drain proofs without guessing zero", async t => {
  const a = await setup(t, { extractRunId });
  const b = await setup(t, { extractRunId });
  assert.notEqual(a.ledger.receiverId, b.ledger.receiverId);
  const inbox = a.ledger.bind(runId);
  for (const change of [{ runId: "other" }, { resource: "other" }, { evidenceIds: [] }, b.proof]) {
    await assert.rejects(inbox.seal({ ...a.proof, ...change } as never), /proof/u);
  }
  await send(a.ledger.url, "other");
  assert.equal(b.ledger.deliveries().length, 0);
  await inbox.seal(a.proof);
  assert.equal((await inbox.readExternalEffects(scope, context)).state, "unknown");
  const other = b.ledger.bind(runId);
  await other.seal(b.proof);
  for (const wrong of [{ ...scope, runId: "other" }, { ...scope, resource: "other" }]) {
    assert.equal((await other.readExternalEffects(wrong, context)).state, "unknown");
  }
  assert.equal((await other.readExternalEffects(scope, context)).state, "available");
});

test("opt-in clipping counts bytes, excludes body from evidence and prevents settlement", async t => {
  const { ledger, proof, evidence } = await setup(t, { snippetBytes: 3 });
  const inbox = ledger.bind(runId);
  await send(ledger.url, runId, "测量");
  assert.equal(ledger.deliveries()[0]?.snippet, "测");
  assert.equal(ledger.deliveries()[0]?.bodyBytes, 6);
  assert.equal(ledger.deliveries()[0]?.truncated, true);
  await inbox.seal(proof);
  assert.equal((await inbox.readExternalEffects(scope, context)).state, "unknown");
  assert.equal(evidence[0]?.completeness?.state, "incomplete");
  assert.ok(!JSON.stringify(evidence).includes("测"));
});

test("late arrival after seal invalidates future reads and runner cleanup even after a passing read", async t => {
  const { ledger, proof, cleanup } = await setup(t);
  const inbox = ledger.bind(runId);
  await inbox.seal(proof);
  assert.equal((await inbox.readExternalEffects(scope, context)).state, "available");
  await send(ledger.url);
  assert.equal((await inbox.readExternalEffects(scope, context)).state, "unknown");
  await assert.rejects(async () => cleanup(), /invalidated/u);
  await assert.rejects(send(ledger.url));
});

test("a partial request blocks sealing and disconnect becomes read-failed", async t => {
  let arrived!: () => void;
  const receiving = new Promise<void>(resolve => { arrived = resolve; });
  const { ledger, proof } = await setup(t, { extractRunId: () => { arrived(); return runId; } });
  const inbox = ledger.bind(runId);
  const req = request(ledger.url, { method: "POST" });
  req.on("error", () => {});
  req.write("partial");
  await receiving;
  await assert.rejects(inbox.seal(proof), /pending/u);
  req.destroy();
  await once(req, "close").catch(() => undefined);
  await send(ledger.url);
  await inbox.seal(proof);
  assert.equal((await inbox.readExternalEffects(scope, context)).state, "read-failed");
});

test("wrong paths and extractor failures cannot be silently discarded", async t => {
  const a = await setup(t);
  assert.equal((await send(a.ledger.url + "/wrong")).status, 404);
  const b = await setup(t, { extractRunId: () => { throw new Error("unreadable"); } });
  assert.equal((await send(b.ledger.url)).status, 500);
  for (const entry of [a, b]) {
    const inbox = entry.ledger.bind(runId);
    await inbox.seal(entry.proof);
    assert.equal((await inbox.readExternalEffects(scope, context)).state, entry === a ? "unknown" : "read-failed");
  }
});

test("a close error is sticky and never yields a released receipt", async t => {
  const { ledger, cleanup } = await setup(t);
  const close = Server.prototype.close;
  t.mock.method(Server.prototype, "close", function(this: Server, cb: (error: Error) => void) {
    return close.call(this, () => cb(new Error("unconfirmed close")));
  });
  await assert.rejects(ledger.close(), /unconfirmed close/u);
  await assert.rejects(async () => cleanup(), /unconfirmed close/u);
  await assert.rejects(send(ledger.url));
});

test("unknown request identity cannot fall back to a later explicit binding", async t => {
  const { ledger, proof } = await setup(t, { extractRunId });
  await fetch(ledger.url, { method: "POST" });
  const inbox = ledger.bind(runId);
  await inbox.seal(proof);
  assert.equal(ledger.deliveries()[0]?.runId, null);
  assert.equal((await inbox.readExternalEffects(scope, context)).state, "unknown");
});

test("bounded history cannot silently undercount on overflow", async t => {
  const { ledger, proof, evidence } = await setup(t);
  const inbox = ledger.bind(runId);
  for (let i = 0; i < 257; i++) assert.equal((await send(ledger.url)).status, 204);
  assert.equal(ledger.deliveries().length, 256);
  await inbox.seal(proof);
  assert.deepEqual(evidence[0]?.completeness, { state: "incomplete", reasons: ["contentTruncated"] });
  assert.equal((await inbox.readExternalEffects(scope, context)).state, "unknown");
});
