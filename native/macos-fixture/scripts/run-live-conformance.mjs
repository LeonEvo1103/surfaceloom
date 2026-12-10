#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { runMacOSV3LiveCase } from "./live-v3-case.mjs";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const fixtureRoot = path.resolve(scriptDir, "..");
const repositoryRoot = path.resolve(fixtureRoot, "..", "..");

const [hostExecutable, fixtureAppPath, outputRootArg] = process.argv.slice(2);
if (process.platform !== "darwin" || !hostExecutable || !fixtureAppPath) {
  process.stderr.write("Usage on macOS: run-live-conformance.mjs <host-exe> <fixture-app> [output-dir]\n");
  process.exit(2);
}

const nativeRoot = path.join(repositoryRoot, "packages", "native", "dist");
const testRoot = path.join(repositoryRoot, "packages", "test", "dist");
const { NativeRemoteError } = await import(pathToFileURL(path.join(nativeRoot, "index.js")).href);
const { MacOSNativeController, MacOSNativeError } = await import(
  pathToFileURL(path.join(nativeRoot, "macos", "index.js")).href,
);
const { createMacOSNativeSurfaceBackend } = await import(
  pathToFileURL(path.join(nativeRoot, "macos", "v3", "index.js")).href,
);
const {
  acquireInteractiveSessionLease, defineCaseV3, defineExecutionPlan, runCaseV3,
} = await import(pathToFileURL(path.join(testRoot, "index.js")).href);

const workRoot = outputRootArg
  ? path.resolve(outputRootArg)
  : await mkdtemp(path.join(os.tmpdir(), "surfaceloom-macos-live-"));
await mkdir(workRoot, { recursive: true });
const leaseDir = path.join(workRoot, "gui-lease");
await mkdir(leaseDir, { recursive: true });

const hostProcess = Object.freeze({
  executable: path.resolve(hostExecutable),
  cwd: workRoot,
  inheritEnvAllowlist: ["PATH", "HOME", "TMPDIR", "USER", "LOGNAME", "__CF_USER_TEXT_ENCODING"],
});
const appBundlePath = path.resolve(fixtureAppPath);

const lease = await acquireInteractiveSessionLease({
  directory: leaseDir,
  name: "macos-desktop-gui",
  timeoutMs: 10_000,
  retryIntervalMs: 25,
});

const caseRecords = [];
let leaseReleased = false;

