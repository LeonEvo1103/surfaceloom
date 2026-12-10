---
title: Local Task Service, MCP Server, and Evidence-Bound LLM Judge
description: Run pinned AI agent tests over a loopback MCP server and attach opt-in, evidence-bound LLM Judge criteria without overriding deterministic failures.
---

# Local task service, MCP server, and evidence-bound LLM Judge

SurfaceLoom lets coding agents and automation pipelines trigger repeatable verification runs over the Model Context Protocol (MCP) while keeping workspace preparation, deterministic execution, and semantic judgment strictly separated.

## Why Planner, Runner, and Judge stay separate

Giving one autonomous agent unrestricted shell access, test-authoring permissions, and pass/fail authority makes regressions invisible—an agent can weaken an assertion or misread a partial log to declare victory. SurfaceLoom enforces three distinct boundaries:

1. **Task Service & MCP (`@surfaceloom/service`):** Exposes a pre-registered catalog of tests against immutable, detached Git snapshots over a loopback-only endpoint.
2. **Execution Kernel (`@surfaceloom/test`):** Runs the selected `CaseSpec` under explicit side-effect grants and publishes a deterministic Reporter v3 bundle.
3. **Semantic Judge (`@surfaceloom/llm-judge`):** Evaluates only the evidence items explicitly bound to a Case criterion under a fixed rubric and allowed label set.

## Loopback MCP server and durable run lifecycle

`@surfaceloom/service` binds exclusively to loopback (`127.0.0.1` or `::1`) with `Host` and `Origin` validation on `/mcp`. It provides seven structured MCP tools:

| MCP tool | Responsibility |
| --- | --- |
| `catalog` | List registered test definitions, supported platforms, parameter schemas, and declared side-effect levels |
| `prepare` | Clone a clean local Git revision into a detached, symlink-free, read-only workspace snapshot |
| `status` | Poll workspace preparation (`operationId`) or run state (`runId` / idempotent `requestId`) |
| `run` | Start a registered test against a prepared `snapshotId` (requires `acknowledgedEffect` for high-effect tests) |
| `get_result` | Retrieve terminal outcome, structured failure origin, cleanup receipt, and attached artifact metadata |
| `get_artifact` | Stream content-addressed report or evidence slices in bounded 256 KiB chunks with SHA-256 verification |
| `cancel` | Request bounded cooperative cancellation without falsely releasing unconfirmed workspaces |

Runs are persisted before dispatch. Re-submitting the same `requestId` with identical intent reuses the existing run rather than executing side effects twice. If the service restarts mid-run or cleanup cannot be confirmed, the run is marked `interrupted` + `tainted: true` and its workspace snapshot remains quarantined.

## Evidence-bound LLM Judge (`@surfaceloom/llm-judge`)

Some UI or artifact checks are genuinely semantic—for example, classifying whether an ambiguous login error banner indicates an account lockout or a routing fault. SurfaceLoom supports these checks without letting an LLM invent execution facts:

- **Strict evidence binding:** Every `observedFact` (`scope: "ui" | "artifact"`) and `hypothesis` (`scope: "ui" | "artifact" | "backend"`) returned by a Judge provider must reference `evidenceId` items attached to the **current** `serviceRunId`. Backend root causes can only be recorded as hypotheses with explicit `verificationNeeded`, never as directly observed UI facts.
- **Three structured outcomes:** `classified` (with a label from `allowedLabels`, `0..1` confidence, and directly observed support), `insufficient` (when attached evidence cannot support a label), or `providerFailure`.
- **Conservative verdict composition:** Neither `insufficient` nor `providerFailure`—nor a `classified` label—can override a failed deterministic assertion, missing required evidence, or unconfirmed cleanup.
- **Multi-profile router:** Supports OpenAI Responses-compatible, Anthropic, and custom registered providers (such as a local CLI wrapper). Automatic failover happens **only** on retryable `429` or `5xx` errors; `401`/`403`, invalid responses, deadlines, and cancellations fail closed immediately. API keys are referenced by environment variable name only, never stored in config objects.

## Current verification status

Both `@surfaceloom/service` (including out-of-repo `.tgz` consumer and crash-recovery tests) and `@surfaceloom/llm-judge` (contracts, hostile-input validation, and multi-profile routing) are `contract-tested`. Real LLM API calls remain explicit opt-in smoke tests and are never required for default repository verification. See [Capabilities and limits](./capabilities) for the full matrix.
