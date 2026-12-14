import { recordedObservationAssertionResult } from "./assertion.js";
import { infrastructureErrors } from "./errors.js";
import { recordedBoundedResult } from "./runtime-helpers.js";

export type RunCaseV3FailureOrigin = "business" | "infrastructure" | "insufficient" | null;

export function mergeFailureOrigins(left: RunCaseV3FailureOrigin,
  right: RunCaseV3FailureOrigin): RunCaseV3FailureOrigin {
  if (left === "infrastructure" || right === "infrastructure") return "infrastructure";
  if (left === "business" || right === "business") return "business";
  if (left === "insufficient" || right === "insufficient") return "insufficient";
  return null;
}

export function recordedFailureOrigin(phase: string, error: unknown,
  criterionLinked: boolean): Exclude<RunCaseV3FailureOrigin, "insufficient" | null> {
  if (phase !== "criterion" && !(phase === "step" && criterionLinked)) return "infrastructure";
  if (error !== null && typeof error === "object" && infrastructureErrors.has(error)) return "infrastructure";
  const bounded = recordedBoundedResult(error);
  if (bounded?.cancellation || bounded?.clockFailure) return "infrastructure";
  const result = bounded === undefined ? recordedObservationAssertionResult(error) : bounded.assertion;
  if (result === null) return "infrastructure";
  if (result !== undefined) {
    const observation = result.actual?.observation;
    const reason = result.failure?.pendingReason;
    const mismatch = reason === "valueMismatch"
      || (reason === undefined && result.expectationKind === "value");
    return ((result.status === "timedOut" && mismatch) || result.failure?.code === "settledViolation")
      && (observation?.state === "available" || observation?.state === "absent")
      ? "business" : "infrastructure";
  }
  return "business";
}
