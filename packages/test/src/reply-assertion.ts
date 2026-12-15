import { createHmac, randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import { assertObservation, projectedReader } from "./assertion.js";
import { startDeadlineTask } from "./deadline.js";
import type { Observation, ObservationReadContext } from "./observation.js";
import { snapshotObservation } from "./observation-values.js";
import type { CaseContextV3 } from "./runner-v3-contracts.js";
import type { BoundedObservationReader } from "./runtime-helpers-contracts.js";
import { assertionSetup, coversCriterion } from "./verdict-ledger.js";

/** The adapter verifies workspace, session and turn ownership before returning available. */
export type ReplySnapshot = Readonly<{
  runId: string;
  userMessageId: string;
  answerId: string;
  visibleText: string;
  persistedText: string;
}>;

type ReplyReader = BoundedObservationReader<ReplySnapshot>;
type ReplyOptions = { readonly timeoutMs?: number; readonly mode?: "contains" | "equals" };
type Match = { visible: boolean; persisted: boolean; runId: string; userMessageId: string; answerId: string };

// A per-process key keeps even short expected strings out of dictionary-searchable diagnostics.
const key = randomBytes(32);
function fingerprint(value: string): string {
  return createHmac("sha256", key).update(value, "utf16le").digest("hex");
}

/**
 * Checks both visible and persisted replies. Strings default to contains; RegExp
 * selects regex mode. For explicit retries, use the same reader inside one
 * ctx.criterion callback. This check cannot establish tool or effect counts.
 */
export function expectReply(ctx: CaseContextV3, criterionId: string, read: ReplyReader,
  expected: string | RegExp, options: ReplyOptions = {}): Promise<void> {
  const check = () => checkReply(ctx, criterionId, read, expected, options);
  return coversCriterion(criterionId) ? check() : ctx.criterion(criterionId, check);
}

const checkReply = assertionSetup((ctx: CaseContextV3, criterionId: string, read: ReplyReader,
  expected: string | RegExp, options: ReplyOptions) => {
  if (typeof read !== "function") throw new TypeError("A reply reader is required.");
  const mode = expected instanceof RegExp ? "regex" : options.mode ?? "contains";
  if (expected instanceof RegExp) {
    if (options.mode !== undefined) throw new TypeError("RegExp selects its own matching mode.");
  } else if (typeof expected !== "string" || !expected.trim() || (mode !== "equals" && mode !== "contains")) {
    throw new TypeError("Expected nonempty reply text with contains or equals matching.");
  }
  const pattern = expected instanceof RegExp ? new RegExp(expected.source, expected.flags) : expected;
  const matches = (text: string) => {
    if (typeof pattern === "string") return mode === "equals" ? text === pattern : text.includes(pattern);
    pattern.lastIndex = 0;
    return pattern.test(text);
  };
  const seen = new WeakSet<object>();
  const reader = projectedReader<Match>(read, (attempt) => readMatch(ctx, read, attempt, seen, matches));
  const result = assertObservation(reader, {
    criterionId,
    timeoutMs: Math.min(options.timeoutMs ?? 30_000, ctx.remainingMs()),
    clock: {
      now: () => performance.now(),
      sleep: (ms) => sleep(ms, undefined, { signal: ctx.signal }),
    },
    expectation: {
      kind: "value",
      expected: { criterionId, mode, reply: fingerprint(String(pattern)), visible: true, persisted: true },
      matches: (value) => value.visible && value.persisted,
    },
  }).then(() => undefined);
  // Preserve the ledger's pending-check verdict even when an author forgets await.
  void result.catch(() => undefined);
  return result;
});

async function readMatch(ctx: CaseContextV3, read: ReplyReader, attempt: ObservationReadContext,
  seen: WeakSet<object>, matches: (text: string) => boolean): Promise<Observation<Match>> {
  const failed = { state: "read-failed", error: "Reply read failed." } as const;
  const unknown = { state: "unknown", reason: "Current reply not established." } as const;
  try {
    const task = startDeadlineTask((deadline) => {
      const remainingMs = Math.min(attempt.remainingMs, deadline.remainingMs());
      deadline.throwIfCancelled();
      return read(Object.freeze({ ...attempt, signal: deadline.signal, remainingMs }));
    }, { signal: ctx.signal, timeoutMs: Math.min(attempt.remainingMs, ctx.remainingMs()) });
    const { status, settlement } = await task.outcome;
    if (status !== "settled" || settlement?.status !== "fulfilled" || ctx.signal.aborted) return failed;
    const raw = settlement.value;
    if (seen.has(raw)) return unknown;
    seen.add(raw);
    const observation = snapshotObservation<ReplySnapshot>(raw);
    if (observation.state === "read-failed") return failed;
    if (observation.state !== "available" || observation.completeness?.complete === false) return unknown;
    const { runId, userMessageId, answerId, visibleText, persistedText } = observation.value;
    if (![runId, userMessageId, answerId, visibleText, persistedText]
      .every((field) => typeof field === "string" && field.trim())) return unknown;
    return { state: "available", value: {
      runId: fingerprint(runId), userMessageId: fingerprint(userMessageId), answerId: fingerprint(answerId),
      visible: matches(visibleText), persisted: matches(persistedText),
    } };
  } catch {
    return failed;
  }
}
