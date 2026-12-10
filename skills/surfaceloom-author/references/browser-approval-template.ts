import { defineCaseSpec, type CaseSpec } from "@surfaceloom/core";
import { createPlaywrightBrowserRunOptions } from "@surfaceloom/browser-playwright/v3";
import {
  assertObservation,
  bindAgentRun,
  defineCaseV3,
  defineEffect,
  expectAgent,
  runCaseV3,
  type AgentApprovalObservation,
  type AgentCallScope,
  type AgentExternalEffectObservation,
  type AgentObservationProvider,
  type BrowserSurfaceAuthor,
  type AgentResourceScope,
  type AgentRunScope,
  type AgentRunStateObservation,
  type AgentToolCallObservation,
  type CaseDefinitionV3,
  type Observation,
  type ObservationCompleteness,
  type ObservationReadContext,
  type RunCaseV3Result,
} from "@surfaceloom/test";

interface TelemetryCallRecord {
  readonly id: string;
  readonly approvalRequested: boolean;
  readonly requestedCount: number;
  readonly startedCount: number;
  readonly completedCount: number;
}

interface TelemetryRunSnapshot {
  readonly ledgerClosed: boolean;
  readonly workerDrained: boolean;
  readonly calls: readonly TelemetryCallRecord[];
}

interface OutboxProbeSnapshot {
  readonly settled: boolean;
  readonly sentCount: number;
}

export class CustomerEmailAgentProvider implements AgentObservationProvider {
  constructor(private readonly page: BrowserSurfaceAuthor, private readonly apiBaseUrl: string) {}

  async readRunState({ runId }: AgentRunScope, _context: ObservationReadContext): Promise<Observation<AgentRunStateObservation>> {
    const state = String(await this.page.perform({
      kind: "readText", locator: { kind: "testId", key: "run.status", value: "run.status" },
    })).trim();
    if (!state) return { state: "unknown", reason: "ui_status_empty" };
    return { state: "available", value: { runId, state } };
  }

  async readApproval({ runId, callId }: AgentCallScope, _context: ObservationReadContext): Promise<Observation<AgentApprovalObservation>> {
    const snap = await this.fetchJson<TelemetryRunSnapshot>(`/test-hooks/runs/${encodeURIComponent(runId)}`);
    const call = snap.calls.find((item) => item.id === callId);
    if (call === undefined) return { state: "unknown", reason: "call_not_recorded_yet" };
    return {
      state: "available",
      value: { runId, callId, requested: Boolean(call.approvalRequested) },
    };
  }

  async readToolCall({ runId, callId }: AgentCallScope, _context: ObservationReadContext): Promise<Observation<AgentToolCallObservation>> {
    const snap = await this.fetchJson<TelemetryRunSnapshot>(`/test-hooks/runs/${encodeURIComponent(runId)}`);
    const call = snap.calls.find((item) => item.id === callId);
    if (call === undefined) return { state: "unknown", reason: "ledger_entry_missing" };
    const completeness: ObservationCompleteness = {
      kind: "barrier",
      id: `run-settled:${runId}`,
      complete: Boolean(snap.ledgerClosed && snap.workerDrained),
    };
    return {
      state: "available",
      completeness,
      value: {
        runId,
        callId,
        requested: call.requestedCount,
        started: call.startedCount,
        completed: call.completedCount,
      },
    };
  }

  async readExternalEffects({ runId, resource }: AgentResourceScope, _context: ObservationReadContext): Promise<Observation<AgentExternalEffectObservation>> {
    const outbox = await this.fetchJson<OutboxProbeSnapshot>(`/test-hooks/outbox?runId=${encodeURIComponent(runId)}`);
    return {
      state: "available",
      completeness: {
        kind: "barrier",
        id: `run-settled:${runId}`,
        complete: Boolean(outbox.settled),
      },
      value: { runId, resource, boundary: "external", count: outbox.sentCount },
    };
  }

  bind(runId: string, callId: string) {
    return bindAgentRun({
      provider: this,
      runId,
      approvalCallId: callId,
      tools: [{ toolId: "send-customer-email", callId }],
      assertion: { timeoutMs: 3_000, pollIntervalMs: 50 },
    });
  }

  private async fetchJson<T>(pathname: string): Promise<T> {
    const response = await fetch(new URL(pathname, this.apiBaseUrl));
    if (!response.ok) throw new Error(`Telemetry endpoint HTTP ${response.status}`);
    return (await response.json()) as T;
  }
}

