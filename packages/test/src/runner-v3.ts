import { createHash } from "node:crypto";
import {
  type CaseReportV3Input,
  type NormalizedCaseReportInput,
  type ReportRunV3,
} from "@surfaceloom/reporter";

import { judgeCriteriaForCaseV3, requireCaseV3 } from "./definition-v3.js";
import {
  EvidenceSubmissionCollector,
  RunnerExecutionAuthority,
  RunnerRequiredEvidenceAuthority,
  SurfaceAcquisitionRegistry,
} from "./evidence/index.js";
import { mergeFailureOrigins, type RunCaseV3FailureOrigin } from "./failure-origin.js";
import { mergeJudgeResultV3, runJudgeCriteriaV3 } from "./judge/integration.js";
import { ImageEvidenceCollectorV3, materializeImageEvidenceV3 } from "./judge/image-evidence.js";
import { judgePendingStepId } from "./recorder.js";
import { createCaseReportV3, createReportV3Attempt, createSurfaceCatalogV3 } from "./report/v3/adapter.js";
import { materializeEvidenceV3 } from "./report/v3/materialize.js";
import {
  requiredReportArtifactsV3,
  type RequiredReportArtifactReferenceV3,
} from "./report/v3/required-artifacts.js";
import type {
  CaseDefinitionV3,
  RunCaseV3Options,
  RunCaseV3Result,
} from "./runner-v3-contracts.js";
import { RunnerFinalCaptureV3 } from "./runner-v3-capture.js";
import { RunCaseV3Error } from "./runner-v3-error.js";
import { RunnerV3GateBarrier } from "./runner-v3-gate.js";
import { snapshotRunCaseV3ExecutionGate, snapshotRunCaseV3Options } from "./runner-v3-options.js";
import { releaseRunPaths, type RunPathClaim } from "./runner-v3-paths.js";
import { executeRunnerBody, submitSurfaceAcquisitions } from "./runner-v3-kernel.js";
import {
  claimAndPreflight, mergeRequiredArtifacts, policy, publishPreparedCaseV3, retainPreparedClaim, type PreparedCaseV3,
} from "./runner-v3-publication.js";

export { publishPreparedCaseV3, type PreparedCaseV3 };
const stickyClaims = new WeakSet<RunPathClaim>();

/** Explicit v3 runner path. Legacy executeCase/runCaseSuite remain v2-only. */
export async function runCaseV3(definition: CaseDefinitionV3,
  options: RunCaseV3Options): Promise<RunCaseV3Result> {
  const gate = new RunnerV3GateBarrier(snapshotRunCaseV3ExecutionGate(options));
  let snapshot: RunCaseV3Options;
  let prepared: PreparedCaseV3;
  try {
    requireCaseV3(definition);
    snapshot = snapshotRunCaseV3Options(options);
    const claim = await claimAndPreflight(snapshot);
    prepared = await prepareClaimedCaseV3(definition, snapshot, claim, gate);
  } catch (error) {
    await finalizeWithoutMasking(gate);
    throw error;
  }
  try {
    const bundle = await publishPreparedCaseV3(prepared, snapshot.outputDirectory,
      snapshot.evidencePolicy);
    return Object.freeze({ bundle, exitCode: bundle.report.status === "passed" ? 0 : 1,
      failureOrigin: prepared.failureOrigin,
      cleanup: prepared.cleanup });
  } catch (error) {
    throw new RunCaseV3Error(prepared.kernelReport, "publication", error, prepared.cleanup);
  }
}

/** Runner-internal split used to test the publication TOCTOU boundary. Not in the public barrel. */
export async function prepareCaseV3(definition: CaseDefinitionV3,
  options: RunCaseV3Options): Promise<PreparedCaseV3> {
  const gate = new RunnerV3GateBarrier(snapshotRunCaseV3ExecutionGate(options));
  try {
    requireCaseV3(definition);
    const snapshot = snapshotRunCaseV3Options(options);
    const claim = await claimAndPreflight(snapshot);
    return await prepareClaimedCaseV3(definition, snapshot, claim, gate);
  } catch (error) {
    await finalizeWithoutMasking(gate);
    throw error;
  }
}

