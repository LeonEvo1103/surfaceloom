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

## Registering your own Case with `surfaceloom-mcp --module`

To expose your own `defineCaseV3` Cases to Claude Code, Cursor, Codex, or any MCP client over `stdio`, install `@surfaceloom/test` and `@surfaceloom/service`:

```bash
npm install -D @surfaceloom/test@0.2.0-alpha.3 @surfaceloom/service@0.2.0-alpha.3
```

Export an async `createService({ repositoryRoot, stateDir })` function from a local module such as `service.mjs`. This minimal example registers one Case in `SurfaceLoomV3Executor` and publishes a full Reporter v3 bundle (`report.json`, `index.html`, `ai-review.md`, `complete.json`):

```js
// service.mjs
import { mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { defineCaseV3, defineExecutionPlan } from "@surfaceloom/test";
import {
  AgentTestService, FileArtifactStore, FileRunStore,
  LocalGitWorkspaceProvider, PersistentRunService,
  SurfaceLoomV3Executor, TestCatalog,
} from "@surfaceloom/service";

const testId = "service-test:my-agent/reject-has-no-side-effects";
const caseSpecId = "my-agent.reject-no-side-effects";
const spec = {
  id: caseSpecId,
  locale: "en-US",
  platforms: ["web"],
  suite: { id: "my-agent", name: "My Agent" },
  name: "Reject stops side effects",
  intent: "Confirm clicking Reject leaves the UI cancelled and triggers zero backend mutations.",
  preconditions: [],
  acceptanceCriteria: [{ id: "no-mutation", text: "UI shows cancelled and outbox stays empty." }],
  sideEffect: "writesLocal",
};

const definition = defineCaseV3({
  spec,
  run: async (context) => {
    const page = context.surface("page");
    if (page.kind !== "browser") throw new Error("Expected browser surface.");
    const status = await page.perform({
      kind: "readText",
      locator: { kind: "testId", key: "testId", value: "status" },
    });
    await context.criterion("no-mutation", () => {
      // Check both UI state and your real backend/outbox here.
      if (status !== "cancelled") throw new Error(`Expected cancelled, got ${status}.`);
    });
  },
});

const surfaces = { page: { kind: "browser", capabilities: ["browser.dom.inspect"] } };
const plan = defineExecutionPlan({
  spec,
  requirements: { host: { os: ["macos", "linux", "windows"] }, surfaces },
  effects: [
    { resource: "browser.session", operation: "execute", boundary: "local", securitySensitive: false, recovery: "unknown" },
    { resource: "browser.readText", operation: "read", boundary: "local", securitySensitive: false, recovery: "notNeeded" },
  ],
});

// Swap in @surfaceloom/browser-playwright to drive a real Chromium browser.
const browserBackend = {
  hostId: "local",
  capabilities: ["browser.dom.inspect"],
  launch: async (_req, call) => {
    call.beforeSubmit();
    return {
      identity: { hostId: "local", sessionId: "session-1" },
      invoke: async (_action, op) => { op.beforeSubmit(); return "cancelled"; },
      close: async () => ({ kind: "browserSessionClosed", hostId: "local", sessionId: "session-1" }),
    };
  },
};

export async function createService({ repositoryRoot = process.cwd(), stateDir } = {}) {
  const repo = await realpath(repositoryRoot);
  const state = await realpath(stateDir ?? await mkdtemp(path.join(tmpdir(), "surfaceloom-mcp-")));
  const artifactStore = await FileArtifactStore.open(path.join(state, "artifacts"));
  const runStore = await FileRunStore.open(path.join(state, "runs"));
  const provider = new LocalGitWorkspaceProvider({
    sourceRoot: repo,
    snapshotRoot: path.join(state, "snapshots"),
  });
  const hostOs = process.platform === "darwin" ? "macos" : process.platform === "win32" ? "windows" : "linux";
  const executor = new SurfaceLoomV3Executor("surfaceloom.v3", {
    artifactStore,
    workRoot: path.join(state, "work"),
    registrations: [{
      testId,
      caseSpecId,
      resolve: () => ({
        definition,
        options: {
          platform: "web",
          runnerHostId: "local",
          run: {
            title: "My Agent Verification",
            app: { id: "my-agent", name: "My Agent" },
            hosts: [{ id: "local", os: hostOs }],
          },
          surfaces: [{
            kind: "browser",
            backend: browserBackend,
            requirement: {
              kind: "browser", surfaceId: "page", expectedHostId: "local",
              capabilities: ["browser.dom.inspect"], engine: "chromium",
            },
          }],
          execution: {
            plan,
            environment: { platform: "web", host: { os: hostOs }, surfaces },
            policy: {
              maximumSideEffect: "writesLocal",
              grants: [
                { resource: "browser.session", operations: ["execute"], boundaries: ["local"], allowUnknownRecovery: true },
                { resource: "browser.readText", operations: ["read"], boundaries: ["local"] },
              ],
            },
            timeoutMs: 30_000,
            cancellationGraceMs: 2_000,
            cleanupTimeoutMs: 5_000,
          },
        },
      }),
    }],
  });
  const runs = await PersistentRunService.create({
    runStore, artifactStore, executor, workspaceLifecycle: provider,
  });
  const service = new AgentTestService({
    catalog: new TestCatalog([{
      schemaVersion: 1,
      testId,
      title: spec.name,
      description: spec.intent,
      caseSpecs: [{ id: caseSpecId }],
      coverage: { includes: ["approval-reject"], exclusions: [] },
      parameters: { type: "object", properties: {}, required: [], additionalProperties: false },
      runtime: { executorId: "surfaceloom.v3", kind: "surfaceloom-v3" },
      effect: "writesLocal",
      requirements: { platforms: ["darwin", "linux", "win32"], capabilities: ["browser.dom.inspect"], environment: [] },
      output: {
        resultFormat: "surfaceloom.run-result/v1",
        artifacts: [
          { name: "report.json", mediaType: "application/json", required: true },
          { name: "index.html", mediaType: "text/html", required: true },
          { name: "ai-review.md", mediaType: "text/markdown", required: true },
          { name: "complete.json", mediaType: "application/json", required: true },
        ],
      },
    }]),
    runs,
    workspaceProvider: provider,
    workspaceSources: { repository: { provider: provider.id, locator: "." } },
  });
  return { service, close: async () => {} };
}
```

