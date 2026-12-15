import { createHash } from "node:crypto";
import { readFile, rename } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { type downloadArtifacts, downloadPath } from "./download-artifacts.js";
import type { RunSummary } from "./run-registered.js";

const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const marker = z.object({
  schemaVersion: z.literal("surfaceloom.report-bundle/v2"),
  report: z.literal("report.json"), reportSha256: digest,
  files: z.strictObject({ "report.json": digest, "ai-review.md": digest, "index.html": digest }),
});
const result = z.object({
  status: z.string(),
  artifacts: z.array(z.object({
    captureStatus: z.string(), relativePath: z.string().optional(),
    sizeBytes: z.number().optional(), sha256: digest.optional(),
  })),
});
const report = z.object({
  schemaVersion: z.literal("surfaceloom.report/v3"), run: z.object({ id: z.string() }), status: z.string(),
  tests: z.tuple([z.object({
    spec: z.object({ id: z.string() }),
    attempts: z.discriminatedUnion("state", [
      z.object({ state: z.literal("unknown"), result }),
      z.object({ state: z.literal("known"), finalAttemptId: z.string(),
        items: z.array(z.object({ id: z.string(), result })) }),
    ]),
  })]),
});

export async function verifyBundle(root: string, files: Awaited<ReturnType<typeof downloadArtifacts>>,
  run: RunSummary, caseSpecId: string) {
  const documents = new Map<string, unknown>();
  for (const [name, artifact] of files) {
    const bytes = await readFile(downloadPath(root, name));
    if (bytes.length !== artifact.sizeBytes || createHash("sha256").update(bytes).digest("hex") !== artifact.sha256) {
      throw new Error(`Saved artifact digest mismatch: ${name}`);
    }
    if (name === "complete.json" || name === "report.json") {
      documents.set(name, JSON.parse(bytes.toString("utf8")));
    }
  }
  if (!documents.has("complete.json")) throw new Error("Missing complete.json");
  const complete = marker.parse(documents.get("complete.json"));
  if (complete.reportSha256 !== complete.files["report.json"]
    || Object.entries(complete.files).some(([name, hash]) => files.get(name)?.sha256 !== hash)) {
    throw new Error("complete.json digest mismatch.");
  }
  const bundle = report.parse(documents.get("report.json"));
  const { spec, attempts } = bundle.tests[0];
  if (bundle.run.id !== run.runId || spec.id !== caseSpecId) throw new Error("Reporter identity mismatch.");
  const final = attempts.state === "unknown" ? attempts.result
    : attempts.items.find(item => item.id === attempts.finalAttemptId)?.result;
  if (!final) throw new Error("Reporter verdict mismatch.");
  const verdictMatches = run.outcome === "passed"
    ? bundle.status === "passed" && final.status === "passed"
    : bundle.status !== "passed" && final.status !== "passed"
      && ((run.outcome !== "skipped" && run.outcome !== "unsupported") || final.status === run.outcome);
  if (!verdictMatches) {
    throw new Error("Reporter verdict mismatch.");
  }
  const results = attempts.state === "unknown" ? [final] : attempts.items.map(item => item.result);
  for (const item of results.flatMap(value => value.artifacts)) {
    if (item.captureStatus !== "captured") continue;
    const artifact = files.get(item.relativePath ?? "");
    if (!artifact || artifact.sizeBytes !== item.sizeBytes || artifact.sha256 !== item.sha256) {
      throw new Error("Reporter attachment missing or corrupted.");
    }
  }
  await rename(downloadPath(root, "complete.json"), path.join(root, "complete.json"));
}
