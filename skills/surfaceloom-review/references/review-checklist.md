# Lazy-test and fake-green review checklist

Even the test session feels pressure to deliver green Cases. Use both this checklist and SurfaceLoom's runtime Verdict Ledger where available. The ledger can flag managed assertion failures, but it cannot decide whether a check matches the requirement or a probe observes the real destination. On builds without the ledger, inspect every failure path manually.

1. **Swallowed managed assertion.** Follow each `try/catch` around `expectAgent` or `assertObservation`. Rethrow the original failure after collecting diagnostics; logging and continuing can hide a mismatch. If a step diagnostic reports a recovered same-check retry warning (yellow pass), verify that the retry is legitimate rather than treating it as a clean green.
2. **Ignored observation result.** An awaited `waitForObservation` can resolve with `failed` or `timedOut`. Require `status === "passed"` and propagate every other outcome, or use `assertObservation`.
3. **Boolean failure.** A criterion callback that uses `return false` still resolves. Require an assertion that throws or rejects on mismatch.
4. **Placeholder criterion.** Reject an empty callback or a lone `console.log`. Identify the observed value and the expected value it must satisfy.
5. **Step bypass.** A `step({ criterionIds })` label alone proves nothing. Trace each ID to an actual check in `context.criterion`.
6. **Fire-and-forget check.** Follow promises through helpers and loops. Await each check or return its promise to an awaited caller. Propagate parallel rejections.
7. **Fabricated seal evidence.** Resolve every `seal` proof's `evidenceIds` to submitted producer-drain evidence for the same run, resource, and receiver. Reject invented or reused IDs.
8. **UI-only verdict.** Cross-check visible state with the closed tool-call ledger and an independent external-effect ledger. For denial require zero starts and zero receipts. Confirm an allowed write reaches the same probe.
9. **Sleep as completion.** Reject arbitrary `sleep()` or repeated empty reads as proof of closure. Require worker and retry drain, a flushed receiver, and a matching barrier ID with `complete: true` before accepting a final count.

## Requirement downgrade checklist

Record `full`, `partial` or `missing` separately from the runner verdict. Compare the original requirement with the actual sent input, actions, assertions, evidence and negative controls. A weaker substitute earns at most partial coverage.

| Requirement | Required evidence | Downgrade |
| --- | --- | --- |
| Autonomous tool selection | Full prompt, real tool execution on target, matching UI callId and undisclosed random facts in reply | “Use the read tool” names the tool and earns only partial coverage for the task |
| Reload persistence | Real reload with unchanged workspace, session and message identity | Page or old text still visible |
| Stop then continue | Stop acknowledged and another completed turn in the same session | Visible input alone |
| Allow once | Independent zero writes before approval, one after producer drain and final seal | Final count alone |
| Side-effect Case | Declared effects, call ledger, independent probe and barrier | Downgrade to `expectReply` alone |
