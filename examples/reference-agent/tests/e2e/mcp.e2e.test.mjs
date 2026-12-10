import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, lstat, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

import { resolveBrowserLaunchOptions } from "../../adapter/browser-launch.mjs";
import { createReferenceAgentMcpRuntime } from "../../mcp/server.mjs";

const execute = promisify(execFile);
const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const cliScriptPath = fileURLToPath(new URL("../../mcp/cli.mjs", import.meta.url));

test("loopback HTTP MCP drives real Chrome showcase pass and product-fault red with verified artifacts",
  async (t) => {
    const root = await mkdtemp(path.join(os.tmpdir(), "sl-mcp-http-live-"));
    t.after(async () => {
      await makeWritable(root);
      await rm(root, { recursive: true, force: true });
    });

    const fixtureRepo = await createCleanGitRepository(root);
    const launchOptions = await resolveBrowserLaunchOptions();
    const runtime = await createReferenceAgentMcpRuntime({
      repositoryRoot: fixtureRepo.repositoryRoot,
      stateDir: path.join(root, "state"),
      launchOptions,
    });
    t.after(() => runtime.close());
    const http = await runtime.startHttp();

    let client = await connectHttp(http.url);
    t.after(() => client?.close().catch(() => undefined));

    const catalog = data(await client.callTool({ name: "catalog", arguments: {} }));
    assert.equal(catalog.tests.length, 11);

    // 1. Healthy denial Case (`service-test:showcase/deny`) with mid-run client reconnect
    const denySnapshotId = await prepareSnapshot(client, runtime.sourceKey, fixtureRepo.revision);
    const denyStart = data(await client.callTool({
      name: "run",
      arguments: {
        requestId: "live-http-deny",
        snapshotId: denySnapshotId,
        testId: "service-test:showcase/deny",
        acknowledgedEffect: "externalEffect",
      },
    }));
    await client.close();
    client = await connectHttp(http.url);

    const recovered = data(await client.callTool({
      name: "status",
      arguments: { kind: "request", requestId: "live-http-deny" },
    }));
    assert.equal(recovered.found, true);
    assert.equal(recovered.run.runId, denyStart.runId);

    const denyResult = await poll(client, "get_result", { runId: denyStart.runId }, (v) => v.ready === true);
    assert.equal(denyResult.run.status, "completed");
    assert.equal(denyResult.run.outcome, "passed");
    assert.equal(denyResult.run.tainted, false);
    assert.equal(denyResult.run.cleanup.status, "confirmed");
    assert.equal(denyResult.run.workspaceRelease.status, "confirmed");

    // 2. Injected product fault (`service-test:showcase/deny-but-execute`) must surface as
    //    completed/failed business outcome with complete.json, ai-review.md, and PNG failure screenshot
    const faultSnapshotId = await prepareSnapshot(client, runtime.sourceKey, fixtureRepo.revision);
    const faultStart = data(await client.callTool({
      name: "run",
      arguments: {
        requestId: "live-http-deny-but-execute",
        snapshotId: faultSnapshotId,
        testId: "service-test:showcase/deny-but-execute",
        acknowledgedEffect: "externalEffect",
      },
    }));
    const faultResult = await poll(client, "get_result", { runId: faultStart.runId }, (v) => v.ready === true);
    assert.equal(faultResult.run.status, "completed");
    assert.equal(faultResult.run.outcome, "failed");
    assert.equal(faultResult.run.tainted, false);
    assert.equal(faultResult.run.cleanup.status, "confirmed");
    assert.equal(faultResult.run.workspaceRelease.status, "confirmed");
    assert.match(faultResult.run.businessReason ?? "", /criterion (?:tool-lifecycle|local-effect)/u);

    const completeBytes = await readFullArtifact(client, faultResult.run.artifacts, "complete.json");
    const reportBytes = await readFullArtifact(client, faultResult.run.artifacts, "report.json");
    const htmlBytes = await readFullArtifact(client, faultResult.run.artifacts, "index.html");
    const aiReviewBytes = await readFullArtifact(client, faultResult.run.artifacts, "ai-review.md");

    const completion = JSON.parse(completeBytes.toString("utf8"));
    assert.equal(completion.schemaVersion, "surfaceloom.report-bundle/v2");
    assert.equal(completion.reportSha256, sha256(reportBytes));
    assert.equal(completion.files["report.json"], sha256(reportBytes));
    assert.equal(completion.files["index.html"], sha256(htmlBytes));
    assert.equal(completion.files["ai-review.md"], sha256(aiReviewBytes));
    assert.match(aiReviewBytes.toString("utf8"), /拒绝却执行必须失败/u);

    const screenshotEntry = faultResult.run.artifacts.find((item) =>
      item.name.endsWith("-failure-screenshot.png"));
    assert.ok(screenshotEntry, "Expected automatic v3 browser failure screenshot artifact.");
    const screenshotBytes = await readArtifactById(client, screenshotEntry.artifactId);
    assert.equal(screenshotBytes.subarray(0, 8).equals(pngSignature), true);
    assert.equal(sha256(screenshotBytes), screenshotEntry.sha256);
  });

