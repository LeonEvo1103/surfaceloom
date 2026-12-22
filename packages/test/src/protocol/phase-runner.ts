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

function matchesExpectedFailure(
  expectFail: ExpectedFailureSpec,
  failedPhase: string | undefined,
  message: string,
): boolean {
  if (failedPhase !== expectFail.phase) return false;
  if (expectFail.assertion && !message.includes(expectFail.assertion)) return false;
  return true;
}

export async function runProtocolCase(def: ProtocolCaseDefinition): Promise<ProtocolCaseResult> {
  const startedAt = Date.now();
  const timeoutMs = def.timeoutMs ?? 30_000;
  const deadlineAt = startedAt + timeoutMs;
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`Protocol case ${def.id} exceeded ${timeoutMs}ms timeout.`));
  }, timeoutMs);
  timer.unref?.();

  const scope = new ResourceScope({ cleanupTimeoutMs: Math.min(timeoutMs, 10_000) });
  const phases: ProtocolPhaseTrace[] = [];
  let activeWireEvents: unknown[] | undefined;
  let failedPhase: string | undefined;
  let failureMessage: string | undefined;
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
    async phase<T>(name: string, fn: () => Promise<T> | T): Promise<T> {
      controller.signal.throwIfAborted();
      const phaseStart = Date.now();
      const wireEvents: unknown[] = [];
      activeWireEvents = wireEvents;
      try {
        const result = await fn();
        phases.push(Object.freeze({
          phase: name,
          status: "passed",
          durationMs: Date.now() - phaseStart,
          ...(wireEvents.length > 0 ? { wireEvents: Object.freeze([...wireEvents]) } : {}),
        }));
        return result;
      } catch (err) {
        if (err instanceof ProtocolSkipError) {
          phases.push(Object.freeze({
            phase: name,
            status: "skipped",
            durationMs: Date.now() - phaseStart,
            error: err.reason,
          }));
          throw err;
        }
        const msg = err instanceof Error ? err.message : String(err);
        failedPhase = name;
        failureMessage = msg;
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
        throw err;
      } finally {
        activeWireEvents = undefined;
      }
    },
  };

  try {
    await def.run(ctx);
  } catch (err) {
    if (err instanceof ProtocolSkipError) {
      skipReason = err.reason;
    } else if (!failureMessage) {
      failureMessage = err instanceof Error ? err.message : String(err);
      scope.recordFailure(failedPhase ?? "body", err);
    } else {
      scope.recordFailure(failedPhase ?? "body", err);
    }
  } finally {
    clearTimeout(timer);
    controller.abort();
  }

  const cleanup = await scope.close();
  const cleanupFailed = cleanup.outcomes.some(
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
    if (failureMessage && !cleanupFailed && matchesExpectedFailure(def.expectFail, failedPhase, failureMessage)) {
      return Object.freeze({
        id: def.id, domain: def.domain, scenario: def.scenario, title: def.title,
        status: "xfail", durationMs, phases: Object.freeze(phases), cleanup,
        xfailIssue: def.expectFail.issue, error: failureMessage,
      });
    }
    if (!failureMessage && !cleanupFailed) {
      return Object.freeze({
        id: def.id, domain: def.domain, scenario: def.scenario, title: def.title,
        status: "xpass", durationMs, phases: Object.freeze(phases), cleanup,
        xfailIssue: def.expectFail.issue,
        error: `Unexpected pass: expected failure in phase "${def.expectFail.phase}" (${def.expectFail.issue}) did not occur; remove expectFail.`,
      });
    }
  }

  const failed = Boolean(failureMessage) || cleanupFailed;
  return Object.freeze({
    id: def.id, domain: def.domain, scenario: def.scenario, title: def.title,
    status: failed ? "failed" : "passed",
    durationMs, phases: Object.freeze(phases), cleanup,
    ...(failed ? { error: failureMessage ?? "Resource cleanup failed." } : {}),
  });
}
