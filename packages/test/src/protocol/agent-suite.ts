import { randomUUID } from "node:crypto";
import { defineCaseSpec, type CaseSpec } from "@surfaceloom/core";
import {
  createTrustedAgentStepError,
  sanitizeAgentStepError,
  type AgentStepDriver,
  type AgentStepReceipt,
  type ApiToolLoopDriverOptions,
  type CliAgentDriverOptions,
} from "./agent-step-contracts.js";
import { createApiToolLoopDriver } from "./agent-step-api.js";
import { createCliAgentDriver } from "./agent-step-cli.js";
import { assertSafeMachineId, validateAllowedTools } from "./agent-step-normalize.js";
import { runAgentStep } from "./agent-step.js";
import type {
  AgentSuite,
  AgentSuiteDefineOptions,
  AgentSuiteDiagnosticErrorEvent,
  AgentSuiteOptions,
  AgentSuitePlannedStep,
  AgentSuiteRunContext,
} from "./agent-suite-contracts.js";
import type { ExpectedFailureSpec, ProtocolCaseContext, ProtocolCaseDefinition } from "./contracts.js";
import { createMcpStdioDriver, type McpDriver } from "./mcp-driver.js";
import { ProtocolAssertionError } from "./phase-runner.js";

export type {
  AgentSuite,
  AgentSuiteActStep,
  AgentSuiteBinding,
  AgentSuiteCheckResult,
  AgentSuiteDefineOptions,
  AgentSuiteDiagnosticErrorEvent,
  AgentSuiteOptions,
  AgentSuitePlannedStep,
  AgentSuiteRunContext,
  AgentSuiteStdioMcpConfig,
  AgentSuiteVerifyStep,
} from "./agent-suite-contracts.js";

interface SnapshottedStep {
  readonly id: string;
  readonly mode: "act" | "act-and-verify";
  readonly goal: string;
  readonly tools: readonly [string, ...string[]];
  readonly maxSteps: number;
  readonly maxToolCalls: number;
  readonly hardCheck: (receipt: AgentStepReceipt, run: AgentSuiteRunContext) => boolean | Promise<boolean>;
  readonly evidenceResolver?: (ref: string, run: AgentSuiteRunContext) => boolean | Promise<boolean>;
}

const HIGH_RISK_SIDE_EFFECTS = new Set(["externalEffect", "securitySensitive"]);

function assertPositiveInt(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw createTrustedAgentStepError("invalid_options", `createAgentSuite requires ${label} to be a positive integer.`);
  }
  return value;
}

function notifyDiagnostic(
  hook: ((event: AgentSuiteDiagnosticErrorEvent) => void | Promise<void>) | undefined,
  event: AgentSuiteDiagnosticErrorEvent,
): void {
  if (!hook) return;
  try {
    const maybePromise = hook(event);
    if (maybePromise && typeof (maybePromise as PromiseLike<void>).then === "function") {
      Promise.resolve(maybePromise).catch(() => {});
    }
  } catch {
    // Both sync throws and async rejections from diagnostic callbacks are isolated.
  }
}

function snapshotExpectFail(raw: ExpectedFailureSpec | undefined): ExpectedFailureSpec | undefined {
  if (raw === undefined) return undefined;
  return Object.freeze({
    phase: raw.phase,
    issue: raw.issue,
    ...(raw.assertion !== undefined ? { assertion: raw.assertion } : {}),
    ...(raw.reason !== undefined ? { reason: raw.reason } : {}),
  });
}

function cloneEnv(env: Record<string, string | undefined> | undefined): Record<string, string | undefined> | undefined {
  return env ? { ...env } : undefined;
}

function cloneHeaders(headers: Record<string, string> | undefined): Record<string, string> | undefined {
  return headers ? { ...headers } : undefined;
}

/**
 * Declarative, fail-closed authoring layer over `runProtocolCase` + `runAgentStep`.
 *
 * Eliminates repeated Case/phase/MCP/driver boilerplate while strictly enforcing:
 * - Frozen CaseSpec identity (`defineCaseSpec`) and per-run unique `runId`.
 * - Explicit runner-owned authorization gate for `externalEffect` / `securitySensitive` Cases.
 * - Compile-time & runtime separation of API+MCP vs CLI bindings with isolated snapshots.
 * - Mandatory deterministic strict-boolean `hardCheck` on every step (`false` -> assertion, non-boolean/throw -> infra).
 * - Mandatory `evidenceResolver` on every `"act-and-verify"` step.
 * - Zero process spawning or secret access at `define()` time.
 */
