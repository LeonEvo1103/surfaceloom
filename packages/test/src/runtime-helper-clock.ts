import type { AssertionClock } from "./assertion-contracts.js";
import type { DeadlineTaskContext } from "./deadline-contracts.js";
import type { RuntimeHelperClock } from "./runtime-helpers-contracts.js";

export function cancellationAwareClock(deadline: DeadlineTaskContext, clock: RuntimeHelperClock,
  initialNow: number): AssertionClock {
  let first = true;
  return Object.freeze({
    now: () => {
      if (first) { first = false; return initialNow; }
      if (deadline.signal.aborted) throw deadline.signal.reason;
      return clock.now();
    },
    sleep: (durationMs: number) => abortableSleep(clock, deadline.signal, durationMs),
  });
}

function abortableSleep(clock: RuntimeHelperClock, signal: AbortSignal, durationMs: number): Promise<void> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<void>((resolve, reject) => {
    let finished = false;
    let scheduling = true;
    let firedSynchronously = false;
    let cancel: (() => void) | undefined;
    const done = (action: () => void) => {
      if (finished) return;
      finished = true;
      signal.removeEventListener("abort", aborted);
      try { cancel?.(); } catch { /* The sleep is already logically closed. */ }
      action();
    };
    const aborted = () => done(() => reject(signal.reason));
    signal.addEventListener("abort", aborted, { once: true });
    if (signal.aborted) { aborted(); return; }
    try {
      cancel = clock.schedule(() => {
        if (scheduling) { firedSynchronously = true; return; }
        done(resolve);
      }, durationMs);
      scheduling = false;
      if (typeof cancel !== "function") throw new Error("Runtime helper scheduler must return a cancellation function.");
      if (finished) { try { cancel(); } catch { /* The sleep already resolved from cancellation. */ } return; }
      if (firedSynchronously) throw new Error("Runtime helper scheduler must invoke callbacks asynchronously.");
      if (signal.aborted) aborted();
    } catch (error) {
      scheduling = false;
      done(() => reject(error));
    }
  });
}
