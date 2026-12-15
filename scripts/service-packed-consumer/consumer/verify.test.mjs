import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { createRepository } from "./contract-fixture.mjs";

test("installed CLI verifies two registered Cases with fresh snapshots and full bundles", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "sl-packed-verify-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { repository, revision } = await createRepository(root);
  const out = path.join(root, "evidence");
  const invoke = async (command, ...args) => {
    const program = `import { runSurfaceLoomMcpCli } from "@surfaceloom/service/cli";
      process.exitCode = await runSurfaceLoomMcpCli(process.argv.slice(1));`;
    const { stdout } = await promisify(execFile)(process.execPath, [
      "--input-type=module", "-e", program, command, "--module", "./verify-module.mjs",
      "--repo", repository, "--revision", "HEAD", ...args,
    ], { timeout: 30_000 });
    return stdout.trim().split("\n").map(line => JSON.parse(line));
  };
  const [doctor] = await invoke("doctor");
  assert.equal(doctor.resolvedRevision, revision);
  assert.equal(doctor.catalog.length, 2);
  const rows = await invoke("verify", "--test", "service-test:packed/first",
    "--test", "service-test:packed/second", "--out", out);
  assert.equal(rows.length, 2);
  assert.notEqual(rows[0].run.snapshot.snapshotId, rows[1].run.snapshot.snapshotId);
  assert.notEqual(rows[0].run.requestId, rows[1].run.requestId);
  for (const { run, directory, verified } of rows) {
    assert.equal(verified, true);
    assert.equal(run.snapshot.resolvedRevision, revision);
    assert.equal(run.outcome, "passed");
    assert.equal(run.cleanup.status, "confirmed");
    assert.equal(run.workspaceRelease.status, "confirmed");
    const read = name => readFile(path.join(out, directory, name));
    assert.equal(JSON.parse(await read("report.json")).run.id, run.runId);
    const { files } = JSON.parse(await read("complete.json"));
    for (const name of ["report.json", "index.html", "ai-review.md"]) {
      assert.equal(createHash("sha256").update(await read(name)).digest("hex"), files[name]);
    }
  }
});
