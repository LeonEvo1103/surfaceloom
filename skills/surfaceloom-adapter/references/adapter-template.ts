import { randomUUID } from "node:crypto";
import {
  bindAgentRun, createAgentProvider, createHttpLedger, executeCase, expectAgent,
  type CaseContextV3, type CaseEvidenceSubmissionV3,
} from "@surfaceloom/test";

const resource = "delivery.inbox";
type Decision = "allow" | "deny" | "cancel";

async function probe(ctx: Pick<CaseContextV3, "dispatch" | "registerResource" | "signal" | "remainingMs" | "evidence">,
  decision: Decision, expectedCount: number) {
  const receiver = await createHttpLedger(ctx, { resource });
  // Configure this unique URL before submit. Replace these synthetic events with correlated client reads.
  const runId = randomUUID();
  const inbox = receiver.bind(runId);
  let pending: { runId: string; callId: string } | undefined;
  const provider = createAgentProvider({
    readApproval(scope) {
      if (!pending || scope.runId !== pending.runId || scope.callId !== pending.callId) {
        return { state: "unknown", reason: "No matching pending request" };
      }
      return { state: "available", value: { ...pending, requested: true } };
    },
    readExternalEffects: inbox.readExternalEffects,
  });
  const run = bindAgentRun({ provider, runId, tools: [], assertion: { timeoutMs: 2000 } });
  pending = { runId, callId: randomUUID() };
  await expectAgent(run).toHaveRequestedApproval({ approvalCallId: pending.callId });
  pending = undefined;

  // The simulation owns exactly one foreground writer and has no retries.
  if (decision === "allow") {
    const response = await fetch(receiver.url, { method: "POST", signal: AbortSignal.timeout(2000) });
    if (response.status !== 204) throw new Error("Delivery failed");
  }
  const receiverId = receiver.receiverId;
  ctx.evidence.submit({ id: "drain", artifactId: "drain", content: { kind: "trace",
    schemaVersion: "writer.v1", trace: { runId, receiverId, decision, finished: true } } });
  await inbox.seal({ runId, resource, receiverId, evidenceIds: ["drain"] });
  await expectAgent(run.resource(resource)).toHaveExternalEffectCount(expectedCount, { barrier: inbox.barrier });
}

async function verify(decision: Decision, expectedCount: number) {
  // Standalone kernel probe retains evidence in memory. In a v3 Case pass ctx directly to probe.
  const evidence: CaseEvidenceSubmissionV3[] = [];
  const report = await executeCase({
    spec: {
      id: "delivery." + decision, locale: "zh-CN", platforms: ["web"],
      suite: { id: "delivery", name: "投递适配器" }, name: "审批后核对收件 " + decision,
      intent: "验证审批关联及独立收件端的精确次数。",
      preconditions: [{ id: "isolated", text: "使用独立回环端点和单个前台发送者。" }],
      acceptanceCriteria: [{ id: "count", text: "审批匹配且独立收件次数符合预期。" }],
      sideEffect: "reversible",
    },
    async run(ctx) {
      await ctx.criterion("count", () => probe({ ...ctx, evidence: {
        submit: item => { evidence.push(item); },
        submitImage: () => { throw new Error("No image sink"); },
      } }, decision, expectedCount));
    },
  }, { platform: "web", policy: { grants: [{ resource, operations: ["execute"] }] } });
  if (report.result.status !== "passed" || evidence.length !== 2) throw new Error("Probe failed: " + decision);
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
