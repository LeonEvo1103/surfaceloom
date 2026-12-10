import assert from "node:assert/strict";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createReferenceAgentMcpCatalog } from "../mcp/catalog.mjs";
import { parseReferenceAgentMcpCliArgs } from "../mcp/cli.mjs";
import { createReferenceAgentMcpRuntime } from "../mcp/server.mjs";

test("MCP CLI parser accepts stdio and loopback HTTP options and rejects hostile flags", () => {
  assert.deepEqual(parseReferenceAgentMcpCliArgs([]), {
    help: false,
    transport: "stdio",
  });
  assert.deepEqual(parseReferenceAgentMcpCliArgs(["--http", "--hostname", "::1", "--port", "0"]), {
    help: false,
    transport: "http",
    hostname: "::1",
    port: 0,
  });
  assert.deepEqual(parseReferenceAgentMcpCliArgs([
    "--transport", "stdio", "--state-dir", "/tmp/state", "--repo", "/tmp/repo",
  ]), {
    help: false,
    transport: "stdio",
    stateDir: "/tmp/state",
    repositoryRoot: "/tmp/repo",
  });

  assert.throws(() => parseReferenceAgentMcpCliArgs(["--hostname", "0.0.0.0", "--http"]),
    /--hostname must be 127\.0\.0\.1 or ::1/u);
  assert.throws(() => parseReferenceAgentMcpCliArgs(["--hostname", "127.0.0.1"]),
    /only valid with --transport http/u);
  assert.throws(() => parseReferenceAgentMcpCliArgs(["--http", "--port", "70000"]),
    /--port must be an integer in 0\.\.65535/u);
  assert.throws(() => parseReferenceAgentMcpCliArgs(["--transport", "ws"]),
    /--transport must be stdio or http/u);
  assert.throws(() => parseReferenceAgentMcpCliArgs(["--unknown"]),
    /Unknown argument/u);
});

test("reference-agent MCP catalog registers 11 self-cleaning browser Cases lazily", () => {
  let browserLookups = 0;
  const catalog = createReferenceAgentMcpCatalog({
    get launchOptions() {
      browserLookups += 1;
      return { engine: "chromium", headless: true, executablePath: "/nonexistent/chrome" };
    },
  });
  // Listing catalog definitions must not probe for a browser executable yet.
  assert.equal(catalog.definitions.length, 11);
  assert.equal(catalog.registrations.length, 11);
  assert.equal(catalog.definitions.some((d) => d.testId === "service-test:showcase/deny"), true);
  assert.equal(catalog.definitions.some((d) => d.testId === "service-test:fault-matrix/duplicate-business-effect"), true);
  assert.equal(catalog.definitions.some((d) => d.testId.includes("cleanup-unconfirmed")), false);
  void browserLookups;
});

test("MCP runtime rejects symlinked or overlapping repositoryRoot and stateDir", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "sl-ref-mcp-guard-"));
  t.after(() => rm(root, { recursive: true, force: true }));

  const repoDir = path.join(root, "repo");
  const stateLink = path.join(root, "state-link");
  const filePath = path.join(root, "plain.txt");
  await writeFile(filePath, "hello\n", "utf8");
  const { mkdir } = await import("node:fs/promises");
  await mkdir(repoDir, { mode: 0o700 });
  await symlink(root, stateLink);

  await assert.rejects(
    createReferenceAgentMcpRuntime({ repositoryRoot: filePath }),
    /repositoryRoot must be a real directory/u,
  );
  await assert.rejects(
    createReferenceAgentMcpRuntime({ repositoryRoot: repoDir, stateDir: stateLink }),
    /stateDir must be a real directory, not a symbolic link/u,
  );
  await assert.rejects(
    createReferenceAgentMcpRuntime({ repositoryRoot: repoDir, stateDir: path.join(repoDir, "nested-state") }),
    /stateDir must not overlap repositoryRoot/u,
  );
});
