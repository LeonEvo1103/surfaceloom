import type { CaseContext, CaseDefinition } from "./contracts.js";
import type {
  EvidenceSubmissionCollector, ExecutionScope, SurfaceAcquisitionRegistry, SurfaceCleanup,
} from "./evidence/index.js";
import { executeCaseWithRunnerContext } from "./execute.js";
import type { CaseImageEvidenceSubmissionV3 } from "./judge/contracts.js";
import type { ImageEvidenceCollectorV3 } from "./judge/image-evidence.js";
import type {
  CaseContextV3, CaseDefinitionV3, CaseEvidenceSubmissionV3, CaseSurfaceV3, RunCaseV3Options, RunnerSurfaceV3,
} from "./runner-v3-contracts.js";
import type { RunnerFinalCaptureV3 } from "./runner-v3-capture.js";
import { snapshotCaseEvidenceSubmissionV3 } from "./runner-v3-evidence.js";
import type { RunnerV3GateBarrier } from "./runner-v3-gate.js";
import { createBrowserSurfaceFactory } from "./surfaces/browser.js";
import { createNativeSurfaceFactory } from "./surfaces/native.js";
import type { SurfaceEvidenceEvent, SurfaceSetupContext } from "./surfaces/contracts.js";

interface AcquiredSurface {
  readonly author: CaseSurfaceV3;
  readonly facts: {
    readonly surfaceId: string;
    readonly kind: "browser" | "desktop";
    readonly hostId: string;
    readonly executionPlatform: "web" | "macos" | "windows";
    readonly effectiveCapabilities: readonly string[];
    readonly ownership: "owned" | "borrowed";
  };
}

/** Keep the Judge placeholder capability on the kernel side of the author boundary. */
export async function executeRunnerBody(definition: CaseDefinitionV3, options: RunCaseV3Options,
  gate: RunnerV3GateBarrier, scope: ExecutionScope, evidence: EvidenceSubmissionCollector,
  imageEvidence: ImageEvidenceCollectorV3, finalCapture: RunnerFinalCaptureV3,
  judgeCriteria: readonly { readonly id: string; readonly criterionId: string }[]) {
  const acquired: AcquiredSurface[] = [];
  const shell = definition as CaseDefinition;
  let judgeExecution: { readonly signal: AbortSignal; readonly deadlineAt: number } | undefined;
  const execution = await executeCaseWithRunnerContext(shell, {
    ...options.execution, platform: options.platform,
  }, (kernelContext, internals) => finalCapture.observe(kernelContext, async (base) => {
    judgeExecution = Object.freeze({ signal: base.signal,
      deadlineAt: Date.now() + Math.floor(Math.max(0, base.remainingMs())) });
    const setup = surfaceSetupContext(base, internals.cleanupBoundary.deadlineAt,
      evidenceSink(evidence, scope));
    for (const config of options.surfaces) {
      gate.markGuiAcquisitionStarted();
      const author = config.kind === "browser"
        ? await createBrowserSurfaceFactory(config.backend, {
          ...(options.execution.cleanupTimeoutMs === undefined ? {} : {
            cleanupTimeoutMs: options.execution.cleanupTimeoutMs,
          }),
          cleanupStop: internals.cleanupBoundary,
          finalCapture: finalCapture.request,
          ...(config.lease === undefined ? {} : { lease: config.lease }),
        }).setup(config.requirement, setup)
        : await createNativeSurfaceFactory(config.backend).setup(config.requirement, setup);
      gate.markGuiAcquisitionCompleted();
      acquired.push(captureAcquisition(config, author));
    }
    for (const criterion of judgeCriteria) {
      await internals.judgePending(criterion.id, criterion.criterionId);
    }
    await definition.run(authorContext(base, acquired, evidence, imageEvidence, scope));
  }));
  return { execution, acquired, judgeExecution };
}

function surfaceSetupContext(base: CaseContext, deadlineAt: number,
  sink: SurfaceSetupContext["evidence"]): SurfaceSetupContext {
  return Object.freeze({ signal: base.signal, deadlineAt, remainingMs: () => base.remainingMs(),
    dispatch: base.dispatch, registerResource: base.registerResource, evidence: sink });
}

