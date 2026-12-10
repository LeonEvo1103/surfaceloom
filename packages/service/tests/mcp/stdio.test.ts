import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";

import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";

import {
  AgentTestService, FileArtifactStore, FileRunStore, PersistentRunService,
  serveSurfaceLoomMcpStdio, TestCatalog, type ExecuteRequest, type Executor,
} from "../../src/index.js";
import { validDefinition } from "../fixtures.js";
import { FixtureWorkspaceProvider } from "./fixtures.js";

test("serveSurfaceLoomMcpStdio serves official stdio MCP client subprocess end-to-end", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "surfaceloom-mcp-stdio-"));
  t.after(() => rm(root, { recursive: true, force: true }));

  const scriptPath = path.join(root, "stdio-child.mjs");
  const serviceIndexUrl = new URL("../../dist/index.js", import.meta.url).href;
  await writeFile(scriptPath, [
    `import { mkdtemp } from "node:fs/promises";`,
    `import path from "node:path";`,
    `import { AgentTestService, FileArtifactStore, FileRunStore, PersistentRunService, serveSurfaceLoomMcpStdio, TestCatalog, validateTestDefinition } from ${JSON.stringify(serviceIndexUrl)};`,
    `const state = await mkdtemp(${JSON.stringify(path.join(root, "child-"))});`,
    `const def = validateTestDefinition({`,
    `  schemaVersion: 1, testId: "service-test:stdio/smoke", title: "Stdio smoke",`,
    `  description: "Stdio MCP smoke test.", caseSpecs: [],`,
    `  coverage: { includes: ["stdio"], exclusions: [] },`,
    `  parameters: { type: "object", properties: {}, required: [], additionalProperties: false },`,
    `  runtime: { executorId: "stdio.exec", kind: "node" }, effect: "readOnly",`,
    `  requirements: { platforms: ["darwin", "linux", "win32"], capabilities: ["node"], environment: [] },`,
    `  output: { resultFormat: "surfaceloom.run-result/v1", artifacts: [] },`,
    `});`,
    `const snapshots = new Map();`,
    `const operations = new Map();`,
    `const provider = {`,
    `  id: "fixture",`,
    `  getOperation: (id) => operations.get(id),`,
    `  async prepare(req) {`,
    `    const startedAt = new Date().toISOString();`,
    `    const snap = Object.freeze({ operationId: req.operationId, snapshotId: "snapshot:fixture-1", resolvedRevision: req.revision, rootPath: state, runtimeMetadata: { provider: "fixture" }, autMetadata: { fixture: "true" } });`,
    `    snapshots.set(snap.snapshotId, snap);`,
    `    operations.set(req.operationId, Object.freeze({ operationId: req.operationId, status: "ready", requestedRevision: req.revision, startedAt, finishedAt: new Date().toISOString(), snapshotId: snap.snapshotId, resolvedRevision: req.revision }));`,
    `    return snap;`,
    `  },`,
    `  acquireLease(snap, runId) { return { snapshotId: snap.snapshotId, runId, generation: 1, acquiredAt: new Date().toISOString() }; },`,
    `  completeLease() {},`,
    `  async release(snap) { return { snapshotId: snap.snapshotId, status: "confirmed", tainted: false, attemptedAt: new Date().toISOString() }; },`,
    `};`,
    `let runs;`,
    `const executor = {`,
    `  id: "stdio.exec",`,
    `  async execute(request) {`,
    `    const rec = await runs.putArtifact({ runId: request.runId, name: "report.json", mediaType: "application/json", data: Buffer.from('{"transport":"stdio"}') });`,
    `    const now = new Date().toISOString();`,
    `    return { runId: request.runId, snapshot: request.snapshot, testId: request.testId, parameters: request.parameters, startedAt: now, finishedAt: now, artifacts: rec.artifacts, cleanup: { runId: request.runId, snapshotId: request.snapshot.snapshotId, status: "confirmed", tainted: false, attemptedAt: now }, executionStatus: "completed", outcome: "passed" };`,
    `  },`,
    `  async cancel(request) { return { runId: request.runId, disposition: "already-terminal" }; },`,
    `  async cleanup(request) { return { runId: request.runId, snapshotId: request.snapshot.snapshotId, status: "confirmed", tainted: false, attemptedAt: new Date().toISOString() }; },`,
    `};`,
    `runs = await PersistentRunService.create({ runStore: await FileRunStore.open(path.join(state, "runs")), artifactStore: await FileArtifactStore.open(path.join(state, "artifacts")), executor, workspaceLifecycle: provider });`,
    `const service = new AgentTestService({ catalog: new TestCatalog([def]), runs, workspaceProvider: provider, workspaceSources: { repo: { provider: "fixture", locator: "repo" } } });`,
    `const stdio = serveSurfaceLoomMcpStdio(service);`,
    `process.stdin.once("end", () => { void stdio.close(); });`,
  ].join("\n"), "utf8");

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [scriptPath],
    stderr: "pipe",
  });
  const client = new Client({ name: "surfaceloom-stdio-test", version: "1.0.0" });
  await client.connect(transport);
  t.after(() => client.close());

  const catalog = data(await client.callTool({ name: "catalog", arguments: {} }));
  assert.equal(catalog.tests.length, 1);
  assert.equal(catalog.tests[0].testId, "service-test:stdio/smoke");

  const prep = data(await client.callTool({
    name: "prepare",
    arguments: { sourceKey: "repo", revision: "HEAD" },
  }));
  const ready = await poll(client, "status", { kind: "operation", operationId: prep.operationId },
    (v) => v.operation?.status === "ready");
  const started = data(await client.callTool({
    name: "run",
    arguments: { requestId: "stdio-req-1", snapshotId: ready.operation.snapshotId, testId: "service-test:stdio/smoke" },
  }));
  const result = await poll(client, "get_result", { runId: started.runId }, (v) => v.ready === true);
  assert.equal(result.run.status, "completed");
  assert.equal(result.run.outcome, "passed");

  const chunk = data(await client.callTool({
    name: "get_artifact",
    arguments: { artifactId: result.run.artifacts[0].artifactId },
  }));
  assert.equal(Buffer.from(chunk.dataBase64, "base64").toString("utf8"), '{"transport":"stdio"}');
});