async function prepareClaimedCaseV3(definition: CaseDefinitionV3,
  options: RunCaseV3Options, claim: RunPathClaim, gate: RunnerV3GateBarrier): Promise<PreparedCaseV3> {
  try { return await prepareSnapshotCaseV3(definition, options, claim, gate); }
  catch (error) {
    if (!stickyClaims.has(claim)) releaseRunPaths(claim);
    throw error;
  }
}

async function prepareSnapshotCaseV3(definition: CaseDefinitionV3,
  options: RunCaseV3Options, claim: RunPathClaim, gate: RunnerV3GateBarrier): Promise<PreparedCaseV3> {
  if (options.surfaces.length === 0) {
    throw new Error("The explicit v3 runner requires at least one real surface.");
  }
  const runStartedAt = new Date().toISOString();
  const authority = new RunnerExecutionAuthority({ reportRunId: options.run.id,
    runnerHostId: options.runnerHostId });
  const scope = authority.issue({ caseExecutionId: executionId(definition.spec.id),
    attemptId: "attempt-1", ordinal: 1 });
  const evidence = new EvidenceSubmissionCollector(scope);
  const imageEvidence = new ImageEvidenceCollectorV3(scope);
  const registry = new SurfaceAcquisitionRegistry(scope);
  const requiredPolicy = new RunnerRequiredEvidenceAuthority().issue(scope,
    options.requiredEvidence ?? []);
  const evidencePolicy = policy(options.evidencePolicy);
  const finalCapture = new RunnerFinalCaptureV3(evidencePolicy, imageEvidence);
  const judgeCriteria = judgeCriteriaForCaseV3(definition);
  const { execution, acquired, judgeExecution } = await executeRunnerBody(definition, options,
    gate, scope, evidence, imageEvidence, finalCapture, judgeCriteria);
  gate.observeExecution(execution);
  if (!execution.publicationReady) {
    if (execution.worker.state !== "notStarted") stickyClaims.add(claim);
    throw new RunCaseV3Error(execution.report, "kernelStop",
      new Error("Execution producer or cleanup did not reach a publishable terminal state."),
      execution.cleanup.state === "notStarted" ? undefined : execution.cleanup);
  }
  if (execution.cleanup.state !== "closed") {
    throw new RunCaseV3Error(execution.report, "kernelStop",
      new Error("Execution cleanup did not reach its closed terminal state."));
  }
  if (acquired.length === 0) {
    throw new RunCaseV3Error(execution.report, "surfaceAcquisition",
      new Error("No v3 surface was actually acquired."), execution.cleanup);
  }
  let surfaces: ReturnType<SurfaceAcquisitionRegistry["seal"]>;
  let evidenceSnapshot: ReturnType<EvidenceSubmissionCollector["seal"]>;
  let imageSnapshot: ReturnType<ImageEvidenceCollectorV3["seal"]>;
  try {
    submitSurfaceAcquisitions(registry, scope, acquired, execution.cleanup.status === "passed");
    surfaces = registry.seal();
    evidenceSnapshot = evidence.seal({ capturedAt: new Date().toISOString() });
    finalCapture.commit([evidenceSnapshot.graphArtifactId,
      ...evidenceSnapshot.artifacts.map((item) => item.artifact.artifactId),
      ...(execution.report.result.artifacts ?? []).map((artifact) => artifact.id)]);
    imageSnapshot = imageEvidence.seal();
  } catch (error) {
    throw new RunCaseV3Error(execution.report, "evidence", error, execution.cleanup);
  }
  let materialized: Awaited<ReturnType<typeof materializeEvidenceV3>>;
  let materializedImages: Awaited<ReturnType<typeof materializeImageEvidenceV3>>;
  try {
    materialized = await materializeEvidenceV3(evidenceSnapshot, options.stagingDirectory);
    materializedImages = await materializeImageEvidenceV3(imageSnapshot, options.stagingDirectory);
  }
  catch (error) {
    throw new RunCaseV3Error(execution.report, "materialization", error, execution.cleanup);
  }
  let result = stripJudgePendingSteps(execution.report.result, judgeCriteria.map((item) => item.id));
  let failureOrigin = execution.failureOrigin;
  result = Object.freeze({ ...result, artifacts: Object.freeze([...(result.artifacts ?? []),
    ...materializedImages.artifacts]) });
  let judgeRequiredArtifacts: readonly RequiredReportArtifactReferenceV3[] = Object.freeze([]);
  if (judgeCriteria.length > 0 && result.status !== "skipped" && result.status !== "unsupported") {
    try {
      if (judgeExecution === undefined) throw new Error("Judge execution boundary was not captured.");
      const judged = await runJudgeCriteriaV3({ caseId: definition.spec.id,
        reportRunId: options.run.id,
        criteria: judgeCriteria, ...(options.judge === undefined ? {} : { binding: options.judge }),
        scope, execution: { ...judgeExecution,
          ...(options.execution.signal === undefined ? {} : {
            externalSignal: options.execution.signal,
          }) },
        evidence: evidenceSnapshot, materialized, imageEvidence: imageSnapshot,
        materializedImages,
        stagingDirectory: options.stagingDirectory });
      result = mergeJudgeResultV3(result, judged);
      failureOrigin = mergeFailureOrigins(failureOrigin, judged.failureOrigin);
      judgeRequiredArtifacts = judged.requiredArtifacts;
    } catch (error) {
      throw new RunCaseV3Error(execution.report, "evidence", error, execution.cleanup);
    }
  }
  // Non-captured screenshot outcomes are explained against the final verdict, Judge included.
  result = Object.freeze({ ...result, artifacts: Object.freeze([...(result.artifacts ?? []),
    ...finalCapture.artifacts(result.status)]) });
  let reportCase: CaseReportV3Input;
  try {
    const adapted = createReportV3Attempt({ scope, surfaces, evidence: evidenceSnapshot,
      materializedEvidence: materialized, requiredEvidencePolicy: requiredPolicy,
      evidencePolicy, result });
    const finalAttempt = authority.finalize(scope.caseExecutionId, scope.attemptId);
    reportCase = createCaseReportV3({ spec: definition.spec, attempts: [adapted], finalAttempt });
  } catch (error) {
    throw new RunCaseV3Error(execution.report, "adaptation", error, execution.cleanup);
  }
  const runFinishedAt = finishTimestamp(result.startedAt, result.durationMs);
  const run: ReportRunV3 = Object.freeze({ id: options.run.id, title: options.run.title,
    startedAt: earlier(runStartedAt, execution.report.result.startedAt), finishedAt: runFinishedAt,
    app: options.run.app, ...(options.run.environment === undefined ? {} : {
      environment: options.run.environment,
    }), provenance: Object.freeze({ kind: "native" as const }),
    hosts: Object.freeze({ state: "known" as const, value: Object.freeze([...options.run.hosts]) }),
    surfaces: createSurfaceCatalogV3([surfaces]) });
  const input = Object.freeze({ run, tests: Object.freeze([reportCase]) });
  const requiredArtifacts = mergeRequiredArtifacts(
    requiredReportArtifactsV3(definition.spec.id, requiredPolicy, materialized, evidenceSnapshot),
    judgeRequiredArtifacts);
  const prepared = Object.freeze({ input, requiredArtifacts, kernelReport: execution.report,
    cleanup: execution.cleanup, failureOrigin: normalizeFailureOrigin(result.status, failureOrigin) });
  retainPreparedClaim(prepared, claim, gate);
  return prepared;
}