function authorContext(base: CaseContext, acquired: readonly AcquiredSurface[],
  collector: EvidenceSubmissionCollector, imageCollector: ImageEvidenceCollectorV3,
  scope: ExecutionScope): CaseContextV3 {
  const byId = new Map(acquired.map((item) => [item.author.surfaceId, item.author]));
  return Object.freeze({ ...base,
    surface: (surfaceId: string) => {
      const result = byId.get(surfaceId);
      if (result === undefined) throw new Error(`Surface ${surfaceId} was not acquired by the runner.`);
      return result;
    },
    evidence: Object.freeze({ submit: (input: CaseEvidenceSubmissionV3) =>
      submitAuthorEvidence(collector, scope, input),
    submitImage: (input: CaseImageEvidenceSubmissionV3) => imageCollector.submit(input) }),
  });
}

function evidenceSink(collector: EvidenceSubmissionCollector,
  scope: ExecutionScope): SurfaceSetupContext["evidence"] {
  let sequence = 0;
  return Object.freeze({ submit: (event: SurfaceEvidenceEvent) => {
    sequence += 1;
    const id = `surface.${event.surfaceId}.${sequence}`;
    submitEvidence(collector, scope, id, id, "adapter", "surface-provider", {
      kind: "probe", probeId: id, resource: `surface.${event.kind}`,
      outcome: event.outcome === "succeeded" ? "observed"
        : event.outcome === "unknown" ? "unknown" : "notObserved",
      value: { eventKind: event.kind, outcome: event.outcome,
        ...(event.operation === undefined ? {} : { operation: event.operation }) },
    }, { state: "complete" });
  } });
}

function submitAuthorEvidence(collector: EvidenceSubmissionCollector, scope: ExecutionScope,
  input: CaseEvidenceSubmissionV3): void {
  const snapshot = snapshotCaseEvidenceSubmissionV3(input);
  submitEvidence(collector, scope, snapshot.id, snapshot.artifactId, "probe", "case-author",
    snapshot.content, snapshot.completeness ?? { state: "complete" }, snapshot.correlationId);
}

function submitEvidence(collector: EvidenceSubmissionCollector, scope: ExecutionScope,
  id: string, artifactId: string, sourceKind: "adapter" | "probe", producerId: string,
  content: unknown, completeness: CaseEvidenceSubmissionV3["completeness"],
  correlationId?: string): void {
  const source = { kind: sourceKind, producerId, sourceRecordId: id } as const;
  const artifact = { kind: "artifact" as const, caseExecutionId: scope.caseExecutionId,
    attemptId: scope.attemptId, artifactId };
  collector.submit({ id, scope, source, artifact, nodes: [{ ...artifact, source }],
    relations: [{ id: `link.${id}`, relation: "contains", from: {
      kind: "attempt", caseExecutionId: scope.caseExecutionId, attemptId: scope.attemptId,
    }, to: artifact, source }], content, completeness: completeness ?? { state: "complete" },
    capturedAt: new Date().toISOString(),
    ...(correlationId === undefined ? {} : { correlationId }) });
}

export function submitSurfaceAcquisitions(registry: SurfaceAcquisitionRegistry, scope: ExecutionScope,
  acquired: readonly AcquiredSurface[], cleanupPassed: boolean): void {
  for (const [index, item] of acquired.entries()) {
    const provider = registry.authorizeProvider(`runner.surface.${index + 1}`);
    const cleanup: SurfaceCleanup = item.facts.ownership === "borrowed"
      ? { status: "notRequired", resource: item.facts.surfaceId }
      : cleanupPassed ? { status: "confirmed", resource: item.facts.surfaceId }
        : { status: "unconfirmed", resource: item.facts.surfaceId,
          reason: "Runner resource cleanup was not fully confirmed." };
    provider.submit({ scope, ...item.facts, cleanup });
  }
}

function captureAcquisition(config: RunnerSurfaceV3, author: CaseSurfaceV3): AcquiredSurface {
  const facts = Object.freeze({ surfaceId: author.surfaceId,
    kind: author.kind === "browser" ? "browser" as const : "desktop" as const,
    hostId: config.backend.hostId,
    executionPlatform: author.kind === "browser" ? "web" as const : author.platform,
    effectiveCapabilities: Object.freeze([...author.capabilities]),
    ownership: author.kind === "browser" ? "owned" as const : author.ownership });
  return Object.freeze({ author, facts });
}
