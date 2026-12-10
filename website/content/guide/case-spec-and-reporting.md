---
title: Case Specifications, Verdicts, and Reporter v3 Bundles
description: Define repeatable AI agent CaseSpecs, distinguish notExecuted from unknown outcomes, and check Reporter v3 bundles with complete.json and digests.
---

# Case specifications, verdicts, and Reporter v3 bundles

Every SurfaceLoom test centers on an explicit `CaseSpec` and produces a conservative Case verdict backed by an integrity-checked report directory (`complete.json` and SHA-256 file digests). Screenshots and probe files are retained evidence attachments, while `index.html` and `ai-review.md` are deterministic views derived from `report.json`.

## Anatomy of a `CaseSpec`

Defined through `@surfaceloom/core` (see the full [Case specification guide](https://github.com/LeonEvo1103/surfaceloom/blob/main/docs/CASE_SPEC.md)), a `CaseSpec` separates *what the test means* from *what happened during a single run*:

- **Stable identity and platforms:** A permanent `id`, `suite`, and non-empty `platforms` contract (`web`, `macos`, `windows`). Running a Case on an undeclared platform fails before execution begins.
- **Original intent and preconditions:** Human-readable semantic purpose and explicit preconditions (preconditions are documented contracts, not hidden setup scripts).
- **Acceptance criteria coverage:** Steps may optionally cite `criterionIds` (referencing an unknown criterion ID is rejected), and a Case cannot pass unless every declared acceptance criterion is covered by at least one `passed` step.
- **Side-effect ceiling:** Declared as `readOnly`, `reversible`, `writesLocal`, `externalEffect`, or `securitySensitive`. At runtime, callers may pass an optional `ExecutionEffectPolicy` (omitting it defaults the ceiling to `writesLocal` with no resource grants); a Case declaration never grants itself permission to mutate resources.

## Conservative three-state operation outcomes

When a timeout, cancellation, or disconnect interrupts an operation, ordinary test runners throw a generic timeout error. SurfaceLoom distinguishes Case verdicts (`passed`, `failed`, `timedOut`, `skipped`, `unsupported`) from per-operation side-effect outcomes:

| Operation outcome | What the evidence proves | Retry disposition |
| --- | --- | --- |
| `notExecuted` | Trusted evidence proves the irreversible submission boundary was never crossed | Caller may safely retry |
| `executed` | Trusted backend or protocol evidence proved that the operation committed | Never retry automatically |
| `unknown` | Submission may have started or observation remained incomplete, so neither zero nor one execution is proven | Fail closed; never retry automatically |

Cleanup follows the same fail-closed rule. If an owned browser, child worker, or native process cannot confirm termination within the cleanup budget, the cleanup receipt is marked `unconfirmed` (`tainted: true`) and the run fails closed instead of publishing a clean pass.

## Explicit `EvidenceContext` graph

In SurfaceLoom runs, an artifact or trace event is never linked to a tool call merely because timestamps look close. `@surfaceloom/core` validates an explicit `surfaceloom.evidence-context/v1` provenance graph (`contains`, `produced`, `observedBy`, `attachedTo`, and `declaredCause`) with mandatory producer provenance (`runner`, `adapter`, `probe`, or `trace-importer`), rejecting containment and causal cycles while allowing explicit `attachedTo` bindings. See [`evidence-context.ts`](https://github.com/LeonEvo1103/surfaceloom/blob/main/packages/core/src/evidence-context.ts) for exact endpoint rules.

## Reporter v3 bundle layout and `complete.json`

`@surfaceloom/reporter` writes a self-contained directory and refuses contradictory inputs (such as a `passed` Case with uncovered criteria, a failed step, or missing `requiredArtifacts`):

```text
report/
  report.json      # Authoritative machine-readable facts and SHA-256 artifact manifest
  index.html       # Deterministic human-readable view derived from report.json
  ai-review.md     # Failure-first Markdown summary derived from report.json
  complete.json    # Atomic final completion marker with SHA-256 digests of the three views
  evidence/        # Retained attachments copied under relative paths
```

- **Check `complete.json` first:** Consumers and AI reviewers must verify `complete.json` and the SHA-256 digests in `complete.json` and `report.json` before trusting a report directory. An interrupted write leaves no `complete.json`.
- **Best-effort redaction and untrusted attachments:** Source absolute paths are stripped on ingest, and common credential patterns (`Bearer`, `Basic`, tokens) plus user home paths are scrubbed from human-writable metadata and traces. Callers still must not pass raw secrets; attachments are marked `contentTrust: "untrusted"` and binary files are not rewritten.
- **Retention boundaries:** On v3 browser surfaces, the runner captures a bounded final viewport PNG on failure by default (`on-failure`, up to 2 seconds); native surfaces do not yet provide automatic v3 failure screenshots.

Read the full [Reporting and AI review manual](https://github.com/LeonEvo1103/surfaceloom/blob/main/docs/REPORTING.md), inspect a live bundle in the [Quick start](./quick-start), or explore [Runtime helpers](./runtime-helpers).