function normalizeFailureOrigin(status: NormalizedCaseReportInput["result"]["status"],
  origin: RunCaseV3FailureOrigin): RunCaseV3FailureOrigin {
  if (status === "passed" || status === "skipped" || status === "unsupported") return null;
  if (status === "timedOut") return "infrastructure";
  return origin ?? "infrastructure";
}

function stripJudgePendingSteps(result: NormalizedCaseReportInput["result"],
  criterionIds: readonly string[]): NormalizedCaseReportInput["result"] {
  const pending = new Set(criterionIds.map(judgePendingStepId));
  return Object.freeze({ ...result,
    steps: Object.freeze(result.steps.filter((step) => !pending.has(step.id))) });
}

async function finalizeWithoutMasking(gate: RunnerV3GateBarrier): Promise<void> {
  try { await gate.finalize(); } catch { /* Persistent quarantine remains fail-closed. */ }
}

function executionId(caseId: string): string {
  return `case-${createHash("sha256").update(caseId).digest("hex").slice(0, 24)}`;
}

function finishTimestamp(startedAt: string, durationMs: number): string {
  return new Date(Date.parse(startedAt) + Math.ceil(durationMs)).toISOString();
}

function earlier(left: string, right: string): string {
  return Date.parse(left) <= Date.parse(right) ? left : right;
}
