import type { TraceValue } from "@surfaceloom/core";
import { observationExpectation, observationSummary, pollObservation } from "./assertion.js";
import { cancellationAwareClock } from "./runtime-helper-clock.js";
import { checkIdentity, diagnosticOnly, managedCheck } from "./verdict-ledger.js";
import type { AssertionFailure, ObservationAssertionResult } from "./assertion-contracts.js";
import type { DeadlineTaskContext, DeadlineTaskOutcome } from "./deadline-contracts.js";
import { startDeadlineTask } from "./deadline.js";
import { attachErrorDiagnostic, attachErrorExpectation, errorSummary } from "./errors.js";
import { snapshotObservation } from "./observation-values.js";
import type {
  BoundedDiagnosticContext, BoundedDiagnosticOptions, BoundedDiagnosticResult,
  BoundedObservationOptions, BoundedObservationReader, BoundedObservationResult, RuntimeHelperClock,
} from "./runtime-helpers-contracts.js";

const boundedObservationResult = Symbol.for("@surfaceloom/test/bounded-observation-result/v1");

const systemClock: RuntimeHelperClock = Object.freeze({
  now: () => performance.now(),
  schedule: (callback: () => void, delayMs: number) => {
    const timer = setTimeout(callback, delayMs);
    return () => clearTimeout(timer);
  },
});

/**
 * Bounds the whole observation wait, including a reader that never settles. The reader
 * receives the shared cancellation signal and a per-attempt remaining budget. Cancellation
 * prevents every later real read; an in-flight reader can remain unconfirmed in-process.
 */
export function waitForObservationBounded<T extends TraceValue>(
  reader: BoundedObservationReader<T>, options: BoundedObservationOptions<T>,
): Promise<BoundedObservationResult<T>> {
  return boundedCheck(reader, options, "wait");
}

