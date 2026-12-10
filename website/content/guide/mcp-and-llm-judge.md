---
title: Local Task Service, MCP Server, and Evidence-Bound LLM Judge
description: Run pinned AI agent tests over stdio or loopback HTTP MCP and attach opt-in, evidence-bound LLM Judge criteria without overriding deterministic failures.
---

# Local task service, MCP server, and evidence-bound LLM Judge

SurfaceLoom lets coding agents and automation pipelines trigger registered verification runs over the Model Context Protocol (MCP) while keeping workspace preparation, deterministic execution, and semantic judgment separated.

## Why service dispatch, execution, and judgment stay separate

Giving one autonomous agent unrestricted shell access, test-editing permissions, and pass/fail authority makes regressions easy to mask. SurfaceLoom separates three implemented packages today:

1. **Task Service & MCP (`@surfaceloom/service`):** Exposes a pre-registered catalog of tests over local `stdio` or a loopback-only HTTP endpoint, binding runs to prepared detached, read-only local Git snapshots (used as the execution working tree for registered CLI commands and recorded for revision correlation on in-process v3 Cases).
2. **Execution Kernel (`@surfaceloom/test`):** Runs the registered `CaseSpec` under explicit side-effect grants and publishes a deterministic Reporter v3 bundle.
3. **Semantic Judge (`@surfaceloom/llm-judge`):** Evaluates only the evidence items explicitly bound to a Case criterion under a fixed rubric and allowed label set.

Automated test planning and patch authoring (`Planner`) is tracked separately in the [framework SSOT](https://github.com/LeonEvo1103/surfaceloom/blob/main/docs/FRAMEWORK_SSOT.md) and is not part of `@surfaceloom/service` today.

## Local MCP transports and durable run lifecycle

`@surfaceloom/service` supports both a bounded `stdio` transport (`serveSurfaceLoomMcpStdio`) for desktop or CLI coding agents and a loopback-only Streamable HTTP listener (`127.0.0.1` or `::1` with local `Host` and `Origin` checks on `/mcp`). Unlike the HTTP endpoint, `stdio` opens no network port and has no HTTP `Host`/`Origin` gate—its caller authorization boundary is the local parent process holding the server's `stdin`/`stdout` pipes. Both expose the same seven MCP tools:

| MCP tool | Responsibility |
| --- | --- |
| `catalog` | List registered test definitions, supported platforms, parameter schemas, and declared side-effect levels |
| `prepare` | Clone a configured local Git revision into a detached, symlink-free, read-only workspace snapshot |
| `status` | Poll workspace preparation (`operationId`) or run state (`runId` / caller `requestId`) |
| `run` | Start a registered test against a prepared `snapshotId` (requires `acknowledgedEffect` for high-effect tests) |
| `get_result` | Read current status, terminal outcome, error details (`error.code`), cleanup and workspace-release receipts, and artifact metadata |
| `get_artifact` | Read bounded base64 report or evidence chunks (up to 256 KiB) by `artifactId` with SHA-256 verification |
| `cancel` | Request cooperative cancellation without falsely releasing unconfirmed workspaces |

Runs are persisted before dispatch, and repeating `run` with the same `requestId` and intent returns the original `runId` without re-running side effects. Unfinished runs discovered after a service restart become `interrupted` (`tainted: true`) without replay. Runs whose executor cleanup cannot be confirmed finish as `failed` with `error.code: "cleanup_unconfirmed"`, and runs whose workspace snapshot release cannot be confirmed finish as `failed` with `error.code: "workspace_release_unconfirmed"` while preserving recorded artifacts and quarantining the snapshot. See [`@surfaceloom/service`](https://github.com/LeonEvo1103/surfaceloom/blob/main/packages/service/README.md) for embedding APIs and [`examples/reference-agent`](https://github.com/LeonEvo1103/surfaceloom/blob/main/examples/reference-agent/README.md) for the runnable `stdio` and `--http` MCP server CLI.

## Evidence-bound LLM Judge (`@surfaceloom/llm-judge`)

When a UI or artifact check is genuinely semantic—such as classifying an ambiguous error banner—a Case can declare an opt-in Judge criterion without letting an LLM invent execution facts:

- **Current-run evidence binding:** Every `observedFact` (`scope: "ui" | "artifact"`) must cite at least one `evidenceId` attached to the current `serviceRunId`. A `hypothesis` (`scope: "ui" | "artifact" | "backend"`) may leave `evidenceRefs` empty (any cited IDs must still belong to the current request) and must declare explicit `verificationNeeded`; backend causes can only be recorded as hypotheses, never as observed facts.
- **Three structured outcomes:** `classified` (an allowed label, `0..1` confidence, and cited support), `insufficient`, or `providerFailure`.
- **Conservative verdict mapping:** At the Case step level, only an allowed passing label passes the Judge step—non-passing labels, `insufficient` evidence, and `providerFailure` all record a `failed` Judge step and fail the Case. When executed through `@surfaceloom/service`, the service maps those origins conservatively at the run level: a non-passing label becomes `completed` with `outcome: "failed"`, `insufficient` becomes `completed` with `outcome: "unknown"`, and `providerFailure` remains an execution failure (`status: "failed"`). No Judge outcome can override a deterministic failure or unconfirmed cleanup.
- **Bounded multi-profile router:** Supports OpenAI Responses-compatible, Anthropic, and code-registered custom providers. Failover occurs only on `retryable` `rateLimited` or `server` provider failures; auth errors, invalid responses, deadlines, and cancellations fail closed immediately. API keys are referenced by environment variable name only.

## Current verification status

The reference-agent browser MCP slice (registering 11 self-cleaning browser Cases and running 3 approval Cases end-to-end against owned Chrome/Chromium in CI—`deny` and `deny-but-execute` over loopback HTTP, and `approve` over `stdio`—with verified Reporter v3 bundles and failure screenshots) is `live-fixture-tested`. Broader `@surfaceloom/service` boundaries (registered command execution, out-of-tree `.tgz` consumer conformance, and process crash recovery) and `@surfaceloom/llm-judge` are `contract-tested`, and all nine packages remain private to repository checkouts. Real LLM API calls remain explicit opt-in smoke tests outside default CI. See [Supported platforms and verification limits](./capabilities) for details.
