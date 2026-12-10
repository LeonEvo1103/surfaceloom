import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import type { MacOSAxLocator, MacOSControllerOptions } from "../../src/macos/contracts.js";
import { MacOSNativeController } from "../../src/macos/controller.js";
import { MacOSNativeError } from "../../src/macos/error.js";

const fixture = fileURLToPath(new URL("../fixtures/macos-v1-scripted-host.mjs", import.meta.url));
const cwd = path.dirname(fixture);
const target = path.resolve(cwd, "SurfaceLoomMacOSFixture.app");
const field: MacOSAxLocator = Object.freeze({ identifier: "fixture.name", role: "AXTextField" });

test("scripted macOS v1 controller preserves identities, checked actions, receipts, and idempotent terminate",
  async (t) => {
    const controller = controllerFor("ok");
    t.after(() => controller.close());
    const operation = Object.freeze({ timeoutMs: 30_000 });
    const connected = await controller.connect(operation.timeoutMs);
    assert.equal(connected.logicalHostId, "macos.scripted");
    assert.equal(connected.host.hostInstanceId, "macos-scripted-host");
    assert.notEqual(connected.childIdentity, connected.host.hostInstanceId);
    assert.ok(connected.effectiveCapabilities.includes("ui.invoke"));

    const session = await controller.launch({ appBundlePath: target, timeoutMs: operation.timeoutMs });
    assert.equal(session.targetIdentity, "macos-process:4242");
    const found = await session.find(field, operation);
    assert.equal(found.value.snapshot.identifier, "fixture.name");
    assert.equal((await session.get(found.value.handle, operation)).value.processId, 4242);
    assert.equal((await session.invoke(field, operation)).operation?.outcome, "executed");
    assert.equal((await session.setValue(field, "updated", operation)).operation?.outcome, "executed");
    await assert.rejects(session.lifecyclePort.quit(operation), (error: unknown) =>
      error instanceof MacOSNativeError && error.code === "capabilityMismatch");
    const first = await session.lifecyclePort.terminate(operation);
    const second = await session.lifecyclePort.terminate(operation);
    assert.deepEqual(first, second);
    assert.equal(session.removed, true);
    assert.deepEqual(await session.cleanupPort.release(operation), {
      kind: "sessionRelease",
      hostInstanceId: "macos-scripted-host",
      sessionId: "macos-scripted-session",
    });
    assert.equal((await controller.close()).status, "exited");
  });

test("borrowed macOS attach verifies PID and never exposes destructive lifecycle", async () => {
  const controller = controllerFor("ok");
  await controller.connect();
  const session = await controller.attach({ processId: 4242, timeoutMs: 2_000 });
  assert.equal(session.ownership, "borrowed");
  assert.equal((await session.cleanupPort.release()).kind, "sessionRelease");
  await controller.close();

  const mismatch = controllerFor("wrong-pid");
  await mismatch.connect();
  await assert.rejects(mismatch.attach({ processId: 4242, timeoutMs: 2_000 }), (error: unknown) =>
    error instanceof MacOSNativeError && error.operationOutcome === "unknown");
  const recovered = await mismatch.reconcileLate("attach", 10);
  assert.equal(recovered?.targetIdentity, "macos-session:macos-scripted-session");
  await recovered?.cleanupPort.release();
  await mismatch.close();
});

test("unknown remote macOS action retains its exact operation receipt", async () => {
  const controller = controllerFor("unknown-action");
  await controller.connect();
  const session = await controller.launch({ appBundlePath: target, timeoutMs: 2_000 });
  await assert.rejects(session.invoke(field), (error: unknown) => {
    assert.ok(error instanceof MacOSNativeError);
    assert.equal(error.operationOutcome, "unknown");
    assert.equal(error.operationReceipt?.outcome, "unknown");
    assert.match(error.operationReceipt?.operationId ?? "", /^macos-action-/u);
    return true;
  });
  await session.lifecyclePort.terminate();
  await controller.close();
});

test("unknown macOS target terminate is terminal and cleanup never replays it", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "surfaceloom-macos-end-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const marker = path.join(root, "wire.log");
  const controller = controllerFor("unknown-end", marker);
  await controller.connect();
  const session = await controller.launch({ appBundlePath: target, timeoutMs: 2_000 });
  for (const action of [() => session.lifecyclePort.terminate(), () => session.cleanupPort.targetExit()]) {
    await assert.rejects(action(), (error: unknown) =>
      error instanceof MacOSNativeError && error.operationOutcome === "unknown"
      && error.operationReceipt?.operationId.startsWith("macos-terminate-") === true);
  }
  const writes = (await readFile(marker, "utf8")).trim().split("\n");
  assert.deepEqual(writes, ["session.terminate"]);
  await controller.close();
});

for (const mode of ["bad-end-stopped", "bad-end-pid"] as const) {
  test(`${mode} cannot satisfy macOS target cleanup identity`, async () => {
    const controller = controllerFor(mode);
    await controller.connect();
    const session = await controller.launch({ appBundlePath: target, timeoutMs: 2_000 });
    await assert.rejects(session.lifecyclePort.terminate(), (error: unknown) =>
      error instanceof MacOSNativeError && error.operationOutcome === "executed");
    await controller.close();
  });
}

test("late macOS acquisition is reconciled once and remains cleanup-addressable", async () => {
  const controller = controllerFor("late-acquisition");
  await controller.connect();
  await assert.rejects(controller.launch({ appBundlePath: target, timeoutMs: 5 }), (error: unknown) =>
    error instanceof MacOSNativeError && error.operationOutcome === "unknown");
  const late = await controller.reconcileLate("launch", 100);
  assert.equal(late?.ownership, "owned");
  assert.equal(late?.acquisitionReceipt.outcome, "executed");
  await late?.cleanupPort.targetExit();
  await controller.close();
});

for (const mode of ["wrong-platform", "wrong-version", "mismatched-host-id"] as const) {
  test(`${mode} macOS handshake fails closed and closes its child`, async () => {
    const controller = controllerFor(mode);
    await assert.rejects(controller.connect(1_000));
    const exit = await controller.close();
    assert.notEqual(exit.status, "unconfirmed");
  });
}

function controllerFor(mode: string, marker?: string): MacOSNativeController {
  const options: MacOSControllerOptions = {
    hostId: "macos.scripted",
    process: {
      executable: process.execPath,
      cwd,
      argv: [fixture, mode, ...(marker === undefined ? [] : [marker])],
      closeGraceMs: 20,
      forceCloseMs: 500,
      startupTimeoutMs: 500,
    },
    environmentCapabilities: ["app.launch", "app.attach", "app.terminate", "ui.inspect", "ui.invoke", "ui.set-value"],
  };
  return new MacOSNativeController(options);
}