try {
  const preflight = new MacOSNativeController({ hostId: "macos.preflight", process: hostProcess });
  try {
    const connected = await preflight.connect(5_000);
    if (!connected.capabilities.accessibilityTrusted) {
      process.stderr.write(
        "FATAL: macOS Accessibility permission is not trusted for the current host identity (0 skip policy).\n",
      );
      process.exitCode = 2;
      throw new Error("accessibility_permission_denied");
    }
  } finally {
    await preflight.close();
  }

  await runControllerCase("invoke", async (session) => {
    const ready = await session.find({ identifier: "surfaceloom.fixture.lifecycle.state" });
    assert.equal(ready.value.snapshot.value, "ready");
    const count0 = await session.find({ identifier: "surfaceloom.fixture.invoke-count" });
    assert.equal(count0.value.snapshot.value, "0");
    const receipt = await session.invoke({ identifier: "surfaceloom.fixture.invoke" });
    assert.equal(receipt.operation?.outcome, "executed");
    const count1 = await session.get(count0.value.handle);
    assert.equal(count1.value.value, "1");
  });

  await runControllerCase("set-value-mirror", async (session) => {
    const mirror = await session.find({ identifier: "surfaceloom.fixture.value-mirror" });
    assert.equal(mirror.value.snapshot.value, "");
    const receipt = await session.setValue(
      { identifier: "surfaceloom.fixture.value-input" },
      "SurfaceLoom value ✓",
    );
    assert.equal(receipt.operation?.outcome, "executed");
    const inputAfter = await session.find({ identifier: "surfaceloom.fixture.value-input" });
    const mirrorAfter = await session.get(mirror.value.handle);
    assert.equal(inputAfter.value.snapshot.value, "SurfaceLoom value ✓");
    assert.equal(mirrorAfter.value.value, "SurfaceLoom value ✓");
  });

  await runControllerCase("strict-ambiguity", async (session) => {
    let remoteCode = null;
    try {
      await session.find({ role: "AXButton", title: "Ambiguous action" }, { wait: { timeoutMs: 200, pollIntervalMs: 50 } });
    } catch (error) {
      if (error instanceof MacOSNativeError && error.cause instanceof NativeRemoteError) {
        remoteCode = error.cause.wireError.code;
      } else {
        throw error;
      }
    }
    assert.equal(remoteCode, "element_ambiguous");
    const count = await session.find({ identifier: "surfaceloom.fixture.ambiguous-count" });
    assert.equal(count.value.snapshot.value, "0");
  });

  await runControllerCase("transient-tree", async (session) => {
    await session.invoke({ identifier: "surfaceloom.fixture.transient" });
    let missingCode = null;
    try {
      await session.find({ identifier: "surfaceloom.fixture.transient" }, { wait: { timeoutMs: 150, pollIntervalMs: 30 } });
    } catch (error) {
      if (error instanceof MacOSNativeError && error.cause instanceof NativeRemoteError) {
        missingCode = error.cause.wireError.code;
      } else {
        throw error;
      }
    }
    assert.equal(missingCode, "element_not_found");
    await session.invoke({ identifier: "surfaceloom.fixture.transient-restore" });
    const restored = await session.find({ identifier: "surfaceloom.fixture.transient" });
    assert.equal(restored.value.snapshot.identifier, "surfaceloom.fixture.transient");
  });

  await runControllerCase("owned-window-close", async (session, pid) => {
    const state = await session.find({ identifier: "surfaceloom.fixture.lifecycle.state" });
    assert.equal(state.value.snapshot.value, "ready");
    await session.invoke({ identifier: "surfaceloom.fixture.lifecycle.close" });
    await waitForProcessExit(pid, 5_000);
  });

  caseRecords.push(await runMacOSV3LiveCase({
    acquireInteractiveSessionLease,
    createMacOSNativeSurfaceBackend,
    defineCaseV3,
    defineExecutionPlan,
    runCaseV3,
    leaseDir,
    hostProcess,
    appBundlePath,
    stagingDirectory: path.join(workRoot, "v3-staging"),
    outputDirectory: path.join(workRoot, "v3-report"),
  }));

  const releaseReceipt = await lease.release();
  assert.equal(releaseReceipt.status, "released");
  leaseReleased = true;

  const summary = {
    schemaVersion: "surfaceloom.macos-live-conformance/1",
    platform: "macos",
    osRelease: os.release(),
    architecture: os.arch(),
    node: process.version,
    accessibilityTrusted: true,
    executedCaseCount: caseRecords.length,
    passedCaseCount: caseRecords.length,
    skippedCaseCount: 0,
    cleanupConfirmed: true,
    cases: caseRecords,
  };
  await writeFile(path.join(workRoot, "macos-live-conformance.json"), `${JSON.stringify(summary, null, 2)}\n`, "utf8");
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
} finally {
  if (leaseReleased && !outputRootArg) {
    await rm(workRoot, { recursive: true, force: true });
  }
}

async function runControllerCase(name, body) {
  const controller = new MacOSNativeController({ hostId: `macos.live.${name}`, process: hostProcess });
  try {
    await controller.connect(5_000);
    const session = await controller.launch({ appBundlePath, timeoutMs: 10_000 });
    const pid = Number(session.targetIdentity.replace("macos-process:", ""));
    assert.equal(Number.isSafeInteger(pid) && pid > 0, true);
    try {
      await body(session, pid);
    } finally {
      const targetExit = await session.cleanupPort.targetExit({ timeoutMs: 5_000 });
      assert.equal(targetExit.kind, "targetExit");
      await waitForProcessExit(pid, 2_000);
      const releaseProof = await session.cleanupPort.release({ timeoutMs: 5_000 });
      assert.equal(releaseProof.kind, "sessionRelease");
    }
    const hostProof = await controller.closeHostProof();
    assert.equal(hostProof.kind, "hostChildExit");
    caseRecords.push({ id: `macos.fixture.live.${name}`, status: "passed", targetPid: pid });
  } finally {
    await controller.close();
  }
}

async function waitForProcessExit(pid, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0);
    } catch (error) {
      if (error && error.code === "ESRCH") return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Owned fixture process ${pid} did not exit within ${timeoutMs}ms.`);
}
