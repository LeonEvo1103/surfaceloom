# Execution-Consistency Audit Patterns

Use this reference during `surfaceloom-audit` to locate cross-layer bugs that ordinary unit tests miss because mocks resolve immediately or test only single-module happy paths.

## 1. Post-stop / post-cancel execution & delivery leaks

- **Where to look:** `for` / `while` loops over multi-tool batches or sub-workflows; detached completion watchers (`watchRun`, `deliverResult`); streaming response handlers; cleanup/abort handlers.
- **Classic bug:** Calling Stop or Cancel marks the run `canceled` in UI or storage, but the loop does not check `signal.aborted` before the next iteration, or a detached completion watcher has no `AbortSignal` and still posts the final message to Slack/webhook/HTTP when the turn ends.
- **Why existing tests miss it:** Unit tests assert the status update or mock the inner step to resolve synchronously before cancel is triggered.
- **Fix shape:** Check `signal.aborted` before each iteration and register an `AbortController` that aborts result delivery the moment cancellation is accepted.

## 2. Approval & human-gate races

- **Where to look:** `approveToolCalling`, `approveAllToolCalls`, HITL webhook handlers (Slack/Telegram/email), `/resolve` endpoints, and pending-approval maps.
- **Classic bug:**
  - No in-flight dedup guard keyed by `toolCallId` / `messageId`, so a double-click or single + batch race executes the tool twice;
  - External chat message mutation ("Request approved") runs *before* the atomic DB/state claim (`WHERE status = 'waiting'`), so concurrent or post-cancel clicks mutate external state even when claiming fails;
  - Waiting-webhook routes check `finished` or `error` instead of strictly requiring `status === 'waiting'`, letting batch-canceled or crashed runs resume.
- **Why existing tests miss it:** Tests invoke one approval at a time on a clean `waiting` row with no concurrent caller.
- **Fix shape:** Add an in-flight guard per approval ID, strictly require `status === 'waiting'` before dispatch, and defer external mutations until after the atomic claim succeeds (keeping auth checks before the claim).

## 3. Deadline & retry leaks

- **Where to look:** Precheck runners, SSH/HTTP request adapters, retry loops, pagination loops, and `continueOnFail` / `try-catch` wrappers.
- **Classic bug:**
  - An outer deadline marks the run `dispatch_failed` or `timed_out`, but never threads its `AbortSignal` into the underlying Axios/fetch/SSH channel-open retry loop, so another remote `exec` or HTTP request fires *after* failure;
  - `continueOnFail` catches a cancellation error (`ExecutionCancelledError` / `AbortError`) and converts it into a normal error item instead of rethrowing and halting the batch.
- **Why existing tests miss it:** Mock transports resolve immediately and never exercise retry backoff crossing the outer deadline, or tests never combine cancellation with `continueOnFail: true`.
- **Fix shape:** Thread `signal` into the transport/retry layer, close already-open channels/streams on abort, and always rethrow cancellation errors before applying `continueOnFail`.

## 4. Disconnect & persistence races

- **Where to look:** Turn/run teardown (`end()`, `finally` blocks), batch tool persistence on abort, queued follow-up / steer message settlement.
- **Classic bug:**
  - Stopping mid-batch discards already-completed tool outputs and marks them incomplete, causing a subsequent retry to re-execute side-effectful tools;
  - Teardown clears cancellation flags before settling confirmed unread queued messages, dropping `notAnswered: 'stop'` markers so the UI projects them as answered.
- **Why existing tests miss it:** Tests cover normal stop *or* normal disconnect separately, never Stop followed by disconnect before the original turn returns.
- **Fix shape:** Persist already-completed tool results before terminating on cancel; snapshot effective stop reason and read-state before teardown clears turn state.

## 5. One-shot / dedup state wedging

- **Where to look:** Scheduled/one-time (`--once`) automation dispatchers, `dueAt` deduplication queries, and `skipped_precheck` / `refused` status transitions.
- **Classic bug:** A non-terminal skip status neither consumes/retires the one-shot run nor allows creating a new retry row, so every future scheduler tick hits the same dedup row and exits immediately.
- **Why existing tests miss it:** Scheduler tests stub the persistence layer to return a fresh row every tick instead of testing real dedup behavior.
- **Fix shape:** Align persistence deduplication and retirement semantics explicitly (confirm with maintainers whether skip should retire the one-shot run or permit bounded retry).

## Skeptical GO / NO-GO gate

Mark a candidate **NO-GO** unless every box is true:
- [ ] Full call chain verified from entry point to side effect (`file:line` citations).
- [ ] No caller lock, middleware, DB constraint, or compensation handler already prevents the bug.
- [ ] Behavior is not explicitly documented as `by design` in code comments, specs, or tests.
- [ ] Failure is user-visible (leaked side effect, duplicate execution, lost state, or permanent wedge).
- [ ] Regression test fails on unmodified code for the exact invariant and passes after the minimal fix.
- [ ] Fix is small, self-contained, and cleanly reversible with a plain revert.
