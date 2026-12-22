import type { HttpLedger } from "../http-ledger.js";
import type {
  DeclarativeScenario,
  DeclarativeTurnSpec,
  ProtocolCaseContext,
  ProtocolCaseDefinition,
  SseEvent,
} from "./contracts.js";
import { defineProtocolCase, ProtocolAssertionError } from "./phase-runner.js";

export interface OutcomeConsistencyInput {
  readonly reportedOk: boolean;
  readonly httpStatus?: number;
  readonly exitCode?: number | null;
  readonly streamEvents?: readonly SseEvent[];
}

/**
 * Verifies that reported success matches transport/process/frame truth.
 * Catches bugs where HTTP >= 400, non-zero exitCode, or a CLI result frame
 * with `{ subtype: "success", is_error: true }` is falsely surfaced as ok.
 */
export function assertOutcomeConsistency(input: OutcomeConsistencyInput): void {
  const contradictions: string[] = [];

  if (input.httpStatus !== undefined && input.httpStatus >= 400 && input.reportedOk) {
    contradictions.push(`reportedOk=true contradicts HTTP status ${input.httpStatus}`);
  }
  if (input.exitCode !== undefined && input.exitCode !== null && input.exitCode !== 0 && input.reportedOk) {
    contradictions.push(`reportedOk=true contradicts non-zero exitCode ${input.exitCode}`);
  }

  for (const ev of input.streamEvents ?? []) {
    try {
      const parsed = JSON.parse(ev.data) as Record<string, unknown>;
      if (parsed.is_error === true && input.reportedOk) {
        contradictions.push(`reportedOk=true contradicts stream frame with is_error=true`);
      }
      if (parsed.type === "error" && input.reportedOk) {
        contradictions.push(`reportedOk=true contradicts stream error frame`);
      }
    } catch {
      // Non-JSON SSE data payloads (e.g. "[DONE]") are ignored.
    }
  }

  if (contradictions.length > 0) {
    throw new ProtocolAssertionError(
      `Outcome consistency violation: ${contradictions.join("; ")}`,
      { expected: { reportedOk: false }, actual: input },
    );
  }
}

/** Asserts zero external side effects occurred after a cancellation/decline timestamp. */
export async function assertZeroGhostEffects(
  ledger: Pick<HttpLedger, "deliveries">,
  options: { afterMs?: number; settleMs?: number } = {},
): Promise<void> {
  if (options.settleMs && options.settleMs > 0) {
    await new Promise<void>((resolve) => setTimeout(resolve, options.settleMs));
  }
  const all = ledger.deliveries();
  const ghosts = options.afterMs !== undefined
    ? all.filter((d) => d.wallMs > options.afterMs!)
    : all;
  if (ghosts.length > 0) {
    throw new ProtocolAssertionError(
      `Observed ${ghosts.length} ghost external side effect(s) after cancellation/decline.`,
      { expected: 0, actual: ghosts.length, wireEvents: ghosts },
    );
  }
}

/** Asserts that an external side effect (e.g. after concurrent duplicate approvals) fired exactly once. */
export function assertExactlyOnceEffect(
  ledger: Pick<HttpLedger, "deliveries">,
  expectedCount = 1,
): void {
  const deliveries = ledger.deliveries();
  if (deliveries.length !== expectedCount) {
    throw new ProtocolAssertionError(
      `Expected exactly ${expectedCount} external side effect(s), observed ${deliveries.length}.`,
      { expected: expectedCount, actual: deliveries.length, wireEvents: deliveries },
    );
  }
}

export interface DeclarativeTurnExecutionResult {
  readonly replyText?: string;
  readonly observedTools?: readonly string[];
  readonly abortedAtMs?: number;
}

export interface DeclarativeScenarioAdapter {
  executeTurn(
    turn: DeclarativeTurnSpec,
    ctx: ProtocolCaseContext,
  ): Promise<DeclarativeTurnExecutionResult>;
  ledger?: Pick<HttpLedger, "deliveries">;
}

/** Compiles a declarative multi-turn scenario into a phased ProtocolCaseDefinition. */
export function defineDeclarativeProtocolCase(
  scenario: DeclarativeScenario,
  createAdapter: (ctx: ProtocolCaseContext) => Promise<DeclarativeScenarioAdapter> | DeclarativeScenarioAdapter,
): ProtocolCaseDefinition {
  return defineProtocolCase({
    id: scenario.id,
    domain: scenario.domain,
    scenario: scenario.scenario,
    title: scenario.title,
    run: async (ctx) => {
      const adapter = await ctx.phase("setup", () => createAdapter(ctx));
      for (let i = 0; i < scenario.turns.length; i++) {
        const turn = scenario.turns[i]!;
        const phaseName = turn.name ?? `turn-${i + 1}`;
        await ctx.phase(phaseName, async () => {
          const beforeCount = adapter.ledger?.deliveries().length ?? 0;
          const result = await adapter.executeTurn(turn, ctx);

          if (turn.action === "abortMidStream" && adapter.ledger && result.abortedAtMs !== undefined) {
            await assertZeroGhostEffects(adapter.ledger, {
              afterMs: result.abortedAtMs,
              settleMs: scenario.settleWindowMs ?? 80,
            });
          }

          if (turn.expectTools) {
            const actualTools = result.observedTools ?? [];
            for (const expectedTool of turn.expectTools) {
              if (!actualTools.includes(expectedTool)) {
                ctx.fail(`Expected tool "${expectedTool}" to run in ${phaseName}.`, {
                  expected: turn.expectTools,
                  actual: actualTools,
                });
              }
            }
          }

          if (turn.expectReplyMatch !== undefined) {
            const reply = result.replyText ?? "";
            const matched = typeof turn.expectReplyMatch === "string"
              ? reply.includes(turn.expectReplyMatch)
              : turn.expectReplyMatch.test(reply);
            if (!matched) {
              ctx.fail(`Reply in ${phaseName} did not match expectation.`, {
                expected: String(turn.expectReplyMatch),
                actual: reply,
              });
            }
          }

          if (turn.expectExternalEffectDelta !== undefined && adapter.ledger) {
            if (scenario.settleWindowMs && turn.action !== "abortMidStream") {
              await new Promise<void>((r) => setTimeout(r, scenario.settleWindowMs));
            }
            const delta = adapter.ledger.deliveries().length - beforeCount;
            if (delta !== turn.expectExternalEffectDelta) {
              ctx.fail(`External side-effect delta mismatch in ${phaseName}.`, {
                expected: turn.expectExternalEffectDelta,
                actual: delta,
              });
            }
          }
        });
      }
    },
  });
}
