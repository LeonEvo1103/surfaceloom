import { AsyncLocalStorage } from "node:async_hooks";
import { infrastructureErrors } from "./errors.js";

const key = Symbol.for("surfaceloom.verdictLedger/v1");
const shared = globalThis as typeof globalThis & { [key]?: AsyncLocalStorage<VerdictLedger | undefined> };
const storage = shared[key] ??= new AsyncLocalStorage<VerdictLedger | undefined>();

/** A retry is the same subject (reader, or Agent provider) with the same declared expectation. */
export interface CheckIdentity {
  readonly subject: unknown;
  readonly expected: string;
}

interface CaughtFailure {
  readonly error: unknown;
  readonly identity: CheckIdentity | undefined;
  readonly sequence: number;
}

export function checkIdentity(subject: unknown, expected: unknown): CheckIdentity | undefined {
  if (expected === undefined) return undefined;
  try {
    const text = JSON.stringify(expected);
    return typeof text === "string" ? Object.freeze({ subject, expected: text }) : undefined;
  } catch { return undefined; }
}

/** A helper may join the current check only when the step already covers its criterion. */
export function coversCriterion(id: string): boolean {
  const ledger = storage.getStore();
  return !!ledger && !ledger.closed && ledger.criterionIds?.includes(id) === true;
}

/** One ledger per acceptance callback, shared by source and installed helpers. */
export class VerdictLedger {
  constructor(readonly criterionIds: readonly string[]) {}

  closed = false;
  pending = 0;
  sequence = 0;
  failedWait?: Error;
  unrecovered: readonly CaughtFailure[] = [];
  recovered = false;

  run<T>(body: () => T | Promise<T>): T | Promise<T> {
    return storage.run(this, body);
  }

  verify(value: unknown): { diagnostic?: string } {
    if (this.failedWait) throw this.failedWait;
    const last = this.unrecovered[this.unrecovered.length - 1];
    if (last !== undefined) throw last.error;
    if (this.pending) {
      const error = new Error(`${this.pending} managed check(s) still pending at scope exit. Await every check.`);
      infrastructureErrors.add(error);
      throw error;
    }
    if (value === false) throw new Error("Acceptance callback returned false.");
    return this.recovered
      ? { diagnostic: "⚠️ Warning: a managed assertion threw and was caught before a retry of the same managed check passed." }
      : {};
  }

  /** Failures without an identity, such as setup errors, can never be recovered. */
  fail(error: unknown, identity?: CheckIdentity): void {
    this.unrecovered = [...this.unrecovered, { error, identity, sequence: ++this.sequence }];
  }

  /** A pass recovers only same-check failures recorded before that pass started. */
  pass(identity: CheckIdentity | undefined, startedAfter: number): void {
    if (identity === undefined) return;
    const remaining = this.unrecovered.filter((failure) =>
      failure.sequence > startedAfter || !sameCheck(failure.identity, identity));
    if (remaining.length !== this.unrecovered.length) this.recovered = true;
    this.unrecovered = remaining;
  }
}

function sameCheck(left: CheckIdentity | undefined, right: CheckIdentity): boolean {
  return left !== undefined && left.subject === right.subject && left.expected === right.expected;
}

/** Diagnostic reads have no authority over the enclosing acceptance verdict. */
export function diagnosticOnly<T>(body: () => T): T {
  return storage.run(undefined, body);
}

/** Agent facades validate synchronously before delegating to an asynchronous assertion. */
export function assertionSetup<Args extends unknown[], T>(invoke: (...args: Args) => T): (...args: Args) => T {
  return (...args) => {
    try { return invoke(...args); }
    catch (error) {
      const ledger = storage.getStore();
      if (ledger && !ledger.closed) ledger.fail(error);
      throw error;
    }
  };
}

/** Only wait receipts can resolve unsuccessfully. Assertions reject with the same diagnostic. */
export function managedCheck<T extends { readonly status: string }>(mode: "assert" | "wait",
  invoke: () => Promise<T>, failureFor: (result: T) => Error,
  identify: (result: T) => CheckIdentity | undefined,
): Promise<T> {
  const ledger = storage.getStore();
  const active = ledger && !ledger.closed ? ledger : undefined;
  // Checks running concurrently with a failure can never count as its retry.
  const startedAfter = active?.sequence ?? 0;
  if (active) active.pending++;
  let identity: CheckIdentity | undefined;
  let promise: Promise<T>;
  try {
    const receipt = invoke().then((result) => { identity = identify(result); return result; });
    promise = mode === "wait" ? receipt : receipt.then((result) => {
      if (result.status !== "passed") throw failureFor(result);
      return result;
    });
  } catch (error) {
    if (active) {
      active.pending--;
      active.fail(error);
    }
    throw error;
  }
  // Register before handing the promise to the author, including for missing await.
  if (active) void promise.then((result) => {
    if (active.closed) return;
    active.pending--;
    if (result.status !== "passed") active.failedWait ??= failureFor(result);
    else active.pass(identity, startedAfter);
  }, (error: unknown) => {
    if (active.closed) return;
    active.pending--;
    active.fail(error, identity);
  });
  return promise;
}
