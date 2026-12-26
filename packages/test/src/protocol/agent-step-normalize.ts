import {
  createTrustedAgentStepError,
  type AgentStepDriverResult,
  type AgentStepMode,
  type AgentStepToolCallRecord,
  type AgentStepToolFailurePolicy,
  type AgentStepVerdict,
} from "./agent-step-contracts.js";

/** Strict machine-safe identifier: prevents raw paths, secrets, URLs, or free text in receipts/IDs. */
const SAFE_MACHINE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

/** Strict evidence reference ID: rejects placeholder tokens like "<non-empty-id>" or free-form prose. */
const SAFE_EVIDENCE_REF_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function assertSafeMachineId(value: unknown, fieldName: string): string {
  if (typeof value !== "string" || !SAFE_MACHINE_ID_RE.test(value)) {
    throw createTrustedAgentStepError(
      "invalid_options",
      `Agent step ${fieldName} must be a safe machine identifier (1-64 chars: [A-Za-z0-9._:-]).`,
    );
  }
  return value;
}

export function validateAllowedTools(raw: unknown): readonly string[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw createTrustedAgentStepError(
      "invalid_options",
      "runAgentStep requires a non-empty allowedTools allowlist.",
    );
  }
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string" || item === "*" || !SAFE_MACHINE_ID_RE.test(item)) {
      throw createTrustedAgentStepError(
        "invalid_options",
        "allowedTools entries must be safe non-wildcard tool identifiers.",
      );
    }
    if (seen.has(item)) {
      throw createTrustedAgentStepError(
        "invalid_options",
        "allowedTools must not contain duplicate tool names.",
      );
    }
    seen.add(item);
    normalized.push(item);
  }
  return Object.freeze(normalized);
}

export function parseStrictJsonObject(rawText: string, contextLabel: string): Record<string, unknown> {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw createTrustedAgentStepError("invalid_verdict", `${contextLabel} returned empty JSON output.`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw createTrustedAgentStepError("invalid_verdict", `${contextLabel} returned invalid JSON output.`);
  }
  if (!isPlainObject(parsed)) {
    throw createTrustedAgentStepError("invalid_verdict", `${contextLabel} JSON output must be an object.`);
  }
  return parsed;
}

export function normalizeVerdict(raw: unknown): AgentStepVerdict {
  if (!isPlainObject(raw)) {
    throw createTrustedAgentStepError("invalid_verdict", "Agent verdict must be a plain JSON object.");
  }
  const status = raw.status;
  if (status !== "achieved" && status !== "not_achieved" && status !== "uncertain") {
    throw createTrustedAgentStepError(
      "invalid_verdict",
      "Agent verdict status must be one of: achieved, not_achieved, uncertain.",
    );
  }
  const rawRefs = raw.evidenceRefs;
  if (rawRefs !== undefined && !Array.isArray(rawRefs)) {
    throw createTrustedAgentStepError("invalid_verdict", "Agent verdict evidenceRefs must be an array of IDs.");
  }
  const refs: string[] = [];
  if (Array.isArray(rawRefs)) {
    const seen = new Set<string>();
    for (const item of rawRefs) {
      if (typeof item !== "string" || !SAFE_EVIDENCE_REF_RE.test(item)) {
        throw createTrustedAgentStepError(
          "invalid_verdict",
          "Agent verdict evidenceRefs entries must be non-empty safe evidence identifiers.",
        );
      }
      if (!seen.has(item)) {
        seen.add(item);
        refs.push(item);
      }
    }
  }
  if ((status === "achieved" || status === "not_achieved") && refs.length === 0) {
    throw createTrustedAgentStepError(
      "invalid_verdict",
      `Agent verdict "${status}" requires at least one valid evidenceRef.`,
    );
  }
  return Object.freeze({
    status,
    evidenceRefs: Object.freeze(refs),
  });
}

export interface NormalizationPolicy {
  readonly mode: AgentStepMode;
  readonly maxSteps: number;
  readonly maxToolCalls: number;
  readonly allowedToolSet: ReadonlySet<string>;
  readonly onToolFailure: AgentStepToolFailurePolicy;
}

