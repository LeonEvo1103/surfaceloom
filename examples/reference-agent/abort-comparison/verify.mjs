import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { defineCaseSpec } from "@surfaceloom/core";
import { caseSpec, matrix } from "./cases.mjs";
import { nativeAttempt } from "./native.mjs";
import { slAttempt } from "./sl-runner.mjs";

const root = import.meta.dirname;
const base = path.join(root, "artifacts");
await mkdir(base, { recursive: true });
const out = await mkdtemp(path.join(base, "run-"));
console.log("Evidence", path.relative(process.cwd(), out));
const rows = [];
for (const [variant, step, receipt] of matrix) {
  const ui = await nativeAttempt(variant, true);
  const native = await nativeAttempt(variant, false);
  const sl = await slAttempt(variant, path.join(out, variant));
  await writeFile(
    path.join(out, variant + ".json"),
    JSON.stringify(
      {
        ui: { spec: defineCaseSpec(caseSpec(variant, true)), ...ui },
        native: { spec: defineCaseSpec(caseSpec(variant)), ...native },
      },
      null,
      2,
    ),
  );
  assert.deepEqual(ui.checks, ["pass"], variant);
  assert.deepEqual(native.checks, ["pass", step, receipt], variant);
  assert.deepEqual(sl, ["pass", step, receipt], variant);
  rows.push({
    variant,
    "G0 idle": ui.checks[0],
    "G1 step": native.checks[1],
    "G1 delivery": native.checks[2],
    "G2 step": sl[1],
    "G2 delivery": sl[2],
  });
}
console.table(rows);

// Nonblank, non-comment physical lines. Every local module must have a category.
const groups = {
  "shared product fixture + UI": ["fixture.mjs"],
  "shared CaseSpec + matrix": ["cases.mjs"],
  "G0/G1 runner + adapter": ["native.mjs"],
  "G0/G1 reusable HTTP harness": ["native-inbox.mjs"],
  "G1 assertions": ["native-checks.mjs"],
  "G2 runner + adapter": ["sl-runner.mjs"],
  "G2 assertions + binding": ["sl-checks.mjs"],
  "comparison driver": ["verify.mjs"],
};
const files = (await readdir(root)).filter((name) => name.endsWith(".mjs"));
assert.deepEqual(Object.values(groups).flat().sort(), files.sort());
const breakdown = [];
for (const [category, names] of Object.entries(groups)) {
  let loc = 0;
  for (const name of names) {
    const lines = (await readFile(path.join(root, name), "utf8")).split("\n");
    loc += lines.filter((line) => line.trim() && !line.trimStart().startsWith("//")).length;
  }
  breakdown.push({ category, loc, files: names.join(", ") });
}
console.table(breakdown);
await writeFile(path.join(out, "matrix.json"), JSON.stringify({ rows, breakdown }, null, 2));
