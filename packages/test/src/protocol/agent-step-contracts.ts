import type { ResourceRegistration } from "../resources-contracts.js";
import type { McpDriver } from "./mcp-driver.js";

/** Controls whether an agent step only performs bounded actions or also emits a soft semantic verdict. */
export type AgentStepMode = "act" | "act-and-verify";

/** Policy when a tool execution fails or returns MCP isError=true (default: "fail"). */
export type AgentStepToolFailurePolicy = "fail" | "continue";

/** Structured soft semantic verdict emitted by an agent in "act-and-verify" mode (secret-free). */
export interface AgentStepVerdict {
  readonly status: "achieved" | "not_achieved" | "uncertain";
  readonly evidenceRefs: readonly string[];
}

/** Secret-free metadata recorded for each tool invocation inside an agent step. */
export interface AgentStepToolCallRecord {
  readonly step: number;
  readonly toolName: string;
  readonly ok: boolean;
  readonly durationMs: number;
}

/** Restricted context passed to drivers (prevents raw secret injection into wireEvents). */
export interface AgentStepDriverContext {
  readonly signal: AbortSignal;
  remainingMs(): number;
  registerResource(registration: ResourceRegistration): void;
}

export interface AgentStepExecutionInput {
  readonly goal: string;
  readonly mode: AgentStepMode;
  readonly maxSteps: number;
  readonly maxToolCalls: number;
  readonly allowedTools: readonly string[];
  readonly onToolFailure: AgentStepToolFailurePolicy;
  readonly signal: AbortSignal;
  readonly timeoutMs: number;
  readonly deadlineMonotonicMs: number;
  readonly context: AgentStepDriverContext;
}

export interface AgentStepDriverResult {
  readonly stepsExecuted: number;
  readonly toolCalls: readonly AgentStepToolCallRecord[];
  readonly verdict?: AgentStepVerdict;
}

export interface AgentStepDriver {
  /** Safe machine identifier for this driver (e.g. "cli-agent", "api-tool-loop"). */
  readonly name: string;
  execute(input: AgentStepExecutionInput): Promise<AgentStepDriverResult>;
}

/** Verifies whether an agent-cited evidenceRef exists and belongs to the current Case. */
export type AgentStepEvidenceResolver = (ref: string) => boolean | Promise<boolean>;

interface AgentStepBaseOptions {
  readonly driver: AgentStepDriver;
  readonly goal: string;
  /** Maximum model/CLI turns allowed (positive safe integer). */
  readonly maxSteps: number;
  /** Maximum total tool invocations allowed across all turns (default: maxSteps * 4). */
  readonly maxToolCalls?: number;
  /** Hard timeout for the entire step including hardChecks; clamped to remaining Case budget. */
  readonly timeoutMs?: number;
  /** Explicit tool allowlist (non-empty array of safe tool names; wildcards are rejected). */
  readonly allowedTools: readonly [string, ...string[]];
  /** Policy when a tool throws or returns MCP isError=true (default: "fail"). */
  readonly onToolFailure?: AgentStepToolFailurePolicy;
  /** Optional deterministic verifier for verdict.evidenceRefs. */
  readonly evidenceResolver?: AgentStepEvidenceResolver;
  /**
   * Deterministic hard checks executed unconditionally after a valid driver execution.
   * Always veto an agent "achieved" verdict. Returning `false` or throwing fails the step.
   */
  readonly hardChecks?: readonly ((receipt: AgentStepReceipt) => void | boolean | Promise<void | boolean>)[];
}

export interface AgentStepActOptions extends AgentStepBaseOptions {
  readonly mode?: "act";
}

export interface AgentStepVerifyOptions extends AgentStepBaseOptions {
  readonly mode: "act-and-verify";
}

export type AgentStepOptions = AgentStepActOptions | AgentStepVerifyOptions;

export interface AgentStepBaseReceipt {
  readonly driver: string;
  readonly stepsExecuted: number;
  readonly durationMs: number;
  readonly toolCalls: readonly AgentStepToolCallRecord[];
}

export interface AgentStepActReceipt extends AgentStepBaseReceipt {
  readonly mode: "act";
  readonly verdict?: undefined;
}

export interface AgentStepVerifyReceipt extends AgentStepBaseReceipt {
  readonly mode: "act-and-verify";
  readonly verdict: AgentStepVerdict;
}

export type AgentStepReceipt = AgentStepActReceipt | AgentStepVerifyReceipt;

export type AgentStepExecutionErrorCode =
  | "invalid_options"
  | "driver_failed"
  | "timeout"
  | "max_steps_exceeded"
  | "max_tool_calls_exceeded"
  | "disallowed_tool"
  | "tool_failed"
  | "invalid_verdict"
  | "uncertain_verdict"
  | "unverified_evidence";