export function createAgentSuite(options: AgentSuiteOptions): AgentSuite {
  if (!options || typeof options !== "object") {
    throw createTrustedAgentStepError("invalid_options", "createAgentSuite requires an options object.");
  }
  const scenario = assertSafeMachineId(options.scenario, "suite scenario");
  const timeoutMs = assertPositiveInt(options.timeoutMs, "timeoutMs");
  const maxStepsPerStep = assertPositiveInt(options.maxStepsPerStep, "maxStepsPerStep");
  const maxToolCallsPerStep = options.maxToolCallsPerStep !== undefined
    ? assertPositiveInt(options.maxToolCallsPerStep, "maxToolCallsPerStep")
    : maxStepsPerStep * 4;
  const maxTotalSteps = options.maxTotalSteps !== undefined
    ? assertPositiveInt(options.maxTotalSteps, "maxTotalSteps")
    : undefined;
  if (typeof options.bind !== "function") {
    throw createTrustedAgentStepError("invalid_options", "createAgentSuite requires a bind(run) factory function.");
  }
  if (options.authorizeSideEffect !== undefined && typeof options.authorizeSideEffect !== "function") {
    throw createTrustedAgentStepError("invalid_options", "authorizeSideEffect must be a function when provided.");
  }
  const bindFn = options.bind;
  const authorizeSideEffect = options.authorizeSideEffect;
  const diagnosticHook = options.onDiagnosticError;

  return Object.freeze({
    define(
      spec: CaseSpec,
      steps: readonly [AgentSuitePlannedStep, ...AgentSuitePlannedStep[]],
      defineOptions?: AgentSuiteDefineOptions,
    ): ProtocolCaseDefinition {
      const frozenSpec = defineCaseSpec(spec);

      if (!Array.isArray(steps) || steps.length === 0) {
        throw createTrustedAgentStepError("invalid_options", "AgentSuite.define requires at least one planned step.");
      }
      if (maxTotalSteps !== undefined && maxTotalSteps < steps.length) {
        throw createTrustedAgentStepError(
          "invalid_options",
          `AgentSuite maxTotalSteps=${maxTotalSteps} cannot satisfy ${steps.length} required steps.`,
        );
      }

      const seenStepIds = new Set<string>();
      const snapshottedSteps: SnapshottedStep[] = [];

      for (const step of steps) {
        if (!step || typeof step !== "object") {
          throw createTrustedAgentStepError("invalid_options", "Planned step must be an object.");
        }
        const stepId = assertSafeMachineId(step.id, "step id");
        if (stepId === "setup") {
          throw createTrustedAgentStepError("invalid_options", 'Step id "setup" is reserved for agent.setup.');
        }
        if (seenStepIds.has(stepId)) {
          throw createTrustedAgentStepError("invalid_options", `Duplicate step id "${stepId}" in AgentSuite.define.`);
        }
        seenStepIds.add(stepId);

        if (step.mode !== "act" && step.mode !== "act-and-verify") {
          throw createTrustedAgentStepError("invalid_options", `Step "${stepId}" mode must be "act" or "act-and-verify".`);
        }
        if (typeof step.goal !== "string" || !step.goal.trim()) {
          throw createTrustedAgentStepError("invalid_options", `Step "${stepId}" requires a non-empty goal.`);
        }
        const tools = validateAllowedTools(step.tools) as readonly [string, ...string[]];
        const stepMaxSteps = step.maxSteps !== undefined
          ? assertPositiveInt(step.maxSteps, `step "${stepId}" maxSteps`)
          : maxStepsPerStep;
        const stepMaxToolCalls = step.maxToolCalls !== undefined
          ? assertPositiveInt(step.maxToolCalls, `step "${stepId}" maxToolCalls`)
          : maxToolCallsPerStep;

        if (typeof step.hardCheck !== "function") {
          throw createTrustedAgentStepError("invalid_options", `Step "${stepId}" requires a hardCheck function.`);
        }
        if (step.mode === "act-and-verify") {
          if (typeof step.evidenceResolver !== "function") {
            throw createTrustedAgentStepError(
              "invalid_options",
              `Step "${stepId}" in act-and-verify mode requires an evidenceResolver function.`,
            );
          }
        } else if ((step as { evidenceResolver?: unknown }).evidenceResolver !== undefined) {
          throw createTrustedAgentStepError(
            "invalid_options",
            `Step "${stepId}" in act mode must not specify evidenceResolver.`,
          );
        }

        snapshottedSteps.push(Object.freeze({
          id: stepId,
          mode: step.mode,
          goal: step.goal,
          tools,
          maxSteps: stepMaxSteps,
          maxToolCalls: stepMaxToolCalls,
          hardCheck: step.hardCheck as SnapshottedStep["hardCheck"],
          ...(step.mode === "act-and-verify"
            ? { evidenceResolver: step.evidenceResolver }
            : {}),
        }));
      }

      const frozenSteps = Object.freeze(snapshottedSteps);
      const expectFail = snapshotExpectFail(defineOptions?.expectFail);
      const tags = frozenSpec.tags && frozenSpec.tags.length > 0 ? Object.freeze([...frozenSpec.tags]) : undefined;

      return Object.freeze({
        id: frozenSpec.id,
        domain: frozenSpec.suite.id,
        scenario,
        title: frozenSpec.name,
        ...(tags !== undefined ? { tags } : {}),
        timeoutMs,
        ...(expectFail !== undefined ? { expectFail } : {}),
        async run(ctx: ProtocolCaseContext) {
          const runId = randomUUID();
          const runContext: AgentSuiteRunContext = Object.freeze({
            spec: frozenSpec,
            runId,
            signal: ctx.signal,
            remainingMs: () => ctx.remainingMs(),
          });

          let driver!: AgentStepDriver;

          await ctx.phase("agent.setup", async () => {
            try {
              if (HIGH_RISK_SIDE_EFFECTS.has(frozenSpec.sideEffect)) {
                if (!authorizeSideEffect) {
                  throw createTrustedAgentStepError(
                    "invalid_options",
                    `Case sideEffect "${frozenSpec.sideEffect}" requires explicit authorizeSideEffect approval.`,
                  );
                }
                const authorized = await authorizeSideEffect(frozenSpec, runContext);
                if (authorized !== true) {
                  throw createTrustedAgentStepError(
                    "invalid_options",
                    `Execution of high-risk sideEffect "${frozenSpec.sideEffect}" was not authorized.`,
                  );
                }
              }

              const binding = bindFn(runContext);
              if (!binding || typeof binding !== "object") {
                throw createTrustedAgentStepError("invalid_options", "AgentSuite bind(run) returned an invalid binding.");
              }
              if (binding.kind === "api") {
                if (!binding.api || typeof binding.api !== "object") {
                  throw createTrustedAgentStepError("invalid_options", "API binding requires an api config object.");
                }
                if ((binding.api as { mcp?: unknown }).mcp !== undefined) {
                  throw createTrustedAgentStepError(
                    "invalid_options",
                    "API binding must pass MCP config via binding.mcp, not binding.api.mcp.",
                  );
                }
                let mcp: McpDriver | undefined;
                if (binding.mcp) {
                  const mcpArgs = binding.mcp.args ? Object.freeze([...binding.mcp.args]) : undefined;
                  const mcpEnv = cloneEnv(binding.mcp.env);
                  mcp = await createMcpStdioDriver({
                    command: binding.mcp.command,
                    ...(mcpArgs !== undefined ? { args: mcpArgs } : {}),
                    ...(binding.mcp.cwd !== undefined ? { cwd: binding.mcp.cwd } : {}),
                    ...(mcpEnv !== undefined ? { env: mcpEnv } : {}),
                    ...(binding.mcp.inheritEnv !== undefined ? { inheritEnv: binding.mcp.inheritEnv } : {}),
                    ...(binding.mcp.killGraceMs !== undefined ? { killGraceMs: binding.mcp.killGraceMs } : {}),
                    context: ctx,
                    tracePayload: "metadata-only",
                  });
                  await mcp.initialize(undefined, {
                    signal: ctx.signal,
                    timeoutMs: ctx.remainingMs(),
                  });
                }
                const apiHeaders = cloneHeaders(binding.api.headers);
                const apiTools = binding.api.tools ? Object.freeze([...binding.api.tools]) : undefined;
                const apiOpts: ApiToolLoopDriverOptions = {
                  ...(binding.api.name !== undefined ? { name: binding.api.name } : {}),
                  baseUrl: binding.api.baseUrl,
                  ...(binding.api.endpointPath !== undefined ? { endpointPath: binding.api.endpointPath } : {}),
                  model: binding.api.model,
                  ...(binding.api.apiKey !== undefined ? { apiKey: binding.api.apiKey } : {}),
                  ...(apiHeaders !== undefined ? { headers: apiHeaders } : {}),
                  ...(binding.api.systemPrompt !== undefined ? { systemPrompt: binding.api.systemPrompt } : {}),
                  ...(apiTools !== undefined ? { tools: apiTools } : {}),
                  ...(mcp ? { mcp } : {}),
                };
                driver = createApiToolLoopDriver(apiOpts);
              } else if (binding.kind === "cli") {
                if ((binding as { mcp?: unknown }).mcp !== undefined) {
                  throw createTrustedAgentStepError("invalid_options", "CLI binding cannot attach a Node MCP instance.");
                }
                if (!binding.cli || typeof binding.cli !== "object" || typeof binding.cli.parseOutput !== "function") {
                  throw createTrustedAgentStepError("invalid_options", "CLI binding requires an explicit parseOutput.");
                }
                const cliArgs = Array.isArray(binding.cli.args)
                  ? Object.freeze([...binding.cli.args])
                  : binding.cli.args;
                const cliEnv = cloneEnv(binding.cli.env);
                const cliOpts: CliAgentDriverOptions = {
                  ...(binding.cli.name !== undefined ? { name: binding.cli.name } : {}),
                  command: binding.cli.command,
                  ...(cliArgs !== undefined ? { args: cliArgs } : {}),
                  ...(binding.cli.cwd !== undefined ? { cwd: binding.cli.cwd } : {}),
                  ...(cliEnv !== undefined ? { env: cliEnv } : {}),
                  ...(binding.cli.inheritEnv !== undefined ? { inheritEnv: binding.cli.inheritEnv } : {}),
                  ...(binding.cli.stdin !== undefined ? { stdin: binding.cli.stdin } : {}),
                  ...(binding.cli.killGraceMs !== undefined ? { killGraceMs: binding.cli.killGraceMs } : {}),
                  ...(binding.cli.onStderrLine !== undefined ? { onStderrLine: binding.cli.onStderrLine } : {}),
                  parseOutput: binding.cli.parseOutput,
                };
                driver = createCliAgentDriver(cliOpts);
              } else {
                throw createTrustedAgentStepError("invalid_options", "AgentSuite bind(run) returned unknown binding kind.");
              }
            } catch (err) {
              notifyDiagnostic(diagnosticHook, { caseId: frozenSpec.id, runId, stepId: "setup", error: err });
              throw sanitizeAgentStepError(err);
            }
          });

          let totalStepsUsed = 0;

          for (const step of frozenSteps) {
            await ctx.phase(`agent.${step.id}`, async () => {
              const remainingStepBudget = maxTotalSteps !== undefined
                ? maxTotalSteps - totalStepsUsed
                : step.maxSteps;
              if (remainingStepBudget < 1) {
                throw createTrustedAgentStepError(
                  "max_steps_exceeded",
                  `AgentSuite cumulative maxTotalSteps=${maxTotalSteps} exhausted before step "${step.id}".`,
                );
              }
              const effectiveMaxSteps = Math.min(step.maxSteps, remainingStepBudget);

              const wrappedHardCheck = async (receipt: AgentStepReceipt): Promise<void> => {
                let passed: unknown;
                try {
                  passed = await step.hardCheck(receipt, runContext);
                } catch (err) {
                  notifyDiagnostic(diagnosticHook, {
                    caseId: frozenSpec.id,
                    runId,
                    stepId: step.id,
                    error: err,
                  });
                  throw createTrustedAgentStepError(
                    "driver_failed",
                    `Hard check threw an unexpected error in step "${step.id}".`,
                  );
                }
                if (passed === true) {
                  return;
                }
                if (passed === false) {
                  throw new ProtocolAssertionError(`Hard check failed in step "${step.id}".`);
                }
                throw createTrustedAgentStepError(
                  "driver_failed",
                  `Hard check returned non-boolean value in step "${step.id}".`,
                );
              };

              const baseOptions = {
                driver,
                goal: step.goal,
                maxSteps: effectiveMaxSteps,
                maxToolCalls: step.maxToolCalls,
                timeoutMs: ctx.remainingMs(),
                allowedTools: step.tools,
                onToolFailure: "fail" as const,
                hardChecks: [wrappedHardCheck],
              };

              const receipt = step.mode === "act-and-verify"
                ? await runAgentStep(ctx, {
                    ...baseOptions,
                    mode: "act-and-verify",
                    evidenceResolver: async (ref) => {
                      try {
                        return (await step.evidenceResolver!(ref, runContext)) === true;
                      } catch (err) {
                        notifyDiagnostic(diagnosticHook, {
                          caseId: frozenSpec.id,
                          runId,
                          stepId: step.id,
                          error: err,
                        });
                        return false;
                      }
                    },
                  })
                : await runAgentStep(ctx, {
                    ...baseOptions,
                    mode: "act",
                  });

              totalStepsUsed += receipt.stepsExecuted;
            });
          }
        },
      });
    },
  });
}
