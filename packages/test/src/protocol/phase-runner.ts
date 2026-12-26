import { ResourceScope } from "../resources.js";
import type { ResourceRegistration } from "../resources-contracts.js";
import type {
  ExpectedFailureSpec,
  ProtocolAssertionFailureOptions,
  ProtocolCaseContext,
  ProtocolCaseDefinition,
  ProtocolCaseResult,
  ProtocolCatalogFilter,
  ProtocolPhaseTrace,
} from "./contracts.js";

export class ProtocolAssertionError extends Error {
  readonly expected?: unknown;
  readonly actual?: unknown;
  readonly wireEvents?: readonly unknown[] | undefined;
  constructor(message: string, details: ProtocolAssertionFailureOptions = {}) {
    super(message);
    this.name = "ProtocolAssertionError";
    this.expected = details.expected;
    this.actual = details.actual;
    if (details.wireEvents !== undefined) this.wireEvents = details.wireEvents;
  }
}

export class ProtocolSkipError extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(reason);
    this.name = "ProtocolSkipError";
    this.reason = reason;
  }
}

export function defineProtocolCase(def: ProtocolCaseDefinition): ProtocolCaseDefinition {
  if (!def.id.trim() || !def.domain.trim() || !def.scenario.trim()) {
    throw new Error("Protocol case requires non-empty id, domain, and scenario.");
  }
  return Object.freeze({ ...def });
}

export class ProtocolCatalog {
  readonly #cases = new Map<string, ProtocolCaseDefinition>();

  register(def: ProtocolCaseDefinition): this {
    if (this.#cases.has(def.id)) {
      throw new Error(`Duplicate protocol case id: ${def.id}`);
    }
    this.#cases.set(def.id, defineProtocolCase(def));
    return this;
  }

  list(filter: ProtocolCatalogFilter = {}): readonly ProtocolCaseDefinition[] {
    return [...this.#cases.values()].filter((item) => {
      if (filter.caseId && item.id !== filter.caseId) return false;
      if (filter.domain && item.domain !== filter.domain) return false;
      if (filter.scenario && item.scenario !== filter.scenario) return false;
      if (filter.tag && !(item.tags ?? []).includes(filter.tag)) return false;
      return true;
    });
  }

  async runAll(filter: ProtocolCatalogFilter = {}): Promise<readonly ProtocolCaseResult[]> {
    const results: ProtocolCaseResult[] = [];
    for (const def of this.list(filter)) {
      results.push(await runProtocolCase(def));
    }
    return Object.freeze(results);
  }
}

function isAssertionFailure(err: unknown): boolean {
  if (err instanceof ProtocolAssertionError) return true;
  if (err instanceof Error) {
    if (err.name === "AssertionError") return true;
    if ((err as { code?: unknown }).code === "ERR_ASSERTION") return true;
  }
  return false;
}

function matchesExpectedFailure(
  expectFail: ExpectedFailureSpec,
  failedPhase: string | undefined,
  message: string,
  isAssertion: boolean,
  timedOut: boolean,
): boolean {
  if (timedOut || !isAssertion) return false;
  if (failedPhase !== expectFail.phase) return false;
  if (expectFail.assertion && !message.includes(expectFail.assertion)) return false;
  return true;
}