/**
 * Infrastructure, bound, schema, or inconclusive execution error in an agent step.
 * Intentionally does NOT extend ProtocolAssertionError so phase-only `expectFail`
 * never masks broken agent infrastructure as `xfail`.
 */
export class AgentStepExecutionError extends Error {
  readonly code: AgentStepExecutionErrorCode;

  constructor(code: AgentStepExecutionErrorCode, message: string) {
    super(message);
    this.name = "AgentStepExecutionError";
    this.code = code;
  }
}

/** Module-private immutable registry of trusted built-in errors (resistant to post-throw message mutation). */
const trustedErrorSnapshots = new WeakMap<
  AgentStepExecutionError,
  { readonly code: AgentStepExecutionErrorCode; readonly message: string }
>();

const SAFE_ERROR_MESSAGE_BY_CODE: Record<AgentStepExecutionErrorCode, string> = {
  invalid_options: "Invalid agent step options.",
  driver_failed: "Agent driver failed during execution.",
  timeout: "Agent step exceeded timeout or was aborted.",
  max_steps_exceeded: "Agent step exceeded maxSteps budget.",
  max_tool_calls_exceeded: "Agent step exceeded maxToolCalls budget.",
  disallowed_tool: "Agent requested a disallowed tool.",
  tool_failed: "Agent tool execution failed.",
  invalid_verdict: "Agent returned an invalid structured verdict.",
  uncertain_verdict: "Agent returned an inconclusive 'uncertain' verdict.",
  unverified_evidence: "Agent verdict referenced unverified evidence.",
};

const VALID_ERROR_CODES = new Set<string>(Object.keys(SAFE_ERROR_MESSAGE_BY_CODE));

export function createTrustedAgentStepError(
  code: AgentStepExecutionErrorCode,
  message: string,
): AgentStepExecutionError {
  const err = new AgentStepExecutionError(code, message);
  trustedErrorSnapshots.set(err, Object.freeze({ code, message }));
  return err;
}

export function sanitizeAgentStepError(err: unknown): AgentStepExecutionError {
  if (err instanceof AgentStepExecutionError) {
    const trusted = trustedErrorSnapshots.get(err);
    if (trusted) {
      // Rebuild from immutable snapshot so post-throw `err.message = "..."` mutation cannot leak.
      return createTrustedAgentStepError(trusted.code, trusted.message);
    }
    const safeCode: AgentStepExecutionErrorCode = VALID_ERROR_CODES.has(err.code)
      ? err.code
      : "driver_failed";
    return createTrustedAgentStepError(safeCode, SAFE_ERROR_MESSAGE_BY_CODE[safeCode]);
  }
  return createTrustedAgentStepError("driver_failed", "Agent driver failed during execution.");
}

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | readonly JsonValue[] | { readonly [key: string]: JsonValue };

export interface AgentStepToolDefinition {
  readonly name: string;
  readonly description?: string;
  readonly parameters?: Record<string, unknown>;
  execute(
    args: Record<string, unknown>,
    meta: { readonly signal: AbortSignal; readonly step: number },
  ): Promise<unknown> | unknown;
}

export interface CliAgentDriverOptions {
  /** Safe machine identifier for this driver (default: "cli-agent"). */
  readonly name?: string;
  readonly command: string;
  readonly args?: readonly string[] | ((input: AgentStepExecutionInput) => readonly string[]);
  readonly cwd?: string;
  readonly env?: Record<string, string | undefined>;
  /** When false, does not inherit process.env and requires an absolute command path (default: true). */
  readonly inheritEnv?: boolean;
  readonly stdin?: string | ((input: AgentStepExecutionInput) => string);
  /** Grace period before SIGKILL on POSIX (ms, 50..30000, default: 2000). */
  readonly killGraceMs?: number;
  /**
   * Optional local-only diagnostic hook receiving CLI stderr lines in real time.
   * Never serialized into ProtocolCaseResult, Error.message, or wireEvents.
   */
  readonly onStderrLine?: (line: string) => void;
  /** Optional custom parser for strict CLI output. Must return an object matching AgentStepDriverResult. */
  readonly parseOutput?: (stdout: string, input: AgentStepExecutionInput) => AgentStepDriverResult;
}

export interface ApiToolLoopDriverOptions {
  /** Safe machine identifier for this driver (default: "api-tool-loop"). */
  readonly name?: string;
  readonly baseUrl: string;
  readonly endpointPath?: string;
  readonly model: string;
  readonly apiKey?: string;
  readonly headers?: Record<string, string>;
  readonly systemPrompt?: string;
  readonly tools?: readonly AgentStepToolDefinition[];
  readonly mcp?: Pick<McpDriver, "listTools" | "callTool">;
}
