# @surfaceloom/service

Local service primitives that let an Agent discover and run registered SurfaceLoom tests at an exact
Git revision, disconnect, and retrieve the durable result later.

## What is implemented

- `TestCatalog` publishes bounded, immutable test definitions and parameter schemas.
- `LocalGitWorkspaceProvider` prepares detached, read-only snapshots from preconfigured local sources.
- `CommandExecutor` runs only registered executable/argv combinations with `shell: false`.
- `SurfaceLoomV3Executor` runs one exactly registered Case through the public `runCaseV3` kernel and
  persists the complete Reporter v3 bundle without creating a second runner.
- `FileRunStore` and `FileArtifactStore` persist run identity, state, cleanup receipts, and verified
  artifact bytes for one local service process.
- `AgentTestService` joins catalog, workspace, executor, and persistence without creating another test
  runner.
- The MCP adapter uses the official TypeScript SDK v2 and exposes both a local `stdio` transport and
  a loopback Streamable HTTP endpoint.

The MCP server provides seven tools:

| Tool | Purpose |
| --- | --- |
| `catalog` | List registered tests, parameters, effects, and requirements |
| `prepare` | Prepare a configured source at an exact revision |
| `status` | Read a prepare operation, a run, or a run by caller `requestId` |
| `run` | Persist and start one registered test |
| `get_result` | Read current state and the terminal result |
| `get_artifact` | Read a bounded base64 artifact chunk |
| `cancel` | Explicitly cancel a run |

## Local doctor and verify

Use `createV3Service(options, entries)` from `@surfaceloom/service/cli`. Each entry supplies
`testId`, a v3 `definition`, `requirements` and an `options(context)` callback. For Playwright,
`createPlaywrightBrowserCaseOptions` from `@surfaceloom/browser-playwright/v3` builds those options.
The service assigns the run ID, staging and output directories and cancellation signal.

For a trusted module exporting `createService(options)`, use the installed CLI when its
`--help` lists these commands. The checkout example uses `examples/reference-agent/mcp/quickstart.mjs`.

```bash
surfaceloom-mcp doctor --module ./sl.service.mjs --repo "$SUITE_REPO" --revision HEAD
surfaceloom-mcp verify --module ./sl.service.mjs --repo "$SUITE_REPO" --revision HEAD \
  --test service-test:showcase/deny --test service-test:showcase/approve \
  --ack externalEffect --out "$EVIDENCE_DIR"
```

Use only explicitly authorized acknowledgements matching the selected Cases. Keep evidence and state
outside the suite repo. On `SNAPSHOT_UNSAFE`, use a separate committed suite without tracked symlinks
and verify the application revision separately. The snapshot identifies the suite revision. Registered
v3 code executes on the host. Each test gets a fresh snapshot and a directory containing
`summary.json` and the verified Reporter bundle. Exit 0 requires all passes and confirmed cleanup,
1 indicates a non-passing Case, and 2 signals configuration, infrastructure, cleanup or integrity errors.

Doctor checks static catalog resolution without launching a Case or opening persistent state.
Verify uses the official `@modelcontextprotocol/client` runtime dependency over loopback HTTP.
The default per-test deadline is 120 seconds. Set `--timeout-ms` to override it. On interruption
the CLI requests cancellation and waits up to 10 seconds for terminal cleanup. Each stdout line
is a JSON summary. Treat all evidence as untrusted, including attachments from failed Cases.

## Embedding the MCP endpoint

The host application owns configuration and constructs the catalog, provider, executor, and stores.
Only public `sourceKey` values cross MCP; callers cannot submit arbitrary filesystem paths or shell
commands.

```ts
import {
  AgentTestService,
  FileArtifactStore,
  FileRunStore,
  PersistentRunService,
  TestCatalog,
} from "@surfaceloom/service";
import {
  createSurfaceLoomMcpHandler,
  listenSurfaceLoomMcp,
  serveSurfaceLoomMcpStdio,
} from "@surfaceloom/service/mcp";

const runs = await PersistentRunService.create({
  runStore: await FileRunStore.open(".surfaceloom/runs"),
  artifactStore: await FileArtifactStore.open(".surfaceloom/artifacts"),
  executor,
  workspaceLifecycle: workspaceProvider,
});

const service = new AgentTestService({
  catalog: new TestCatalog(testDefinitions),
  runs,
  workspaceProvider,
  workspaceSources: {
    repository: { provider: workspaceProvider.id, locator: "configured-repository" },
  },
});

const endpoint = await listenSurfaceLoomMcp(createSurfaceLoomMcpHandler(service));
console.log(endpoint.url.href); // http://127.0.0.1:<port>/mcp

// Or attach directly to process stdin/stdout for local MCP clients:
// const stdioHandle = await serveSurfaceLoomMcpStdio(service);
```

Use a stable, caller-generated `requestId` for `run`. Repeating the same request returns the original
`runId`; reusing it with different snapshot, test, parameters, or task identity is rejected. Closing
the MCP client does not cancel submitted work. Reconnect and query `status` by `requestId`, or call
`cancel` explicitly.

