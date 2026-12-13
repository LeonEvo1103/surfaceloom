import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { bindAgentRun, expectAgent, type AgentObservationProvider } from "@surfaceloom/test";

const resource = "delivery.inbox";
const unknown = (reason: string) => ({ state: "unknown" as const, reason });

async function verify(decision: "allow" | "deny" | "cancel", expectedCount: number) {
  // One isolated receiver and one foreground writer per run.
  const runId = randomUUID();
  const barrier = { kind: "barrier", id: runId + ".drained" } as const;
  const receipts: string[] = [];
  const inbox = createServer((request, response) => {
    if (request.method === "POST") receipts.push(request.url ?? "");
    response.writeHead(204).end();
  });

  let pending: { runId: string; callId: string } | undefined;
  let drained = false;
  const provider: AgentObservationProvider = {
    readRunState: () => unknown("Connect a live UI reader for run state"),
    readToolCall: () => unknown("Connect the tool lifecycle ledger for call counts"),
    readApproval(scope) {
      if (!pending || scope.runId !== pending.runId || scope.callId !== pending.callId) {
        return unknown("No matching pending request");
      }
      return { state: "available", value: { ...pending, requested: true } };
    },
    readExternalEffects(scope) {
      if (scope.runId !== runId || scope.resource !== resource ||
          receipts.some(path => path !== `/${runId}/${resource}`)) {
        return unknown("Unattributed receipt or scope");
      }
      return { state: "available", value: { runId, resource, boundary: "external", count: receipts.length },
        completeness: { ...barrier, complete: drained } };
    },
  };

  const run = bindAgentRun({ provider, runId, tools: [], assertion: { timeoutMs: 2000 } });
  inbox.listen(0, "127.0.0.1");
  await once(inbox, "listening");
  try {
    const address = inbox.address();
    if (!address || typeof address === "string") throw new Error("Missing receiver address");

    // Replace this fixture event with the correlated request observed after submit.
    pending = { runId, callId: randomUUID() };
    await expectAgent(run).toHaveRequestedApproval({ approvalCallId: pending.callId });
    pending = undefined;

    // Replace this foreground writer with the client action and worker drain.
    if (decision === "allow") {
      const url = `http://127.0.0.1:${address.port}/${runId}/${resource}`;
      const response = await fetch(url, { method: "POST", signal: AbortSignal.timeout(2000) });
      if (response.status !== 204) throw new Error("Delivery failed");
    }
  } finally {
    await new Promise<void>((resolve, reject) =>
      inbox.close(error => error ? reject(error) : resolve()));
  }
  drained = true;
  await expectAgent(run.resource(resource)).toHaveExternalEffectCount(expectedCount, { barrier });
}

async function main() {
  await verify("allow", 1);
  await verify("deny", 0);
  await verify("cancel", 0);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