test("stdio MCP CLI subprocess drives a real Chrome approval Case without stdout framing pollution",
  async (t) => {
    const root = await mkdtemp(path.join(os.tmpdir(), "sl-mcp-stdio-live-"));
    t.after(async () => {
      await makeWritable(root);
      await rm(root, { recursive: true, force: true });
    });

    const fixtureRepo = await createCleanGitRepository(root);
    const launchOptions = await resolveBrowserLaunchOptions();
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [cliScriptPath, "--transport", "stdio", "--repo", fixtureRepo.repositoryRoot],
      env: {
        ...process.env,
        SURFACELOOM_BROWSER_EXECUTABLE: launchOptions.executablePath,
      },
      stderr: "pipe",
    });
    const client = new Client({ name: "surfaceloom-stdio-e2e", version: "1.0.0" });
    await client.connect(transport);
    t.after(() => client.close().catch(() => undefined));

    const catalog = data(await client.callTool({ name: "catalog", arguments: {} }));
    assert.equal(catalog.tests.length, 11);

    const snapshotId = await prepareSnapshot(client, "repository", fixtureRepo.revision);
    const started = data(await client.callTool({
      name: "run",
      arguments: {
        requestId: "live-stdio-approve",
        snapshotId,
        testId: "service-test:showcase/approve",
        acknowledgedEffect: "externalEffect",
      },
    }));
    const finished = await poll(client, "get_result", { runId: started.runId }, (v) => v.ready === true);
    assert.equal(finished.run.status, "completed");
    assert.equal(finished.run.outcome, "passed");
    assert.equal(finished.run.tainted, false);
    assert.equal(finished.run.cleanup.status, "confirmed");

    const aiReviewBytes = await readFullArtifact(client, finished.run.artifacts, "ai-review.md");
    assert.match(aiReviewBytes.toString("utf8"), /批准后恰好执行一次/u);
    await client.close();
  });

async function connectHttp(url) {
  const client = new Client({ name: "surfaceloom-http-e2e", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(url));
  return client;
}

async function prepareSnapshot(client, sourceKey, revision) {
  const started = data(await client.callTool({
    name: "prepare",
    arguments: { sourceKey, revision },
  }));
  const ready = await poll(client, "status", {
    kind: "operation",
    operationId: started.operationId,
  }, (value) => value.operation?.status === "ready");
  return ready.operation.snapshotId;
}

async function readFullArtifact(client, artifacts, name) {
  const found = artifacts.find((item) => item.name === name);
  assert.ok(found, `Missing artifact ${name}`);
  const bytes = await readArtifactById(client, found.artifactId);
  assert.equal(sha256(bytes), found.sha256);
  return bytes;
}

async function readArtifactById(client, artifactId) {
  const chunks = [];
  let offset = 0;
  while (true) {
    const slice = data(await client.callTool({
      name: "get_artifact",
      arguments: { artifactId, offset, limit: 64 * 1024 },
    }));
    assert.equal(slice.found, true);
    chunks.push(Buffer.from(slice.dataBase64, "base64"));
    if (slice.nextOffset === null || slice.nextOffset === undefined) break;
    offset = slice.nextOffset;
  }
  return Buffer.concat(chunks);
}

async function poll(client, name, args, predicate) {
  const deadline = Date.now() + 40_000;
  let last;
  while (Date.now() < deadline) {
    last = data(await client.callTool({ name, arguments: args }));
    if (predicate(last)) return last;
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  throw new Error(`Timed out polling ${name}: ${JSON.stringify(last)}`);
}

async function createCleanGitRepository(root) {
  const repositoryRoot = path.join(root, "sources", "repository");
  await mkdir(repositoryRoot, { recursive: true, mode: 0o700 });
  await writeFile(path.join(repositoryRoot, "README.md"), "# SurfaceLoom MCP E2E Fixture\n", "utf8");
  const gitEnv = {
    ...process.env,
    GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_NOSYSTEM: "1",
  };
  await execute("git", ["init"], { cwd: repositoryRoot, env: gitEnv });
  await execute("git", ["config", "user.name", "SurfaceLoom E2E"], { cwd: repositoryRoot, env: gitEnv });
  await execute("git", ["config", "user.email", "e2e@invalid.example"], { cwd: repositoryRoot, env: gitEnv });
  await execute("git", ["add", "README.md"], { cwd: repositoryRoot, env: gitEnv });
  await execute("git", ["commit", "-m", "fixture"], { cwd: repositoryRoot, env: gitEnv });
  const { stdout } = await execute("git", ["rev-parse", "HEAD"], { cwd: repositoryRoot, env: gitEnv });
  return { repositoryRoot, revision: stdout.trim() };
}

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function data(result) {
  assert.equal(typeof result.structuredContent, "object", JSON.stringify(result));
  return result.structuredContent;
}

async function makeWritable(target) {
  let stats;
  try { stats = await lstat(target); } catch (error) {
    if (error?.code === "ENOENT") return;
    throw error;
  }
  if (stats.isSymbolicLink()) return;
  await chmod(target, stats.isDirectory() ? 0o700 : 0o600);
  if (stats.isDirectory()) {
    for (const entry of await readdir(target)) {
      await makeWritable(path.join(target, entry));
    }
  }
}
