import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { createV3Service } from "../../src/cli/index.js";
import { entry, repository } from "./verify-fixture.js";

const bin = fileURLToPath(new URL("../../dist/cli/bin.js", import.meta.url));
const ids = ["service-test:fixture/first", "service-test:fixture/second"];
async function fixture(t: TestContext, mode = "normal") {
  const source = await repository(t);
  const module = path.join(source.root, "service.mjs");
  const out = path.join(source.root, "out");
  await writeFile(module, `
    import { createV3Service } from "${new URL("../../dist/cli/index.js", import.meta.url).href}";
    import { entry } from "${new URL("./verify-fixture.ts", import.meta.url).href}";
    export async function createService(options) {
      const mode = "${mode}";
      const first = entry("${ids[0]}", {
        failCase: mode === "fail", failCleanup: mode === "unclean", waitForCancellation: mode === "interrupt",
        onRunStarted: () => process.emit("SIGINT")
      });
      if (mode === "sensitive") first.definition = { ...first.definition,
        spec: { ...first.definition.spec, sideEffect: "externalEffect" } };
      const runtime = await createV3Service(options, mode === "empty" ? [] : [first, entry("${ids[1]}")]);
      if (mode === "corrupt") {
        const read = runtime.service.artifact.bind(runtime.service);
        runtime.service.artifact = async (...args) => ({ ...await read(...args), offset: 1 });
      }
      return runtime;
    }
  `);
  const invoke = (command: string, ...extra: string[]) => spawnSync(process.execPath, [
    "--import", import.meta.resolve("tsx"), bin, command, "--module", module,
    "--repo", source.repo, "--revision", "HEAD", ...extra,
  ], { encoding: "utf8", timeout: 25_000 });
  const verify = (...extra: string[]) => invoke("verify", "--out", out, "--test", ids[0]!, ...extra);
  return { ...source, invoke, verify, out };
}

test("v3 service derives catalog facts, validates registrations and shares path guards", async t => {
  const { repo } = await repository(t);
  const first = entry();
  const runtime = await createV3Service({ repositoryRoot: repo }, [first]);
  t.after(runtime.close);
  const [definition] = runtime.service.catalog();
  assert.equal(definition!.title, first.definition.spec.name);
  assert.equal(definition!.description, first.definition.spec.intent);
  assert.equal(definition!.caseSpecs[0]!.id, first.definition.spec.id);
  assert.equal(definition!.effect, first.definition.spec.sideEffect);
  await assert.rejects(createV3Service({}, [first, first]), /Duplicate/);
  await assert.rejects(createV3Service({ repositoryRoot: repo, stateDir: repo }, [first]), /overlap/);
});

test("closing the default runtime aborts pending preparation before removing state", async t => {
  const { repo } = await repository(t);
  const runtime = await createV3Service({ repositoryRoot: repo }, [entry()]);
  const { operationId } = runtime.service.prepare("repository", "HEAD");
  await runtime.close();
  assert.equal(runtime.service.operation(operationId)?.status, "failed");
  assert.equal(runtime.service.operation(operationId)?.error?.code, "aborted");
});

test("doctor reports dirty worktrees and tracked symlinks at the requested commit", async t => {
  const { root, repo, git, invoke, verify } = await fixture(t);
  const state = path.join(root, "state");
  assert.equal(invoke("doctor", "--state-dir", state).status, 0);
  assert.equal(existsSync(state), false);
  const overlap = invoke("doctor", "--state-dir", repo);
  assert.match(overlap.stderr, /overlap/);
  assert.equal(JSON.parse(overlap.stdout).stateDirOverlap, true);
  await writeFile(path.join(repo, "dirty"), "dirty");
  assert.match(invoke("doctor").stdout, /DIRTY_WORKTREE/);
  // Record a real mode 120000 without requiring Windows symlink privileges.
  git("update-index", "--add", "--cacheinfo", "120000", git("rev-parse", "HEAD:fixture"), "link");
  git("commit", "-qm", "link");
  const unsafe = invoke("doctor");
  assert.equal(unsafe.status, 2);
  assert.deepEqual(JSON.parse(unsafe.stdout).trackedSymlinks, ["link"]);
  assert.match(unsafe.stdout, /SNAPSHOT_UNSAFE.*separate, committed suite repository/);
  assert.match(verify().stderr, /SNAPSHOT_UNSAFE/);
});

test("doctor rejects empty catalogs and verify preflights all IDs and acknowledgements", async t => {
  const empty = await fixture(t, "empty");
  assert.match(empty.invoke("doctor").stdout, /Catalog is empty/);
  const { invoke, verify, out } = await fixture(t, "sensitive");
  assert.deepEqual(JSON.parse(invoke("doctor").stdout).requiredAcks, ["externalEffect"]);
  assert.match(verify().stderr, /--ack externalEffect/);
  assert.match(verify("--ack", "externalEffect", "--test", "missing").stderr, /Unknown testId/);
  assert.equal(existsSync(out), false);
});

test("verify rejects --out overlapping --repo with exit code 2 before starting any Case", async t => {
  const { invoke, repo, root } = await fixture(t, "normal");
  const linkType = process.platform === "win32" ? "junction" : "dir";
  const repoAlias = path.join(root, "repo-alias");
  await symlink(repo, repoAlias, linkType);
  for (const overlap of [repo, path.join(repo, "nested", "evidence"), path.join(repoAlias, "nested")]) {
    const res = invoke("verify", "--test", ids[0]!, "--test", ids[1]!, "--out", overlap);
    assert.equal(res.status, 2, res.stderr);
    assert.match(res.stderr, /out must not overlap the repository/);
    assert.equal(res.stdout.trim(), "");
  }
  assert.equal(existsSync(path.join(repo, "nested")), false);
  const safeReal = path.join(root, "safe-parent");
  await mkdir(safeReal, { mode: 0o700 });
  const safeAlias = path.join(root, "safe-alias");
  await symlink(safeReal, safeAlias, linkType);
  const ok = invoke("verify", "--test", ids[0]!, "--out", path.join(safeAlias, "new-out"));
  assert.equal(ok.status, 0, ok.stderr);
});

for (const [mode, code] of [["normal", 0], ["fail", 1]] as const) {
  test(`verify serial Cases use distinct snapshots and retain evidence (${mode})`, async t => {
    const { verify, revision, out } = await fixture(t, mode);
    const result = verify("--test", ids[1]!);
    assert.equal(result.status, code, result.stderr);
    const rows = result.stdout.trim().split("\n").map(line => JSON.parse(line));
    assert.deepEqual(rows.map(row => row.run.testId), ids);
    assert.notEqual(rows[0].run.requestId, rows[1].run.requestId);
    assert.notEqual(rows[0].run.snapshot.snapshotId, rows[1].run.snapshot.snapshotId);
    for (const { directory, verified, run } of rows) {
      assert.equal(verified, true);
      assert.equal(run.snapshot.resolvedRevision, revision);
      const report = JSON.parse(await readFile(path.join(out, directory, "report.json"), "utf8"));
      assert.equal(report.run.id, run.runId);
      assert.equal(report.status, run.outcome);
      assert.ok(existsSync(path.join(out, directory, "complete.json")));
    }
  });
}

for (const mode of ["unclean", "interrupt", "corrupt"]) {
  test(`verify exits 2 on ${mode}`, async t => {
    const result = (await fixture(t, mode)).verify();
    assert.equal(result.status, 2, result.stderr);
    if (mode === "corrupt") assert.match(result.stderr, /offset mismatch/);
    if (mode === "interrupt") assert.match(result.stderr, /interrupted|abort/i);
  });
}
