import type { CaseSpec } from "@surfaceloom/core";
import type {
  AgentStepActReceipt,
  AgentStepOptions,
  AgentStepReceipt,
  AgentStepVerifyReceipt,
  ApiToolLoopDriverOptions,
  CliAgentDriverOptions,
} from "./agent-step-contracts.js";
import type { ExpectedFailureSpec, ProtocolCaseDefinition } from "./contracts.js";
import type { McpStdioDriverOptions } from "./mcp-driver.js";

/** Per-execution context passed into suite bindings, hard checks, and evidence resolvers. */
export interface AgentSuiteRunContext {
  readonly spec: Readonly<CaseSpec>;
  readonly runId: string;
  readonly signal: AbortSignal;
  remainingMs(): number;
}

/** Stdio MCP server spawn options managed by createAgentSuite (always metadata-only & ResourceScope-owned). */
export type AgentSuiteStdioMcpConfig = Pick<
  McpStdioDriverOptions,
  "command" | "args" | "cwd" | "env" | "inheritEnv" | "killGraceMs"
>;

/**
 * Per-run driver binding returned by `bind(run)`.
 * Discriminated union prevents mismatched CLI + Node-MCP bindings at compile time.
 */
export type AgentSuiteBinding =
  | {
      readonly kind: "api";
      readonly mcp?: AgentSuiteStdioMcpConfig;
      readonly api: Omit<ApiToolLoopDriverOptions, "mcp"> & { readonly mcp?: never };
    }
  | {
      readonly kind: "cli";
      readonly mcp?: never;
      readonly cli: CliAgentDriverOptions & Required<Pick<CliAgentDriverOptions, "parseOutput">>;
    };

/** Strict boolean check contract: only `true` passes; `false` fails as assertion; throws fail as infra error. */
export type AgentSuiteCheckResult = boolean | Promise<boolean>;

interface AgentSuiteStepBase<R extends AgentStepReceipt> {
  /** Safe unique step identifier (must not be "setup"). Becomes phase name `agent.${id}`. */
  readonly id: string;
  readonly mode: R["mode"];
  readonly goal: string;
  readonly tools: AgentStepOptions["allowedTools"];
  /** Optional per-step model turn cap overriding suite `maxStepsPerStep`. */
  readonly maxSteps?: number;
  /** Optional per-step tool call cap overriding suite `maxToolCallsPerStep`. */
  readonly maxToolCalls?: number;
  /** Deterministic hard check executed inside the step's unified deadline. Must return `true`. */
  readonly hardCheck: (receipt: R, run: AgentSuiteRunContext) => AgentSuiteCheckResult;
}

export interface AgentSuiteActStep extends AgentSuiteStepBase<AgentStepActReceipt> {
  readonly mode: "act";
  readonly evidenceResolver?: never;
}

export interface AgentSuiteVerifyStep extends AgentSuiteStepBase<AgentStepVerifyReceipt> {
  readonly mode: "act-and-verify";
  /** Required in act-and-verify mode: verifies each agent-cited evidenceRef belongs to this run. */
  readonly evidenceResolver: (ref: string, run: AgentSuiteRunContext) => AgentSuiteCheckResult;
}

export type AgentSuitePlannedStep = AgentSuiteActStep | AgentSuiteVerifyStep;

export interface AgentSuiteDiagnosticErrorEvent {
  readonly caseId: string;
  readonly runId: string;
  readonly stepId: string;
  readonly error: unknown;
}

export interface AgentSuiteOptions {
  /** Safe scenario identifier attached to generated ProtocolCaseDefinitions. */
  readonly scenario: string;
  /** Whole-case timeout budget shared across setup and all planned steps. */
  readonly timeoutMs: number;
  /** Default per-step model/CLI turn cap. */
  readonly maxStepsPerStep: number;
  /** Optional default per-step tool call cap (defaults to maxStepsPerStep * 4). */
  readonly maxToolCallsPerStep?: number;
  /** Optional cumulative model/CLI turn cap across all steps in one Case run. */
  readonly maxTotalSteps?: number;
  /**
   * Runner-owned side-effect authorization gate required before `bind(run)` executes
   * for Cases whose `CaseSpec.sideEffect` is `"externalEffect"` or `"securitySensitive"`.
   * Must return strictly `true` to authorize execution.
   */
  readonly authorizeSideEffect?: (
    spec: Readonly<CaseSpec>,
    run: AgentSuiteRunContext,
  ) => AgentSuiteCheckResult;
  /**
   * Optional local-only diagnostic hook invoked when bind, hardCheck, or evidenceResolver throws.
   * Both sync throws and async rejections are isolated; raw errors are never serialized into results.
   */
  readonly onDiagnosticError?: (event: AgentSuiteDiagnosticErrorEvent) => void | Promise<void>;
  /** Factory invoked once per Case run during `agent.setup` to bind isolated driver/MCP resources. */
  readonly bind: (run: AgentSuiteRunContext) => AgentSuiteBinding;
}

export interface AgentSuiteDefineOptions {
  readonly expectFail?: ExpectedFailureSpec;
}

export interface AgentSuite {
  define(
    spec: CaseSpec,
    steps: readonly [AgentSuitePlannedStep, ...AgentSuitePlannedStep[]],
    options?: AgentSuiteDefineOptions,
  ): ProtocolCaseDefinition;
}