async function pollBounded<T extends TraceValue>(
  reader: BoundedObservationReader<T>, options: BoundedObservationOptions<T>,
): Promise<BoundedObservationResult<T>> {
  if (typeof reader !== "function") throw new Error("Bounded observations require a reader function.");
  const clock = options.clock ?? systemClock;
  const task = startDeadlineTask(async (deadline) => {
    const timeoutMs = deadline.remainingMs();
    const assertionClock = cancellationAwareClock(deadline, clock, deadline.deadlineMs - timeoutMs);
    const assertion = await pollObservation(async (readContext) => {
      try {
        deadline.throwIfCancelled();
        const remainingMs = Math.min(readContext.remainingMs, deadline.remainingMs());
        if (remainingMs <= 0 || deadline.signal.aborted) throw deadline.signal.reason;
        const observation = await reader(Object.freeze({
          ...readContext, deadlineMs: deadline.deadlineMs, remainingMs, signal: deadline.signal,
        }));
        if (deadline.signal.aborted) {
          deadline.acknowledgeCancellation();
          throw deadline.signal.reason;
        }
        return observation;
      } catch (error) {
        if (deadline.signal.aborted) deadline.acknowledgeCancellation();
        throw error;
      }
    }, {
      expectation: options.expectation, timeoutMs, clock: assertionClock,
      ...(options.pollIntervalMs === undefined ? {} : { pollIntervalMs: options.pollIntervalMs }),
      ...(options.criterionId === undefined ? {} : { criterionId: options.criterionId }),
      ...(options.evidenceIds === undefined ? {} : { evidenceIds: options.evidenceIds }),
    });
    if (deadline.signal.aborted) deadline.acknowledgeCancellation();
    return assertion;
  }, {
    timeoutMs: options.timeoutMs,
    ...(options.cancellationGraceMs === undefined ? {} : { cancellationGraceMs: options.cancellationGraceMs }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
    clock,
  });
  return observationResult(await task.outcome, task.context.startedAtMs, task.context.deadlineMs);
}

/** Await inside context.criterion(); non-passing results carry a structured bounded receipt. */
export function assertObservationBounded<T extends TraceValue>(
  reader: BoundedObservationReader<T>, options: BoundedObservationOptions<T>,
): Promise<BoundedObservationResult<T>> {
  return boundedCheck(reader, options, "assert");
}

function boundedCheck<T extends TraceValue>(reader: BoundedObservationReader<T>,
  options: BoundedObservationOptions<T>, mode: "assert" | "wait"): Promise<BoundedObservationResult<T>> {
  // Keep only a reference: the envelope is read once, by the assertion itself, so a
  // getter-backed envelope cannot behave differently for the verdict. Reads that
  // complete after cancellation are discarded by the assertion and are not kept here.
  let lastRead: { readonly envelope: unknown } | undefined;
  const observed: BoundedObservationReader<T> = typeof reader !== "function" ? reader
    : async (context) => {
      const observation = await reader(context);
      if (!context.signal.aborted) lastRead = { envelope: observation };
      return observation;
    };
  function failureFor(result: BoundedObservationResult<T>) {
    const error = new BoundedObservationAssertionError(result);
    // A deadline can stop the inner assertion before it returns. The verdict is fixed
    // by now, so describing the last completed read cannot change it.
    if (result.assertion === null) {
      attachErrorExpectation(error, { expected: declaredExpected(options),
        actual: lastRead === undefined ? undefined : describeRead(lastRead.envelope) });
    }
    return error;
  }
  // A deadline can stop the inner poll before it reports what it expected.
  return managedCheck(mode, () => pollBounded(observed, options), failureFor,
    (result) => checkIdentity(reader, result.assertion?.expected ?? declaredExpected(options)));
}

function describeRead(envelope: unknown): TraceValue | undefined {
  try { return observationSummary(snapshotObservation(envelope)); } catch { return undefined; }
}

function declaredExpected<T extends TraceValue>(options: BoundedObservationOptions<T>):
  TraceValue | undefined {
  try {
    const expectation = options.expectation;
    return expectation.kind === "absent" ? "absent" : expectation.expected;
  } catch { return undefined; }
}

export function recordedBoundedResult(error: unknown): BoundedObservationResult<TraceValue> | undefined {
  try {
    return Object.getOwnPropertyDescriptor(error, boundedObservationResult)?.value;
  } catch { return undefined; }
}

export class BoundedObservationAssertionError<T extends TraceValue = TraceValue> extends Error {
  constructor(readonly result: BoundedObservationResult<T>) {
    super(`Bounded observation assertion ${result.status}: ${result.failure?.message ?? "Expectation was not established."}`);
    this.name = "BoundedObservationAssertionError";
    Object.defineProperty(this, boundedObservationResult, { value: result });
    attachErrorDiagnostic(this, "boundedObservationAssertion", result);
    if (result.assertion !== null) attachErrorExpectation(this, observationExpectation(result.assertion));
  }
}

/**
 * Runs best-effort diagnostic capture under one deadline. Callback failures are returned,
 * not thrown, so a caller can preserve its original error. This helper does not publish
 * artifacts and its result is not a Case verdict.
 */
export async function captureBoundedDiagnostic<T>(
  callback: (context: BoundedDiagnosticContext) => T | PromiseLike<T>,
  options: BoundedDiagnosticOptions,
): Promise<BoundedDiagnosticResult<T>> {
  if (typeof callback !== "function") throw new Error("Diagnostic capture callback must be a function.");
  const task = startDeadlineTask((deadline) => Promise.resolve(diagnosticOnly(() => callback(Object.freeze({
    signal: deadline.signal, remainingMs: deadline.remainingMs,
  })))).then(
    (payload) => { if (deadline.signal.aborted) deadline.acknowledgeCancellation(); return payload; },
    (error: unknown) => { if (deadline.signal.aborted) deadline.acknowledgeCancellation(); throw error; },
  ), options);
  const outcome = await task.outcome;
  const common = diagnosticCommon(outcome, task.context);
  if (outcome.status === "timedOut") return Object.freeze({ ...common, status: "timedOut" });
  if (outcome.status === "cancelled") return Object.freeze({ ...common, status: "cancelled" });
  if (outcome.status === "clockFailed") return Object.freeze({ ...common, status: "clockFailed",
    failure: failure("clockFailed", outcome.clockFailure?.message ?? "Diagnostic clock failed.") });
  const settlement = outcome.settlement;
  if (settlement?.status === "fulfilled") {
    return Object.freeze({ ...common, status: "captured", payload: settlement.value });
  }
  const cause = settlement?.status === "rejected" ? settlement.reason : new Error("Diagnostic callback did not settle.");
  return Object.freeze({ ...common, status: "failed", failure: summarized("diagnosticFailed", cause), cause });
}

function observationResult<T extends TraceValue>(outcome: DeadlineTaskOutcome<ObservationAssertionResult<T>>,
  startedAtMs: number, deadlineMs: number): BoundedObservationResult<T> {
  const settlement = outcome.settlement;
  const assertion = settlement?.status === "fulfilled" ? settlement.value : null;
  const cause = settlement?.status === "rejected" ? settlement.reason : null;
  const status = outcome.status === "settled"
    ? assertion?.status ?? "failed"
    : outcome.status;
  const result: BoundedObservationResult<T> = {
    status, stopStatus: outcome.stopStatus, started: outcome.started, startedAtMs, deadlineMs, assertion,
    failure: outcome.status === "settled"
      ? assertion?.failure ?? (cause === null ? null : summarized("boundedObservationFailed", cause))
      : cancellationFailure(outcome),
    cancellation: outcome.cancellation, cancellationAcknowledged: outcome.cancellationAcknowledged,
    clockFailure: outcome.clockFailure,
  };
  return Object.freeze(result);
}

function diagnosticCommon<T>(outcome: DeadlineTaskOutcome<T>, context: DeadlineTaskContext) {
  return { stopStatus: outcome.stopStatus, started: outcome.started,
    startedAtMs: context.startedAtMs, deadlineMs: context.deadlineMs,
    cancellation: outcome.cancellation, cancellationAcknowledged: outcome.cancellationAcknowledged,
    clockFailure: outcome.clockFailure } as const;
}

function cancellationFailure<T>(outcome: DeadlineTaskOutcome<T>): AssertionFailure | null {
  if (outcome.clockFailure !== null) return failure("clockFailed", outcome.clockFailure.message);
  return outcome.cancellation === null ? null
    : failure(outcome.cancellation.kind, outcome.cancellation.message);
}

function summarized(code: string, cause: unknown): AssertionFailure {
  return failure(code, errorSummary(code, cause).message);
}

function failure(code: string, message: string): AssertionFailure {
  return Object.freeze({ code, message });
}
