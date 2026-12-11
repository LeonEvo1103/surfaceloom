import assert from "node:assert/strict";
import { spawnSync, spawn } from "node:child_process";
import { once } from "node:events";
import { chmod, mkdtemp, readFile, readdir, stat, rm, writeFile, symlink, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { createDefaultService } from "../../src/cli/service.js";

const bin = fileURLToPath(new URL("../../dist/cli/bin.js", import.meta.url));
const invoke = (...args: string[]) => spawnSync(process.execPath, [bin, ...args], { encoding: "utf8", timeout: 10000 });

test("CLI help and version use the documented streams", () => {
  for (const flag of ["--help", "-h"]) {
    const result = invoke(flag);
    assert.equal(result.status, 0); assert.equal(result.stdout, "");
    assert.match(result.stderr, /Usage: surfaceloom-mcp/u);
  }
  for (const flag of ["--version", "-v"]) {
    const result = invoke(flag);
    assert.equal(result.status, 0); assert.equal(result.stderr, "");
    assert.equal(result.stdout, "0.2.0-alpha.2\n");
  }
});

test("CLI rejects malformed arguments without writing stdout", () => {
  for (const args of [["--wat"], ["--transport", "ws"], ["--module"], ["--repo"],
    ["--state-dir"], ["--hostname", "localhost"], ["--hostname", "0.0.0.0"],
    ["--port", "1"], ["--http", "--port", "65536"], ["--http", "--port", "1.5"],
    ["--http", "--port", "-1"], ["--http", "--port", "NaN"]]) {
    const result = invoke(...args);
    assert.equal(result.status, 2, args.join(" ")); assert.equal(result.stdout, "");
    assert.ok(result.stderr.length > 0);
  }
});

async function handshake(args: string[]) {
  const transport = new StdioClientTransport({ command: process.execPath, args: [bin, ...args], stderr: "pipe" });
  const client = new Client({ name: "cli-test", version: "1.0.0" });
  try {
    await client.connect(transport);
    const tools = await client.listTools();
    assert.deepEqual(tools.tools.map(tool => tool.name).sort(),
      ["cancel", "catalog", "get_artifact", "get_result", "prepare", "run", "status"]);
    assert.deepEqual((await client.callTool({ name: "catalog", arguments: {} })).structuredContent, { tests: [] });
  } finally { await client.close(); }
}

test("zero-config stdio performs an SDK handshake and exposes an empty catalog", async () => {
  await handshake([]);
});

test("custom named/default factories receive options and close on stdin EOF", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "sl-cli-module-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const serviceUrl = new URL("../../dist/cli/index.js", import.meta.url).href;
  for (const named of [true, false]) {
    const modulePath = path.join(root, `service-${named}.mjs`);
    const marker = path.join(root, `closed-${named}`);
    await writeFile(modulePath, `import { createDefaultService } from ${JSON.stringify(serviceUrl)};
import { writeFile } from 'node:fs/promises';
export ${named ? 'async function createService' : 'default async function'}(options) {
  const runtime = await createDefaultService();
  return { service: runtime.service, async close() {
    await runtime.close(); await writeFile(${JSON.stringify(marker)}, JSON.stringify(options));
  } };
}`);
    await handshake(["--module", modulePath, "--state-dir", "custom-state", "--repo", "custom-repo"]);
    assert.deepEqual(JSON.parse(await readFile(marker, "utf8")),
      { stateDir: "custom-state", repositoryRoot: "custom-repo" });
  }
});

