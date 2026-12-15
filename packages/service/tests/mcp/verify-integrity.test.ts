import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { downloadArtifacts } from "../../src/mcp/download-artifacts.js";
import { verifyBundle } from "../../src/mcp/verify-bundle.js";
import type { RunSummary } from "../../src/mcp/run-registered.js";

const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const signal = new AbortController().signal;
const limit = 256 * 1024;

async function fixture(t: TestContext, data: Record<string, Buffer>) {
  const root = await mkdtemp(path.join(tmpdir(), "sl-integrity-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const run = { runId: "run", outcome: "failed", artifacts: Object.entries(data).map(([name, bytes]) =>
    ({ name, runId: "run", artifactId: name, sizeBytes: bytes.length, mediaType: "text/plain", sha256: sha(bytes) })),
  } as RunSummary;
  const offsets: number[] = [];
  const read = async (_: string, args: Record<string, unknown>) => {
    assert.equal(args.limit, limit);
    const offset = Number(args.offset);
    offsets.push(offset);
    const bytes = data[String(args.artifactId)]!;
    return { found: true, artifact: run.artifacts.find(item => item.name === args.artifactId),
      offset, nextOffset: offset + limit < bytes.length ? offset + limit : null,
      dataBase64: bytes.subarray(offset, offset + limit).toString("base64") };
  };
  return { root, run, offsets, read };
}

test("download verifies multiple bounded chunks, exact multiples and zero-byte files", async t => {
  const data = { large: Buffer.alloc(2 * limit + 1, 9), exact: Buffer.alloc(limit), empty: Buffer.alloc(0) };
  const { root, run, offsets, read } = await fixture(t, data);
  await downloadArtifacts(read, run, root, signal);
  assert.deepEqual(offsets, [0, limit, 2 * limit, 0, 0]);
  assert.deepEqual(await readFile(path.join(root, "large")), data.large);
});

for (const [label, change] of Object.entries({
  "bad offset": { offset: 2 }, "bad nextOffset": { nextOffset: 1 },
  "wrong size": { dataBase64: "YQ==" }, "wrong SHA": { dataBase64: "YmFk" },
  "invalid base64": { dataBase64: "YWJj!" }, "oversized": { dataBase64: Buffer.alloc(limit + 1).toString("base64") },
})) {
  test(`download rejects ${label} even on a failed Case`, async t => {
    const { root, run, read } = await fixture(t, { file: Buffer.from("abc") });
    await assert.rejects(downloadArtifacts(async (name, args) => ({ ...await read(name, args), ...change }),
      run, root, signal), /offset|nextOffset|chunk|size|SHA-256/);
  });
}

test("download rejects traversal before writing bytes", async t => {
  const { root, run, read } = await fixture(t, { "../escape": Buffer.from("abc") });
  await assert.rejects(downloadArtifacts(read, run, root, signal), /Unsafe/);
});

for (const fault of ["marker", "run", "verdict", "attachment", "disk", "none"]) {
  test(`failed Case bundle cross-checks complete.json, report identity and evidence (${fault})`, async t => {
    const report = Buffer.from(JSON.stringify({ schemaVersion: "surfaceloom.report/v3",
      status: fault === "verdict" ? "passed" : "failed",
      run: { id: fault === "run" ? "wrong" : "run" }, tests: [{ spec: { id: "case" },
        attempts: { state: "unknown", result: { status: fault === "verdict" ? "passed" : "failed",
          artifacts: fault === "attachment"
            ? [{ captureStatus: "captured", relativePath: "missing" }] : [] } } }] }));
    const views = { "report.json": report, "index.html": Buffer.from("html"), "ai-review.md": Buffer.from("md") };
    const files = Object.fromEntries(Object.entries(views).map(([key, value]) => [key, sha(value)]));
    if (fault === "marker") files["index.html"] = sha(report);
    const complete = Buffer.from(JSON.stringify({ schemaVersion: "surfaceloom.report-bundle/v2",
      report: "report.json", reportSha256: sha(report), files }));
    const { root, run, read } = await fixture(t, { ...views, "complete.json": complete });
    const downloaded = await downloadArtifacts(read, run, root, signal);
    if (fault === "disk") await writeFile(path.join(root, "index.html"), "oops");
    const verified = verifyBundle(root, downloaded, run, "case");
    if (fault === "none") await verified;
    else {
      await assert.rejects(verified, /digest|identity|verdict|attachment/);
      await assert.rejects(readFile(path.join(root, "complete.json")), { code: "ENOENT" });
    }
  });
}

for (const outcome of [null, "unknown"] as const) {
  test(`verifyBundle accepts failed report when service outcome is ${String(outcome)}`, async t => {
    const report = Buffer.from(JSON.stringify({ schemaVersion: "surfaceloom.report/v3", status: "failed",
      run: { id: "run" }, tests: [{ spec: { id: "case" },
        attempts: { state: "unknown", result: { status: "failed", artifacts: [] } } }] }));
    const views = { "report.json": report, "index.html": Buffer.from("html"), "ai-review.md": Buffer.from("md") };
    const files = Object.fromEntries(Object.entries(views).map(([key, value]) => [key, sha(value)]));
    const complete = Buffer.from(JSON.stringify({ schemaVersion: "surfaceloom.report-bundle/v2",
      report: "report.json", reportSha256: sha(report), files }));
    const { root, run, read } = await fixture(t, { ...views, "complete.json": complete });
    const downloaded = await downloadArtifacts(read, run, root, signal);
    await verifyBundle(root, downloaded, { ...run, outcome }, "case");
    assert.ok(JSON.parse(await readFile(path.join(root, "complete.json"), "utf8")).report === "report.json");
  });
}