export async function runProtocolCase(def: ProtocolCaseDefinition): Promise<ProtocolCaseResult> {
  const startedAt = Date.now();
  const timeoutMs = def.timeoutMs ?? 30_000;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error(`Protocol case ${def.id} requires a positive finite timeoutMs.`);
  }
  const deadlineAt = startedAt + timeoutMs;
  const controller = new AbortController();
  let timedOut = false;
  let timeoutError: Error | undefined;
  let rejectOnTimeout: ((err: Error) => void) | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    rejectOnTimeout = reject;
  });
  // Avoid unhandled rejection if timeout fires during synchronous settle/cleanup.
  timeoutPromise.catch(() => {});
  const timer = setTimeout(() => {
    timedOut = true;
    timeoutError = new Error(`Protocol case ${def.id} exceeded ${timeoutMs}ms timeout.`);
    controller.abort(timeoutError);
    rejectOnTimeout?.(timeoutError);
  }, timeoutMs);
  timer.unref?.();

  const scope = new ResourceScope({ cleanupTimeoutMs: Math.min(timeoutMs, 10_000) });
  const phases: ProtocolPhaseTrace[] = [];
  let finished = false;
  let activePhaseName: string | undefined;
  let activePhaseStart = 0;
  let activeWireEvents: unknown[] | undefined;
  let inFlightPhases = 0;
  let protocolViolationError: Error | undefined;
  const activePhasePromises = new Set<Promise<unknown>>();
  let failedPhase: string | undefined;
  let failureMessage: string | undefined;
  let hasFailure = false;
  let failedError: unknown;
  let failedWithAssertion = false;
  let skipReason: string | undefined;

  const ctx: ProtocolCaseContext = {
    caseId: def.id,
    signal: controller.signal,
    remainingMs: () => Math.max(0, deadlineAt - Date.now()),
    skip(reason: string): never {
      throw new ProtocolSkipError(reason);
    },
    fail(message: string, details?: ProtocolAssertionFailureOptions): never {
      throw new ProtocolAssertionError(message, details);
    },
    registerResource(resource: ResourceRegistration): void {
      scope.register(resource);
    },
    recordWireEvent(event: unknown): void {
      activeWireEvents?.push(event);
    },
    phase<T>(name: string, fn: () => Promise<T> | T): Promise<T> {
      if (controller.signal.aborted) {
        return Promise.reject(controller.signal.reason ?? new Error("Protocol case aborted."));
      }
      if (finished) {
        const violation = new Error(`Cannot start phase "${name}" after protocol case "${def.id}" has finished.`);
        protocolViolationError ??= violation;
        return Promise.reject(violation);
      }
      if (activePhaseName !== undefined) {
        const violation = new Error(
          `Concurrent or nested phase "${name}" is not allowed while phase "${activePhaseName}" is active.`,
        );
        protocolViolationError ??= violation;
        return Promise.reject(violation);
      }
      const phaseStart = Date.now();
      const wireEvents: unknown[] = [];
      activePhaseName = name;
      activePhaseStart = phaseStart;
      activeWireEvents = wireEvents;
      inFlightPhases += 1;
      const runPhase = (async (): Promise<T> => {
        try {
          const result = await fn();
          if (timedOut) {
            throw timeoutError ?? new Error(`Protocol case ${def.id} exceeded ${timeoutMs}ms timeout.`);
          }
          controller.signal.throwIfAborted();
          if (!finished) {
            phases.push(Object.freeze({
              phase: name,
              status: "passed",
              durationMs: Date.now() - phaseStart,
              ...(wireEvents.length > 0 ? { wireEvents: Object.freeze([...wireEvents]) } : {}),
            }));
          }
          return result;
        } catch (err) {
          if (err instanceof ProtocolSkipError) {
            if (!finished) {
              phases.push(Object.freeze({
                phase: name,
                status: "skipped",
                durationMs: Date.now() - phaseStart,
                error: err.reason,
              }));
            }
            throw err;
          }
          const rawMsg = err instanceof Error ? err.message : String(err);
          const msg = rawMsg.length > 0 ? rawMsg : "Unknown protocol failure";
          if (!finished) {
            failedPhase = name;
            failureMessage = msg;
            hasFailure = true;
            failedError = err;
            failedWithAssertion = isAssertionFailure(err);
            const assertion = err instanceof ProtocolAssertionError ? err : undefined;
            const mergedWire = assertion?.wireEvents ?? (wireEvents.length > 0 ? wireEvents : undefined);
            phases.push(Object.freeze({
              phase: name,
              status: "failed",
              durationMs: Date.now() - phaseStart,
              error: msg,
              ...(assertion?.expected !== undefined ? { expected: assertion.expected } : {}),
              ...(assertion?.actual !== undefined ? { actual: assertion.actual } : {}),
              ...(mergedWire ? { wireEvents: Object.freeze([...mergedWire]) } : {}),
            }));
          }
          throw err;
        } finally {
          inFlightPhases -= 1;
          if (!finished && activePhaseName === name) {
            activePhaseName = undefined;
            activeWireEvents = undefined;
          }
        }
      })();
      activePhasePromises.add(runPhase);
      // Prevent unhandled rejection if caller drops an async phase promise without awaiting it.
      runPhase.catch(() => {}).finally(() => {
        activePhasePromises.delete(runPhase);
      });
      return runPhase;
    },
  };

  try {
    const runPromise = Promise.resolve().then(() => def.run(ctx));
    // Prevent unhandled rejection if def.run rejects after the timeout race wins.
    runPromise.catch(() => {});
    await Promise.race([runPromise, timeoutPromise]);
    if (timedOut) {
      throw timeoutError ?? new Error(`Protocol case ${def.id} exceeded ${timeoutMs}ms timeout.`);
    }
    if (protocolViolationError) {
      throw protocolViolationError;
    }
    if (inFlightPhases > 0) {
      throw new Error(`Protocol case ${def.id} returned while ${inFlightPhases} phase(s) were still in flight (missing await).`);
    }
  } catch (err) {
    if (err instanceof ProtocolSkipError && !timedOut) {
      skipReason = err.reason;
    } else if (timedOut) {
      const rawErrMsg = (timeoutError ?? err) instanceof Error
        ? (timeoutError ?? (err as Error)).message
        : String(timeoutError ?? err);
      const errMsg = rawErrMsg.length > 0 ? rawErrMsg : "Protocol case timed out.";
      failureMessage = errMsg;
      hasFailure = true;
      failedWithAssertion = false;
      if (activePhaseName !== undefined) {
        failedPhase = activePhaseName;
        phases.push(Object.freeze({
          phase: activePhaseName,
          status: "failed",
          durationMs: Date.now() - activePhaseStart,
          error: errMsg,
          ...(activeWireEvents && activeWireEvents.length > 0 ? { wireEvents: Object.freeze([...activeWireEvents]) } : {}),
        }));
      }
      scope.recordFailure(failedPhase ?? "timeout", timeoutError ?? err);
    } else if (!hasFailure || err !== failedError) {
      if (err !== failedError) {
        failedPhase = undefined;
      }
      const rawErrMsg = err instanceof Error ? err.message : String(err);
      failureMessage = rawErrMsg.length > 0 ? rawErrMsg : "Unknown protocol failure";
      hasFailure = true;
      failedError = err;
      failedWithAssertion = isAssertionFailure(err);
      scope.recordFailure(failedPhase ?? "body", err);
    } else {
      scope.recordFailure(failedPhase ?? "body", err);
    }
  } finally {
    finished = true;
    clearTimeout(timer);
    controller.abort();
  }
  if (activePhasePromises.size > 0) {
    await Promise.race([
      Promise.allSettled([...activePhasePromises]),
      new Promise<void>((resolve) => {
        const settleTimer = setTimeout(resolve, 100);
        settleTimer.unref?.();
      }),
    ]);
  }

  const cleanup = await scope.close();
  const cleanupFailed = cleanup.tainted || cleanup.outcomes.some(
    (o) => o.status === "failed" || o.status === "unconfirmed",
  );
  const durationMs = Date.now() - startedAt;

  if (skipReason !== undefined) {
    return Object.freeze({
      id: def.id, domain: def.domain, scenario: def.scenario, title: def.title,
      status: cleanupFailed ? "failed" : "skipped",
      durationMs, phases: Object.freeze(phases), cleanup, skipReason,
      ...(cleanupFailed ? { error: "Resource cleanup failed after skip." } : {}),
    });
  }

  if (def.expectFail) {
    if (
      hasFailure
      && !cleanupFailed
      && matchesExpectedFailure(def.expectFail, failedPhase, failureMessage ?? "Unknown protocol failure", failedWithAssertion, timedOut)
    ) {
      return Object.freeze({
        id: def.id, domain: def.domain, scenario: def.scenario, title: def.title,
        status: "xfail", durationMs, phases: Object.freeze(phases), cleanup,
        xfailIssue: def.expectFail.issue, error: failureMessage ?? "Unknown protocol failure",
      });
    }
    if (!hasFailure && !cleanupFailed) {
      return Object.freeze({
        id: def.id, domain: def.domain, scenario: def.scenario, title: def.title,
        status: "xpass", durationMs, phases: Object.freeze(phases), cleanup,
        xfailIssue: def.expectFail.issue,
        error: `Unexpected pass: expected failure in phase "${def.expectFail.phase}" (${def.expectFail.issue}) did not occur; remove expectFail.`,
      });
    }
  }

  const failed = hasFailure || cleanupFailed;
  return Object.freeze({
    id: def.id, domain: def.domain, scenario: def.scenario, title: def.title,
    status: failed ? "failed" : "passed",
    durationMs, phases: Object.freeze(phases), cleanup,
    ...(failed ? { error: failureMessage ?? "Resource cleanup failed." } : {}),
  });
}