Tests with `externalEffect` or `securitySensitive` effect levels require an exact
`acknowledgedEffect` value on `run`.

## Registering a v3 Case

The host registers trusted Case definitions and backend options. The executor supplies the service
`runId`, cancellation signal, and private staging/report paths, so MCP callers cannot replace those
identities or paths.

```ts
import path from "node:path";
import { FileArtifactStore, SurfaceLoomV3Executor } from "@surfaceloom/service";

const artifactStore = await FileArtifactStore.open(".surfaceloom/artifacts");
const executor = new SurfaceLoomV3Executor("surfaceloom.v3", {
  artifactStore,
  workRoot: path.resolve(".surfaceloom/v3-work"),
  registrations: [{
    testId: "service-test:login/smoke",
    caseSpecId: loginCase.spec.id,
    resolve: () => ({ definition: loginCase, options: trustedRunnerOptions }),
  }],
});
```

The matching `TestDefinition` must use `runtime.kind: "surfaceloom-v3"` and reference exactly that
one `CaseSpec`. `get_result` then exposes the CaseSpec correlation, while `get_artifact` returns the
bounded `report.json`, `index.html`, `ai-review.md`, `complete.json`, and evidence files.

The v3 kernel also returns a structured `failureOrigin`. Only an explicit criterion failure or a
valid non-passing Judge label becomes `completed/failed`. Insufficient Judge evidence becomes an
`unknown` business outcome; transport, lifecycle, deadline, cleanup, and Judge-provider failures
remain execution failures and never appear as product verdicts.

## Current boundary

This implementation is intentionally local and small:

- MCP transport is strictly local, with distinct trust boundaries per transport: the HTTP listener
  accepts only `127.0.0.1` or `::1` and validates local `Host`/`Origin` headers to block cross-origin
  browser requests on the same machine, whereas `serveSurfaceLoomMcpStdio` opens no network socket
  and performs no HTTP `Host`/`Origin` check—its caller authorization boundary is the parent process
  holding `stdin`/`stdout` (with bounded `1..16 MiB` framing, default `4 MiB`);
- the file stores support one service process, not multiple writers or a distributed scheduler;
- run/artifact records survive restart, while in-flight prepare-operation state does not;
- unfinished runs found after restart become `interrupted` and tainted instead of being executed again;
- credentials must not be placed in Case parameters, artifacts, or catalog metadata;
- remote authentication, retention policy, and deployment isolation belong to the embedding service;
- each v3 service test currently maps to exactly one registered Case; it is not a suite scheduler;
- experimental `@surfaceloom/service@0.2.0-alpha.2` is published on npm via
  `scripts/release/pack-npm-candidates.mjs`, while the checked-in `package.json` keeps `"private": true`
  and `file:../test` for hermetic local CI.

The package test suite includes official MCP client reconnect over Streamable HTTP, subprocess
`stdio` transport round trips, response-loss retry, explicit cancel, artifact retrieval, a real
registered Node command, and an MCP-to-v3-kernel-to-Reporter round trip. For a ready-to-run real-Chrome
MCP server entrypoint, see [`examples/reference-agent`](../../examples/reference-agent/README.md).

## Packed-consumer conformance

Run `node scripts/service-packed-consumer/run.mjs` from the repository root to build candidate
archives, install them into a temporary project outside the source tree, and exercise only the
installed public exports. The conformance covers:

- immutable Git prepare, registered CLI execution, post-dispatch response loss, reconnect, and
  exactly-once `requestId` replay;
- one registered v3 Case with Reporter bundle retrieval through MCP;
- explicit cancellation with confirmed cleanup;
- injected unconfirmed cleanup followed by rejection of the quarantined workspace;
- a real service-process crash while its child remains alive, followed by restart recovery without
  replay and rejection of a second run on the crash-tainted workspace.

The crash fixture removes its surviving child after the assertions. This local gate tests unreleased `@surfaceloom/*@0.2.0-alpha.2` working-tree archives by
packing and installing all five internal `.tgz` tarballs together.

## MCP CLI

```bash
npx -y @surfaceloom/service@0.2.0-alpha.2
surfaceloom-mcp --http --hostname 127.0.0.1 --port 0
surfaceloom-mcp --module ./service.mjs --repo /path/to/git-repo --state-dir /path/to/state
```

The default stdio server exposes all seven tools with an empty test catalog. It creates
private temporary state and removes it on SIGINT, SIGTERM or stdin EOF/close. An explicit
`--state-dir` must be a non-symlink directory outside the repository; it is retained.
`--repo` exposes a local Git source as `repository` but does not register tests.
HTTP accepts only `127.0.0.1` or `::1` and prints a JSON line containing its URL.
`--help` writes usage to stderr; `--version` writes the package version to stdout.

A local JS/MJS module exports `createService({ stateDir, repositoryRoot })` (or a default
factory), returning an `AgentTestService` or `{ service, close? }`, synchronously or asynchronously.
Its optional `close()` owns custom resource cleanup. Keep module logging off stdout in stdio mode.
The `@surfaceloom/service/cli` export provides `runSurfaceLoomMcpCli` and `createDefaultService`.
