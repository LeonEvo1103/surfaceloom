import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { parseRunId } from "../ids.js";
import { type ToolCall, ToolRejected } from "./client.js";
import { operationSchema, runSummarySchema } from "./schemas.js";

export type RunSummary = z.infer<typeof runSummarySchema>;
const operationStatus = z.object({ found: z.literal(true), operation: operationSchema });
const resultStatus = z.object({ found: z.literal(true), ready: z.boolean(), run: runSummarySchema });
const runIdentity = z.object({ runId: z.string() });

async function prepare(call: ToolCall, revision: string, signal: AbortSignal) {
  const { operationId } = z.object({ operationId: z.string() }).parse(
    await call("prepare", { sourceKey: "repository", revision }, signal));
  while (true) {
    const { operation } = operationStatus.parse(await call("status", { kind: "operation", operationId }, signal));
    if (operation.operationId !== operationId) throw new Error("Preparation identity mismatch.");
    if (operation.status === "failed") throw new Error(operation.error?.message ?? "Preparation failed.");
    if (operation.status === "ready") {
      if (!operation.snapshotId || operation.resolvedRevision !== revision) {
        throw new Error("Snapshot does not match the pinned revision.");
      }
      return operation.snapshotId;
    }
    await sleep(50, undefined, { signal });
  }
}

async function waitForResult(call: ToolCall, runId: string, signal: AbortSignal) {
  while (true) {
    const { ready, run } = resultStatus.parse(await call("get_result", { runId }, signal));
    if (run.runId !== runId) throw new Error("Result runId mismatch.");
    if (ready) return run;
    await sleep(50, undefined, { signal });
  }
}

async function recover(call: ToolCall, requestId: string) {
  // A transport failure can occur while dispatch is still being persisted. Never resubmit as a new run.
  const recovery = AbortSignal.timeout(3_000);
  const status = z.object({ found: z.boolean(), run: runIdentity.extend({ requestId: z.string() }).optional() });
  while (true) {
    const { found, run } = status.parse(await call("status", { kind: "request", requestId }, recovery));
    if (found && run?.requestId === requestId) return parseRunId(run.runId);
    await sleep(50, undefined, { signal: recovery });
  }
}

async function cancel(call: ToolCall, runId: string) {
  const cleanup = AbortSignal.timeout(10_000);
  const receipt = await call("cancel", { runId, reason: "Verification interrupted or timed out." }, cleanup);
  z.object({ runId: z.literal(runId), disposition: z.enum(["accepted", "already-terminal"]) }).parse(receipt);
  const run = await waitForResult(call, runId, cleanup);
  if (!clean(run)) throw new Error(`Cleanup unconfirmed for ${runId}.`);
}

export function clean(run: RunSummary) {
  return !run.tainted && [run.cleanup, run.workspaceRelease].every(receipt =>
    receipt?.status === "confirmed" && !receipt.tainted && receipt.snapshotId === run.snapshot.snapshotId
    && (receipt.runId === undefined || receipt.runId === run.runId));
}

export async function runRegistered(call: ToolCall, revision: string, snapshots: Set<string>,
  testId: string, acknowledgedEffect: string | undefined, signal: AbortSignal) {
  const snapshotId = await prepare(call, revision, signal);
  if (snapshots.has(snapshotId)) throw new Error("Service reused a snapshot.");
  snapshots.add(snapshotId);
  const requestId = randomUUID();
  const intent = { testId, snapshotId, requestId, parameters: {},
    ...(acknowledgedEffect ? { acknowledgedEffect } : {}) };
  signal.throwIfAborted();
  let runId: string;
  try {
    runId = parseRunId(runIdentity.parse(await call("run", intent, signal)).runId);
  } catch (error) {
    if (error instanceof ToolRejected) throw error;
    try { runId = await recover(call, requestId); }
    catch (cause) { throw new Error(`Cannot recover requestId ${requestId}. Cleanup unknown.`, { cause }); }
  }
  try {
    signal.throwIfAborted();
    const run = await waitForResult(call, runId, signal);
    if (run.requestId !== requestId || run.snapshot.snapshotId !== snapshotId
      || run.snapshot.resolvedRevision !== revision || run.testId !== testId) {
      throw new Error("Result does not match the registered request.");
    }
    return run;
  } catch (error) {
    await cancel(call, runId);
    throw error;
  }
}
