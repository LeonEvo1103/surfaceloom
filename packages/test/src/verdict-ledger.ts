import { AsyncLocalStorage } from "node:async_hooks";
import { infrastructureErrors } from "./errors.js";

const key = Symbol.for("surfaceloom.verdictLedger/v1");
const shared = globalThis as typeof globalThis & { [key]?: AsyncLocalStorage<VerdictLedger | undefined> };
const storage = shared[key] ??= new AsyncLocalStorage<VerdictLedger | undefined>();

/** One ledger per acceptance callback, shared by source and installed helpers. */
export class VerdictLedger {
  closed = false;
  pending = 0;
  failedWait?: Error;
  thrown?: { error: unknown };
  recovered = false;

  run<T>(body: () => T | Promise<T>): T | Promise<T> {
    return storage.run(this, body);
  }

  verify(value: unknown): { diagnostic?: string } {
    if (this.failedWait) throw this.failedWait;
    if (this.thrown) throw this.thrown.error;
    if (this.pending) {
      const error = new Error(`${this.pending} managed check(s) still pending at scope exit. Await every check.`);
      infrastructureErrors.add(error);
      throw error;
    }
    if (value === false) throw new Error("Acceptance callback returned false.");
    return this.recovered
      ? { diagnostic: "⚠️ Warning: a managed assertion threw and was caught before a later managed check passed." }
      : {};
  }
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
      if (ledger && !ledger.closed) ledger.thrown = { error };
      throw error;
    }
  };
}

/** Only wait receipts can resolve unsuccessfully. Assertions reject with the same diagnostic. */
export function managedCheck<T extends { readonly status: string }>(mode: "assert" | "wait",
  invoke: () => Promise<T>, failureFor: (result: T) => Error,
): Promise<T> {
  const ledger = storage.getStore();
  const active = ledger && !ledger.closed ? ledger : undefined;
  if (active) active.pending++;
  let promise: Promise<T>;
  try {
    const receipt = invoke();
    promise = mode === "wait" ? receipt : receipt.then((result) => {
      if (result.status !== "passed") throw failureFor(result);
      return result;
    });
  } catch (error) {
    if (active) {
      active.pending--;
      active.thrown = { error };
    }
    throw error;
  }
  // Register before handing the promise to the author, including for missing await.
  if (active) void promise.then((result) => {
    if (active.closed) return;
    active.pending--;
    if (result.status !== "passed") {
      active.failedWait ??= failureFor(result);
    } else if (active.thrown) {
      active.recovered = true;
      delete active.thrown;
    }
  }, (error: unknown) => {
    if (active.closed) return;
    active.pending--;
    active.thrown = { error };
  });
  return promise;
}
