import { performance } from "node:perf_hooks";
import type { ResourceRegistration } from "../resources-contracts.js";
import type { ProtocolCaseContext } from "./contracts.js";
import { ProtocolAssertionError } from "./phase-runner.js";
import {
  AgentStepExecutionError,
  type AgentStepActOptions,
  type AgentStepActReceipt,
  type AgentStepDriverContext,
  type AgentStepOptions,
  type AgentStepReceipt,
  type AgentStepVerifyOptions,
  type AgentStepVerifyReceipt,
} from "./agent-step-contracts.js";
import {
  assertSafeMachineId,
  normalizeDriverResult,
  validateAllowedTools,
} from "./agent-step-normalize.js";

export * from "./agent-step-contracts.js";
export { createCliAgentDriver } from "./agent-step-cli.js";
export { createApiToolLoopDriver } from "./agent-step-api.js";

function checkDeadline(signal: AbortSignal, deadlineMonotonicMs: number): void {
  if (signal.aborted || performance.now() >= deadlineMonotonicMs) {
    throw new AgentStepExecutionError("timeout", "Agent step exceeded timeout or was aborted.");
  }
}

/**
 * Executes a bounded, evidence-checked Agent Step inside a deterministic Protocol Case.
 *
 * Guarantees:
 * - Unified timeout/abort race boundary covering driver execution, normalization, evidence resolution, and hardChecks.
 * - Unconditional result normalization & deep immutability for both built-in and custom drivers.
 * - Strict error precedence: timeout/abort -> infrastructure/schema/tool failure -> hardChecks -> soft verdict.
 * - Zero secret leakage in wireEvents, receipts, and infrastructure error messages.
 */
