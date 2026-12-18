import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { createHttpLedger, type HttpLedgerOptions, type CaseEvidenceSubmissionV3,
  type ResourceRegistration } from "../src/index.js";

export const runId = "run-1";
export const resource = "inbox";
export const scope = { runId, resource };
export const context = { attempt: 1, startedAtMs: 0, deadlineMs: 1, remainingMs: 1 };
export const extractRunId = ({ headers }: { headers: Record<string, unknown> }) => headers["x-run"] as string;
export const send = (url: string, id = runId, body = "") =>
  fetch(url, { method: "POST", body, headers: { "x-run": id }, signal: AbortSignal.timeout(3000) });

export async function setup(t: TestContext, options: Partial<HttpLedgerOptions> = {}) {
  const controller = new AbortController();
  const evidence: CaseEvidenceSubmissionV3[] = [];
  let registered!: ResourceRegistration;
  const ledger = await createHttpLedger({
    dispatch: async (effect, action) => {
      assert.deepEqual(effect, { resource, operation: "execute", recovery: "resettable",
        boundary: "local", securitySensitive: false });
      return action(effect);
    },
    signal: controller.signal, remainingMs: () => 5000,
    registerResource: item => { registered = item; },
    evidence: { submit: item => evidence.push(item), submitImage: () => assert.fail("Unexpected image") },
  }, { resource, ...options });
  t.after(() => ledger.close().catch(() => undefined));
  assert.equal(registered.ownership, "owned");
  assert.equal(registered.id, ledger.receiverId);
  const proof = { ...scope, receiverId: ledger.receiverId, evidenceIds: ["writer.finished"] } as const;
  return { controller, ledger, proof, cleanup: registered.cleanup!, evidence };
}