Start the `stdio` server directly or wire it into your MCP client configuration (`mcp.json`, Claude Code, Cursor, or Codex):

```json
{
  "mcpServers": {
    "surfaceloom": {
      "command": "npx",
      "args": ["-y", "@surfaceloom/service@0.2.0-alpha.3", "--module", "./service.mjs", "--repo", "."]
    }
  }
}
```

Pass `--repo <git-dir>` pointing at a clean local Git repository so `prepare` can snapshot committed revisions, and optionally `--state-dir <dir>` outside the repo to retain run history and artifacts across restarts.

### Check and run registered Cases from the CLI

Since `0.2.0-alpha.3`, the same module can be checked and run without an MCP client. `doctor` resolves the catalog without launching a Case. `verify` runs each selected Case against a fresh snapshot of the given revision through the official MCP client over loopback HTTP, then checks the published report bundle:

```bash
npx surfaceloom-mcp doctor --module ./service.mjs --repo . --revision HEAD
npx surfaceloom-mcp verify --module ./service.mjs --repo . --revision HEAD \
  --test service-test:my-agent/reject-has-no-side-effects --out ../sl-evidence
```

Keep `--out` outside the repository; overlapping paths are rejected before any Case runs. A Case whose declared effect is `externalEffect` or `securitySensitive` also needs a matching `--ack`, which you should pass only after authorizing that effect; `doctor` lists them under `requiredAcks`. Each test gets a 120-second deadline unless you set `--timeout-ms`. Exit code `0` means every Case passed and cleanup was confirmed, `1` means a Case did not pass, and `2` means a configuration, infrastructure, cleanup or integrity error.

## Evidence-bound LLM Judge (`@surfaceloom/llm-judge`)

When a UI or artifact check is genuinely semantic—such as classifying an ambiguous error banner—a Case can declare an opt-in Judge criterion without letting an LLM invent execution facts:

- **Current-run evidence binding:** Every `observedFact` (`scope: "ui" | "artifact"`) must cite at least one `evidenceId` attached to the current `serviceRunId`. A `hypothesis` (`scope: "ui" | "artifact" | "backend"`) may leave `evidenceRefs` empty (any cited IDs must still belong to the current request) and must declare explicit `verificationNeeded`; backend causes can only be recorded as hypotheses, never as observed facts.
- **Three structured outcomes:** `classified` (an allowed label, `0..1` confidence, and cited support), `insufficient`, or `providerFailure`.
- **Conservative verdict mapping:** At the Case step level, only an allowed passing label passes the Judge step—non-passing labels, `insufficient` evidence, and `providerFailure` all record a `failed` Judge step and fail the Case. When executed through `@surfaceloom/service`, the service maps those origins conservatively at the run level: a non-passing label becomes `completed` with `outcome: "failed"`, `insufficient` becomes `completed` with `outcome: "unknown"`, and `providerFailure` remains an execution failure (`status: "failed"`). No Judge outcome can override a deterministic failure or unconfirmed cleanup.
- **Bounded multi-profile router:** Supports OpenAI Responses-compatible, Anthropic, and code-registered custom providers. Failover occurs only on `retryable` `rateLimited` or `server` provider failures; auth errors, invalid responses, deadlines, and cancellations fail closed immediately. API keys are referenced by environment variable name only.

## Current verification status

The reference-agent browser MCP slice (registering 11 self-cleaning browser Cases and running 3 approval Cases end-to-end against owned Chrome/Chromium in CI—`deny` and `deny-but-execute` over loopback HTTP, and `approve` over `stdio`—with verified Reporter v3 bundles and failure screenshots) is `live-fixture-tested`. Broader `@surfaceloom/service` boundaries (registered command execution, out-of-tree `.tgz` consumer conformance, and process crash recovery) and `@surfaceloom/llm-judge` are `contract-tested` (published on npm as experimental `0.2.0-alpha.3` packages). Real LLM API calls remain explicit opt-in smoke tests outside default CI. See [Supported platforms and verification limits](./capabilities) for details.
