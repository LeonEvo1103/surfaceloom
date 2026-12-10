import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { buildThirdPartyNotices, packNpmCandidates } from "../../release/pack-npm-candidates.mjs";
import { ReleaseContractError } from "../../release/shape.mjs";

test("buildThirdPartyNotices validates every external runtime and peer dependency license", () => {
  const bytes = buildThirdPartyNotices(process.cwd());
  const parsed = JSON.parse(bytes.toString("utf8"));
  assert.equal(parsed.schemaVersion, "surfaceloom.third-party-notices/1");
  assert.equal(parsed.components.length, 6);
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
