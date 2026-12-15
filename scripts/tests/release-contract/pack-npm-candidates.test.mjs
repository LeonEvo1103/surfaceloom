import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { buildThirdPartyNotices, packNpmCandidates } from "../../release/pack-npm-candidates.mjs";
import { ReleaseContractError } from "../../release/shape.mjs";

test("buildThirdPartyNotices validates every external runtime and peer dependency license", () => {
  const bytes = buildThirdPartyNotices(process.cwd());
  const parsed = JSON.parse(bytes.toString("utf8"));
  assert.equal(parsed.schemaVersion, "surfaceloom.third-party-notices/1");
  assert.equal(parsed.components.length, 7);
  const client = parsed.components.find(item => item.name === "@modelcontextprotocol/client");
  assert.equal(client.version, "2.0.0");
  assert.equal(client.license, "MIT");
});

test("packNpmCandidates rejects output directories inside the repository and invalid semver", () => {
  assert.throws(
    () =>
      packNpmCandidates({
        repositoryRoot: process.cwd(),
        outputDirectory: path.join(process.cwd(), ".tmp-candidates"),
        releaseVersion: "0.1.0-alpha.1",
      }),
    (error) => error instanceof ReleaseContractError && error.code === "unsafeOutputDirectory",
  );
  const out = mkdtempSync(path.join(tmpdir(), "sl-pack-invalid-"));
  try {
    assert.throws(
      () =>
        packNpmCandidates({
          repositoryRoot: process.cwd(),
          outputDirectory: out,
          releaseVersion: "latest",
        }),
      (error) => error instanceof ReleaseContractError,
    );
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test("packNpmCandidates never clears a repository ancestor or a non-empty output directory", () => {
  const sandbox = mkdtempSync(path.join(tmpdir(), "sl-pack-unsafe-"));
  try {
    const repositoryRoot = path.join(sandbox, "parent", "repo");
    const sibling = path.join(sandbox, "parent", "sibling.txt");
    const occupied = path.join(sandbox, "occupied");
    mkdirSync(repositoryRoot, { recursive: true });
    mkdirSync(occupied);
    writeFileSync(path.join(repositoryRoot, "tracked.txt"), "keep\n");
    writeFileSync(sibling, "keep\n");
    writeFileSync(path.join(occupied, "existing.txt"), "keep\n");

    for (const outputDirectory of [path.join(sandbox, "parent"), sandbox, occupied]) {
      assert.throws(
        () => packNpmCandidates({ repositoryRoot, outputDirectory, releaseVersion: "0.1.0-alpha.1" }),
        (error) => error instanceof ReleaseContractError && error.code === "unsafeOutputDirectory",
      );
    }
    assert.ok(existsSync(path.join(repositoryRoot, "tracked.txt")));
    assert.ok(existsSync(sibling));
    assert.ok(existsSync(path.join(occupied, "existing.txt")));
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test("packNpmCandidates resolves symlinked aliases before the repository overlap check", (t) => {
  const sandbox = mkdtempSync(path.join(tmpdir(), "sl-pack-alias-"));
  try {
    const repositoryRoot = path.join(sandbox, "repo");
    mkdirSync(repositoryRoot);
    const alias = path.join(sandbox, "alias");
    try {
      symlinkSync(repositoryRoot, alias, "dir");
    } catch {
      t.skip("symlinks are unavailable for this user");
      return;
    }
    assert.throws(
      () =>
        packNpmCandidates({
          repositoryRoot,
          outputDirectory: path.join(alias, "not-yet-created"),
          releaseVersion: "0.1.0-alpha.1",
        }),
      (error) => error instanceof ReleaseContractError && error.code === "unsafeOutputDirectory",
    );
    assert.equal(existsSync(path.join(repositoryRoot, "not-yet-created")), false);
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});