export async function runAgentStep(
  context: ProtocolCaseContext,
  options: AgentStepActOptions,
): Promise<AgentStepActReceipt>;
export async function runAgentStep(
  context: ProtocolCaseContext,
  options: AgentStepVerifyOptions,
): Promise<AgentStepVerifyReceipt>;
export async function runAgentStep(
  context: ProtocolCaseContext,
  options: AgentStepOptions,
): Promise<AgentStepReceipt>;
export async function runAgentStep(
  context: ProtocolCaseContext,
  options: AgentStepOptions,
): Promise<AgentStepReceipt> {
  if (!options.driver || typeof options.driver.execute !== "function") {
    throw new AgentStepExecutionError("invalid_options", "runAgentStep requires a valid driver.");
  }
  const driverName = assertSafeMachineId(options.driver.name, "driver name");

  if (typeof options.goal !== "string" || !options.goal.trim()) {
    throw new AgentStepExecutionError("invalid_options", "runAgentStep requires a non-empty goal.");
  }
  if (!Number.isSafeInteger(options.maxSteps) || options.maxSteps < 1) {
    throw new AgentStepExecutionError("invalid_options", "runAgentStep requires maxSteps >= 1.");
  }
  const maxSteps = options.maxSteps;
  const maxToolCalls = options.maxToolCalls ?? maxSteps * 4;
  if (!Number.isSafeInteger(maxToolCalls) || maxToolCalls < 1) {
    throw new AgentStepExecutionError("invalid_options", "runAgentStep requires maxToolCalls >= 1.");
  }

  const mode = options.mode ?? "act";
  if (mode !== "act" && mode !== "act-and-verify") {
    throw new AgentStepExecutionError("invalid_options", "runAgentStep mode must be 'act' or 'act-and-verify'.");
  }
  const onToolFailure = options.onToolFailure ?? "fail";
  if (onToolFailure !== "fail" && onToolFailure !== "continue") {
    throw new AgentStepExecutionError("invalid_options", "runAgentStep onToolFailure must be 'fail' or 'continue'.");
  }

  // Snapshot all policy inputs upfront so caller mutations cannot alter enforcement.
  const allowedTools = validateAllowedTools(options.allowedTools);
  const allowedToolSet = new Set(allowedTools);
  const hardChecks = options.hardChecks ? [...options.hardChecks] : [];
  const evidenceResolver = options.evidenceResolver;
  const goal = options.goal;

  if (options.timeoutMs !== undefined && (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0)) {
    throw new AgentStepExecutionError("invalid_options", "runAgentStep timeoutMs must be a positive number.");
  }

  const remainingCaseMs = context.remainingMs();
  if (context.signal.aborted || remainingCaseMs <= 0) {
    throw new AgentStepExecutionError("timeout", "Agent step aborted or case budget already exhausted.");
  }

  const effectiveTimeoutMs = options.timeoutMs !== undefined
    ? Math.min(options.timeoutMs, remainingCaseMs)
    : remainingCaseMs;
  const startedMono = performance.now();
  const deadlineMonotonicMs = startedMono + effectiveTimeoutMs;

  const stepController = new AbortController();
  let settled = false;
  let stepTimer: ReturnType<typeof setTimeout> | undefined;

  const abortRacePromise = new Promise<never>((_resolve, reject) => {
    const triggerAbort = () => {
      if (settled) return;
      if (!stepController.signal.aborted) {
        stepController.abort();
      }
      reject(new AgentStepExecutionError("timeout", "Agent step exceeded timeout or was aborted."));
    };

    if (context.signal.aborted) {
      triggerAbort();
      return;
    }
    context.signal.addEventListener("abort", triggerAbort, { once: true });
    stepTimer = setTimeout(triggerAbort, effectiveTimeoutMs);
  });
  // Avoid unhandled rejection if workPromise settles first and abort fires later.
  abortRacePromise.catch(() => {});

  const driverContext: AgentStepDriverContext = Object.freeze({
    signal: stepController.signal,
    remainingMs: () => Math.max(0, Math.floor(deadlineMonotonicMs - performance.now())),
    registerResource: (registration: ResourceRegistration) => {
      if (settled || stepController.signal.aborted) {
        throw new AgentStepExecutionError("timeout", "Cannot register resource after agent step has ended.");
      }
      context.registerResource(registration);
    },
  });

  const executeStepBody = async (): Promise<AgentStepReceipt> => {
    checkDeadline(stepController.signal, deadlineMonotonicMs);

    let rawDriverResult: unknown;
    try {
      rawDriverResult = await options.driver.execute({
        goal,
        mode,
        maxSteps,
        maxToolCalls,
        allowedTools,
        onToolFailure,
        signal: stepController.signal,
        timeoutMs: effectiveTimeoutMs,
        deadlineMonotonicMs,
        context: driverContext,
      });
    } catch (err) {
      checkDeadline(stepController.signal, deadlineMonotonicMs);
      if (err instanceof AgentStepExecutionError) {
        throw err;
      }
      // Normalize arbitrary driver exceptions into secret-free infrastructure errors
      // so raw driver messages never leak and phase-only expectFail never masks them.
      throw new AgentStepExecutionError("driver_failed", "Agent driver failed during execution.");
    }

    checkDeadline(stepController.signal, deadlineMonotonicMs);

    // Unconditionally validate and deeply freeze all driver outputs (built-in and custom).
    const normalized = normalizeDriverResult(rawDriverResult, {
      mode,
      maxSteps,
      maxToolCalls,
      allowedToolSet,
      onToolFailure,
    });

    // Verify evidenceRefs through caller-supplied resolver when present.
    if (evidenceResolver && normalized.verdict && normalized.verdict.evidenceRefs.length > 0) {
      for (const ref of normalized.verdict.evidenceRefs) {
        checkDeadline(stepController.signal, deadlineMonotonicMs);
        let verified = false;
        try {
          verified = Boolean(await evidenceResolver(ref));
        } catch {
          checkDeadline(stepController.signal, deadlineMonotonicMs);
          throw new AgentStepExecutionError("unverified_evidence", "Evidence resolver threw while validating verdict evidenceRef.");
        }
        checkDeadline(stepController.signal, deadlineMonotonicMs);
        if (!verified) {
          throw new AgentStepExecutionError("unverified_evidence", "Agent verdict referenced an unverified evidenceRef.");
        }
      }
    }

    const durationMs = Math.max(0, Math.round(performance.now() - startedMono));
    const receipt: AgentStepReceipt = mode === "act-and-verify"
      ? Object.freeze({
        driver: driverName,
        mode: "act-and-verify" as const,
        stepsExecuted: normalized.stepsExecuted,
        durationMs,
        toolCalls: normalized.toolCalls,
        verdict: normalized.verdict!,
      })
      : Object.freeze({
        driver: driverName,
        mode: "act" as const,
        stepsExecuted: normalized.stepsExecuted,
        durationMs,
        toolCalls: normalized.toolCalls,
      });

    // Dual-track verification: run ALL independent deterministic hardChecks within the same deadline.
    const hardCheckErrors: unknown[] = [];
    for (const check of hardChecks) {
      checkDeadline(stepController.signal, deadlineMonotonicMs);
      try {
        await check(receipt);
      } catch (err) {
        hardCheckErrors.push(err);
      }
      checkDeadline(stepController.signal, deadlineMonotonicMs);
    }

    const outcome = hardCheckErrors.length > 0
      ? "vetoed_by_hard_check"
      : (receipt.mode === "act-and-verify" ? receipt.verdict.status : "completed");

    if (!settled) {
      context.recordWireEvent(Object.freeze({
        kind: "agent-step",
        driver: driverName,
        mode,
        stepsExecuted: receipt.stepsExecuted,
        toolCallCount: receipt.toolCalls.length,
        hardCheckCount: hardChecks.length,
        hardCheckFailureCount: hardCheckErrors.length,
        ...(receipt.verdict ? { verdictStatus: receipt.verdict.status, evidenceCount: receipt.verdict.evidenceRefs.length } : {}),
        outcome,
      }));
    }

    if (hardCheckErrors.length > 0) {
      // Deterministic hardChecks always take precedence over soft verdict.
      const firstErr = hardCheckErrors[0];
      if (firstErr instanceof ProtocolAssertionError || firstErr instanceof AgentStepExecutionError) {
        throw firstErr;
      }
      throw firstErr;
    }

    if (receipt.mode === "act-and-verify") {
      if (receipt.verdict.status === "uncertain") {
        // Inconclusive verdict is an execution error so phase-only expectFail cannot mask it.
        throw new AgentStepExecutionError(
          "uncertain_verdict",
          "Agent step returned an inconclusive 'uncertain' verdict.",
        );
      }
      if (receipt.verdict.status !== "achieved") {
        throw new ProtocolAssertionError(
          `Agent step verdict failed: expected "achieved", got "${receipt.verdict.status}".`,
          {
            expected: { status: "achieved" },
            actual: {
              status: receipt.verdict.status,
              evidenceCount: receipt.verdict.evidenceRefs.length,
            },
          },
        );
      }
    }

    checkDeadline(stepController.signal, deadlineMonotonicMs);
    return receipt;
  };

  const workPromise = executeStepBody();
  workPromise.catch(() => {});

  try {
    return await Promise.race([workPromise, abortRacePromise]);
  } finally {
    settled = true;
    if (stepTimer !== undefined) {
      clearTimeout(stepTimer);
    }
    if (!stepController.signal.aborted) {
      stepController.abort();
    }
  }
}