test("serveSurfaceLoomMcpStdio validates maxBufferSize bounds", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "surfaceloom-mcp-stdio-bounds-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const provider = new FixtureWorkspaceProvider(root);
  const executor: Executor = {
    id: "registered.node",
    async execute(request: ExecuteRequest) {
      const now = new Date().toISOString();
      return { runId: request.runId, snapshot: request.snapshot, testId: request.testId,
        parameters: request.parameters, startedAt: now, finishedAt: now, artifacts: [],
        cleanup: { runId: request.runId, snapshotId: request.snapshot.snapshotId,
          status: "confirmed", tainted: false, attemptedAt: now },
        executionStatus: "completed", outcome: "passed" };
    },
    async cancel(request) { return { runId: request.runId, disposition: "already-terminal" }; },
    async cleanup(request) { return { runId: request.runId, snapshotId: request.snapshot.snapshotId,
      status: "confirmed", tainted: false, attemptedAt: new Date().toISOString() }; },
  };
  const runs = await PersistentRunService.create({
    runStore: await FileRunStore.open(path.join(root, "runs")),
    artifactStore: await FileArtifactStore.open(path.join(root, "artifacts")),
    executor,
    workspaceLifecycle: provider,
  });
  const service = new AgentTestService({
    catalog: new TestCatalog([validDefinition()]),
    runs,
    workspaceProvider: provider,
    workspaceSources: { fixture: { provider: "fixture", locator: "repo" } },
  });

  const stdin = new PassThrough();
  const stdout = new PassThrough();
  void StdioServerTransport;
  for (const invalid of [0, -1, 1.5, 32 * 1024 * 1024]) {
    assert.throws(
      () => serveSurfaceLoomMcpStdio(service, { stdin, stdout, maxBufferSize: invalid }),
      /maxBufferSize must be 1\.\.16777216/u,
    );
  }
});

async function poll(client: Client, name: string, args: Record<string, unknown>,
  ready: (value: any) => boolean): Promise<any> {
  const deadline = Date.now() + 3_000;
  while (true) {
    const value = data(await client.callTool({ name, arguments: args }));
    if (ready(value)) return value;
    if (Date.now() >= deadline) throw new Error(`${name} did not become ready.`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

function data(result: { structuredContent?: unknown }): any {
  assert.equal(typeof result.structuredContent, "object");
  return result.structuredContent;
}