test("HTTP reports its loopback URL and closes on EOF or signals", async () => {
  // On Windows, libuv implements child.kill("SIGINT" | "SIGTERM") via unconditional TerminateProcess.
  const signals = process.platform === "win32"
    ? ([undefined] as const)
    : ([undefined, "SIGINT", "SIGTERM"] as const);
  for (const signal of signals) {
    const child = spawn(process.execPath, [bin, "--http", "--port", "0"], { stdio: "pipe" });
    const exited = once(child, "exit");
    const [chunk] = await Promise.race([once(child.stdout, "data"),
      exited.then(([code]) => { throw new Error(`HTTP child exited before listening: ${code}`); })]);
    const info = JSON.parse(chunk.toString());
    assert.equal(info.transport, "http"); assert.match(info.url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/u);
    if (signal) child.kill(signal); else child.stdin.end();
    assert.equal((await exited)[0], 0);
  }
});

test("default service rejects symlinks and overlapping state directories", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "sl-cli-path-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repo = path.join(root, "repo"); await mkdir(repo);
  const alias = path.join(root, "alias"); await symlink(repo, alias, "dir");
  await assert.rejects(createDefaultService({ repositoryRoot: alias }), /non-symlink/u);
  await assert.rejects(createDefaultService({ repositoryRoot: repo, stateDir: repo }), /overlap/u);
  await assert.rejects(createDefaultService({ repositoryRoot: repo, stateDir: root }), /overlap/u);
  await assert.rejects(createDefaultService({ repositoryRoot: repo, stateDir: path.join(alias, "state") }), /overlap|non-symlink/u);
  await assert.rejects(createDefaultService({ stateDir: alias }), /non-symlink/u);
});

test("default service prepares snapshots for tmpdir and sibling repositories and closes idempotently", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "sl-cli-repo-"));
  const unlock = async (dir: string): Promise<void> => {
    await chmod(dir, 0o700).catch(() => undefined);
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await unlock(full);
      else if (!entry.isSymbolicLink()) await chmod(full, 0o600).catch(() => undefined);
    }
  };
  t.after(async () => { await unlock(root); await rm(root, { recursive: true, force: true }); });
  const repo = path.join(root, "git-repo"); await mkdir(repo);
  const git = (...args: string[]) => assert.equal(spawnSync("git", args, { cwd: repo, encoding: "utf8" }).status, 0);
  git("init"); git("config", "user.email", "test@example.com"); git("config", "user.name", "Test");
  await writeFile(path.join(repo, "README.md"), "hello\n"); git("add", "README.md"); git("commit", "-m", "init");

  for (const stateDir of [undefined, path.join(root, "state")]) {
    const runtime = await createDefaultService({ repositoryRoot: repo, ...(stateDir ? { stateDir } : {}) });
    try {
      const { operationId } = runtime.service.prepare("repository", "HEAD");
      let record = runtime.service.operation(operationId);
      const deadline = Date.now() + 5_000;
      while (record?.status === "preparing" && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 10));
        record = runtime.service.operation(operationId);
      }
      assert.equal(record?.status, "ready");
      assert.match(record?.resolvedRevision ?? "", /^[0-9a-f]{40}$/u);
    } finally {
      await runtime.close();
      await runtime.close();
    }
  }
});

test("invalid modules fail cleanly", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "sl-cli-invalid-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const source of ["export const x = 1;", "export default () => ({});"]) {
    const file = path.join(root, "invalid.mjs"); await writeFile(file, source);
    const result = invoke("--module", file);
    assert.equal(result.status, 1); assert.equal(result.stdout, ""); assert.ok(result.stderr);
  }
});


test("zero-config owns private temporary state and removes it on shutdown", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "sl-cli-owned-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const transport = new StdioClientTransport({ command: process.execPath, args: [bin],
    env: { TMPDIR: root, TMP: root, TEMP: root }, stderr: "pipe" });
  const client = new Client({ name: "cli-cleanup-test", version: "1.0.0" });
  try {
    await client.connect(transport);
    const entries = await readdir(root);
    assert.equal(entries.length, 1);
    if (process.platform !== "win32") {
      assert.equal((await stat(path.join(root, entries[0]!))).mode & 0o777, 0o700);
    }
    await client.listTools();
  } finally { await client.close(); }
  assert.deepEqual(await readdir(root), []);
});
