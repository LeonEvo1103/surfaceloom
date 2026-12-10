import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const runnerScript = path.join(root, "scripts", "run-live-conformance.mjs");
const v3CaseScript = path.join(root, "scripts", "live-v3-case.mjs");
const shellScript = path.join(root, "scripts", "live-conformance.sh");

test("live conformance scripts parse cleanly and never request or mutate TCC", async () => {
  await run(process.execPath, ["--check", runnerScript]);
  await run(process.execPath, ["--check", v3CaseScript]);
  const runnerSource = `${await readFile(runnerScript, "utf8")}\n${await readFile(v3CaseScript, "utf8")}`;
  const shellSource = await readFile(shellScript, "utf8");
  assert.doesNotMatch(runnerSource, /tccutil|AXIsProcessTrustedWithOptions.*true/u);
  assert.doesNotMatch(shellSource, /tccutil/u);
  assert.match(runnerSource, /accessibility_permission_denied/u);
  assert.match(runnerSource, /acquireInteractiveSessionLease/u);
  assert.match(runnerSource, /runCaseV3/u);
});
