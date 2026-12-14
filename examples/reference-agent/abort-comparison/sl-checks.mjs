import assert from "node:assert/strict";
import { bindAgentRun, createAgentProvider, expectAgent, ObservationAssertionError } from "@surfaceloom/test";
import { positive, resource } from "./cases.mjs";

export async function verifyCriteria(ctx, spec, facts, readExternalEffects, barrier, variant) {
  const { runId, aborted, starts, terminal, state } = facts;
  const normal = positive(variant);
  if (
    !terminal ||
    aborted === normal ||
    starts.some((step) => step.runId !== runId || step.aborted !== aborted)
  ) {
    throw new Error("Invalid executor identity or abort timing");
  }
  const provider = createAgentProvider({ readExternalEffects });
  const run = bindAgentRun({ provider, runId, tools: [], assertion: { timeoutMs: 100 } });
  const [idle, schedule, delivery] = spec.acceptanceCriteria;
  const results = await Promise.allSettled([
    ctx.criterion(idle.id, () => assert.equal(state, "idle")),
    ctx.criterion(schedule.id, () => assert.equal(starts.length > 0, normal)),
    ctx.criterion(delivery.id, () =>
      expectAgent(run.resource(resource)).toHaveExternalEffectCount(Number(normal), {
        criterionId: delivery.id,
        barrier,
      }),
    ),
  ]);
  return results.map((item) => {
    if (item.status === "fulfilled") return "pass";
    if (item.reason instanceof assert.AssertionError) return "violation";
    if (!(item.reason instanceof ObservationAssertionError)) throw item.reason;
    const failure = item.reason.result.failure;
    if (failure.code === "settledViolation") return "violation";
    if (failure.pendingReason === "read-failed") return "read-failed";
    if (["unknown", "incompleteBarrier"].includes(failure.pendingReason)) return "unknown";
    throw item.reason;
  });
}
