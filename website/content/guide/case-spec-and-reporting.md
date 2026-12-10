---
title: Case Specifications, Verdicts, and Reporter v3 Bundles
description: Define repeatable AI agent CaseSpecs, distinguish notExecuted from unknown failures, and verify Reporter v3 bundles with complete.json and hashes.
---

# Case specifications, verdicts, and Reporter v3 bundles

Every SurfaceLoom test centers on an explicit `CaseSpec` and produces a conservative verdict backed by a cryptographically verifiable report directory. Screenshots, HTML views, and AI summaries are derived views—never substitutes for the underlying execution record.

## Anatomy of a `CaseSpec`

Defined through `@surfaceloom/core`, a `CaseSpec` separates *what the test means* from *what happened during a single run*:

- **Stable identity and platforms:** A permanent `id`, `suite`, and non-empty `platforms` declaration (`web`, `macos`, `windows`). Running a Case on an undeclared platform fails before execution begins.
- **Original intent and preconditions:** Human-readable semantic purpose and explicit preconditions (preconditions are documented contracts, not hidden setup scripts).
- **Acceptance criteria with stable IDs:** Every step or bounded assertion links back to declared `criterionIds`, ensuring a Case cannot pass while skipping required criteria.
- **Side-effect ceiling:** Declared as `readOnly`, `reversible`, `writesLocal`, `externalEffect`, or `securitySensitive`. At runtime, the caller must supply an independent `ExecutionEffectPolicy`; a Case declaration never grants itself permission to mutate external resources.

## Conservative three-state side-effect semantics

When a timeout, cancellation, or crash interrupts an agent workflow, ordinary test runners throw a generic timeout error. SurfaceLoom tracks submission boundaries explicitly so callers and automated agents know whether retrying is safe:

| Operation outcome | What the evidence proves | Retry disposition |
| --- | --- | --- |
| `notExecuted` | Cancellation or validation stopped the operation **before** the irreversible submission boundary | Safe to retry |
| `executed` | The backend or independent resource probe confirmed that the mutation took effect | Do not replay blindly |
| `unknown` | Submission started (or the ledger remained open/truncated), so neither zero nor one execution is proven | Fail closed; never auto-replay |

Cleanup follows the same fail-closed rule. If an owned browser, child worker, or native process cannot confirm termination within the cleanup budget, the cleanup receipt is marked `unconfirmed` (`tainted: true`) and the Case cannot publish a clean pass.

## Explicit `EvidenceContext` graph

In multi-surface runs, an artifact or trace event is never linked to a tool call merely because their timestamps look close. `@surfaceloom/core` validates an acyclic `surfaceloom.evidence-context/v1` graph with mandatory producer provenance (`runner`, `adapter`, `probe`, or `trace-importer`):

- `contains`: Structural hierarchy (`caseExecution → attempt → step / agentRun / artifact`, and `agentRun → toolCall`).
- `produced` / `observedBy`: Direct provenance from a `step`, `agentRun`, or `toolCall` to an `artifact`.
- `attachedTo`: Explicit attachment binding an `artifact` back to an `attempt`, `step`, `agentRun`, or `toolCall`.
- `declaredCause`: Explicit causal edges declared by a trusted producer between non-root execution entities.

## Reporter v3 bundle layout and `complete.json`

`@surfaceloom/reporter` writes a self-contained directory and refuses contradictory inputs (such as a `passed` Case with a `failed` step or missing `requiredArtifacts`):

```text
report/
  report.json      # Authoritative machine-readable facts and SHA-256 artifact manifest
  index.html       # Deterministic human-readable view derived from report.json
  ai-review.md     # Failure-first Markdown summary derived from report.json
  complete.json    # Atomic final completion marker with SHA-256 digests of all views
  evidence/        # Retained attachments copied under relative paths
```

- **Check `complete.json` first:** Consumers and CI pipelines must verify `complete.json` and its SHA-256 digests before trusting a report directory. An interrupted run leaves no `complete.json`.
- **Redaction and privacy:** Source absolute paths are stripped on ingest; credentials (`Bearer`, `Basic`, API tokens) and user home directories (`/Users/...`, `/home/...`, `C:\Users\...`) are redacted across traces and rendered views.
- **Retention policy:** By default, diagnostic viewport screenshots are captured and retained on failure or timeout (`on-failure`), while traces and structured ledgers are retained for auditability.

See the [Quick start](./quick-start) to inspect a real four-Case Reporter v3 bundle, or explore [Runtime helpers](./runtime-helpers) for bounded polling and diagnostic collection.