/**
 * Unconditionally validates and deeply clones any driver result (built-in or custom)
 * into a frozen, secret-free snapshot. Prevents bypass of maxSteps, maxToolCalls,
 * allowedTools, tool failure policy, verdict schema, or post-return mutation.
 */
export function normalizeDriverResult(raw: unknown, policy: NormalizationPolicy): AgentStepDriverResult {
  if (!isPlainObject(raw)) {
    throw createTrustedAgentStepError("driver_failed", "Agent driver returned a non-object result.");
  }

  const stepsExecuted = raw.stepsExecuted;
  if (typeof stepsExecuted !== "number" || !Number.isSafeInteger(stepsExecuted) || stepsExecuted < 1) {
    throw createTrustedAgentStepError("driver_failed", "Agent driver returned an invalid stepsExecuted count.");
  }
  if (stepsExecuted > policy.maxSteps) {
    throw createTrustedAgentStepError(
      "max_steps_exceeded",
      `Agent driver reported stepsExecuted=${stepsExecuted}, exceeding maxSteps=${policy.maxSteps}.`,
    );
  }

  if (!Array.isArray(raw.toolCalls)) {
    throw createTrustedAgentStepError("driver_failed", "Agent driver returned a non-array toolCalls list.");
  }
  if (raw.toolCalls.length > policy.maxToolCalls) {
    throw createTrustedAgentStepError(
      "max_tool_calls_exceeded",
      `Agent driver reported ${raw.toolCalls.length} tool calls, exceeding maxToolCalls=${policy.maxToolCalls}.`,
    );
  }

  const toolCalls: AgentStepToolCallRecord[] = [];
  let sawToolFailure = false;
  for (const item of raw.toolCalls) {
    if (!isPlainObject(item)) {
      throw createTrustedAgentStepError("driver_failed", "Agent driver returned a malformed tool call record.");
    }
    const { step, toolName, ok, durationMs } = item;
    if (typeof step !== "number" || !Number.isSafeInteger(step) || step < 1 || step > stepsExecuted) {
      throw createTrustedAgentStepError("driver_failed", "Tool call record contains an out-of-range step index.");
    }
    if (typeof toolName !== "string" || !SAFE_MACHINE_ID_RE.test(toolName)) {
      throw createTrustedAgentStepError("disallowed_tool", "Tool call record contains an invalid tool name.");
    }
    if (!policy.allowedToolSet.has(toolName)) {
      throw createTrustedAgentStepError("disallowed_tool", `Agent invoked disallowed tool on step ${step}.`);
    }
    if (typeof ok !== "boolean") {
      throw createTrustedAgentStepError("driver_failed", "Tool call record must have a boolean ok status.");
    }
    if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs < 0) {
      throw createTrustedAgentStepError("driver_failed", "Tool call record must have a non-negative durationMs.");
    }
    if (!ok) {
      sawToolFailure = true;
    }
    toolCalls.push(Object.freeze({ step, toolName, ok, durationMs }));
  }

  if (sawToolFailure && policy.onToolFailure === "fail") {
    throw createTrustedAgentStepError(
      "tool_failed",
      "One or more tool invocations failed under fail-closed onToolFailure policy.",
    );
  }

  let verdict: AgentStepVerdict | undefined;
  if (policy.mode === "act-and-verify") {
    if (raw.verdict === undefined) {
      throw createTrustedAgentStepError("invalid_verdict", "act-and-verify mode requires a structured verdict.");
    }
    verdict = normalizeVerdict(raw.verdict);
  } else if (raw.verdict !== undefined) {
    verdict = normalizeVerdict(raw.verdict);
  }

  return Object.freeze({
    stepsExecuted,
    toolCalls: Object.freeze(toolCalls),
    ...(verdict !== undefined ? { verdict } : {}),
  });
}

export function safeSerializeJson(value: unknown, fallbackLabel: string): string {
  try {
    const serialized = JSON.stringify(value ?? null);
    return serialized === undefined ? "null" : serialized;
  } catch {
    throw createTrustedAgentStepError("driver_failed", `${fallbackLabel} could not be serialized to JSON.`);
  }
}