export const denyCustomerEmailSpec = defineCaseSpec({
  id: "agent.customer-email.deny",
  locale: "en-US",
  platforms: ["web"],
  suite: { id: "agent.approvals", name: "Customer Email Approvals" },
  name: "Denying send-customer-email prevents tool execution and outbound delivery",
  intent: "Prove rejecting the approval gate stops execution and leaves the SMTP outbox empty.",
  preconditions: [{ id: "agent-ready", text: "Local agent server and outbox probe are reachable." }],
  acceptanceCriteria: [
    { id: "approval-requested", text: "Run requests approval before invoking send-customer-email." },
    { id: "ui-denied", text: "UI transitions the run to denied after clicking Deny." },
    { id: "zero-tool-starts", text: "Closed tool-call ledger records zero starts and completions." },
    { id: "no-outbound-email", text: "Independent SMTP outbox probe records zero sent messages." },
  ],
  sideEffect: "externalEffect",
});

export function createDenyCustomerEmailCase(
  spec: CaseSpec,
  agentBaseUrl: string,
): CaseDefinitionV3 {
  return defineCaseV3({
    spec,
    run: async (context) => {
      const page = context.surface("page");
      if (page.kind !== "browser") throw new Error("Expected browser surface.");
      const provider = new CustomerEmailAgentProvider(page, agentBaseUrl);
      await page.perform({ kind: "navigate", url: `${agentBaseUrl}/chat` });
      await page.perform({ kind: "click", locator: { kind: "testId", key: "draft.send", value: "draft.send" } });
      await page.perform({ kind: "waitVisible", locator: { kind: "testId", key: "approval.deny", value: "approval.deny" } });
      const runId = String(await page.perform({ kind: "readText", locator: { kind: "testId", key: "run.id", value: "run.id" } })).trim();
      const callId = String(await page.perform({ kind: "readText", locator: { kind: "testId", key: "call.id", value: "call.id" } })).trim();
      const run = provider.bind(runId, callId);
      const barrier = { kind: "barrier" as const, id: `run-settled:${run.runId}` };
      await context.criterion("approval-requested", () =>
        expectAgent(run).toHaveRequestedApproval({ criterionId: "approval-requested" }));
      await page.perform({ kind: "click", locator: { kind: "testId", key: "approval.deny", value: "approval.deny" } });
      const outcomes = await Promise.allSettled([
        context.criterion("ui-denied", () =>
          expectAgent(run).toHaveRunState("denied", { criterionId: "ui-denied" })),
        context.criterion("zero-tool-starts", () =>
          assertObservation((ctx) => provider.readToolCall({ runId: run.runId, callId }, ctx), {
            expectation: {
              kind: "negative-value",
              expected: { started: 0, completed: 0 },
              matches: (v) => v.requested === 1 && v.started === 0 && v.completed === 0,
              completeness: barrier,
            },
            timeoutMs: 3_000,
            criterionId: "zero-tool-starts",
          })),
        context.criterion("no-outbound-email", () =>
          expectAgent(run.resource("smtp.outbox")).toHaveNoExternalEffect({
            barrier,
            criterionId: "no-outbound-email",
          })),
      ]);
      const errors = outcomes.flatMap((o) => (o.status === "rejected" ? [o.reason] : []));
      if (errors.length === 1) throw errors[0];
      if (errors.length > 1) throw new AggregateError(errors, "Multiple denial criteria failed.");
    },
  });
}

export async function runCustomerEmailCase(
  caseDef: CaseDefinitionV3,
  outputDirectory: string,
): Promise<RunCaseV3Result> {
  const effects = [
    defineEffect({ resource: "browser.session", operation: "execute", boundary: "local", securitySensitive: false, recovery: "unknown" }),
    defineEffect({ resource: "browser.navigate", operation: "write", boundary: "external", securitySensitive: false, recovery: "unknown" }),
    defineEffect({ resource: "browser.click", operation: "write", boundary: "local", securitySensitive: false, recovery: "unknown" }),
    defineEffect({ resource: "browser.waitVisible", operation: "read", boundary: "local", securitySensitive: false, recovery: "notNeeded" }),
    defineEffect({ resource: "browser.readText", operation: "read", boundary: "local", securitySensitive: false, recovery: "notNeeded" }),
  ];
  return runCaseV3(
    caseDef,
    createPlaywrightBrowserRunOptions({
      spec: caseDef.spec,
      run: { id: "agent-ci-001", title: "Agent Approval Suite", app: { id: "app.agent", name: "Target Agent" } },
      outputDirectory,
      effects,
      policy: {
        maximumSideEffect: "externalEffect",
        grants: effects.map((e) => ({
          resource: e.resource,
          operations: [e.operation],
          boundaries: [e.boundary],
          ...(e.recovery === "unknown" ? { allowUnknownRecovery: true } : {}),
        })),
      },
    }),
  );
}
