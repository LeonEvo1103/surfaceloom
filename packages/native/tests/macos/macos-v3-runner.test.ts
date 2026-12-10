import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  defineCaseV3, defineExecutionPlan, runCaseV3, type CaseContextV3, type RunCaseV3Options,
} from "@surfaceloom/test";

import { createMacOSNativeSurfaceBackend, type MacOSNativeSurfaceBackendPort } from "../../src/macos/v3/index.js";

const fixture = fileURLToPath(new URL("../fixtures/macos-v1-scripted-host.mjs", import.meta.url));
const target = path.resolve(path.dirname(fixture), "SurfaceLoomMacOSFixture.app");

test("v3 runner drives the macOS adapter over a scripted child wire host", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "surfaceloom-macos-v3-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const spec = {
    id: "macos.v3.scripted.binding",
    locale: "zh-CN",
    platforms: ["macos"] as const,
    suite: { id: "macos.v3", name: "macOS 原生桥接" },
    name: "脚本协议宿主完成原生 AX 查询",
    intent: "验证公开 macOS v3 adapter 通过真实子进程协议执行严格 AX 查询并清理资源。",
    preconditions: [],
    acceptanceCriteria: [{ id: "found", text: "严格定位返回预期元素。" }],
    sideEffect: "writesLocal" as const,
  };
  const definition = defineCaseV3({ spec, run: async (context: CaseContextV3) => {
    const surface = context.surface("desktop");
    assert.equal(surface.kind, "native");
    if (surface.kind !== "native" || surface.platform !== "macos") throw new Error("Expected macOS surface.");
    const result = await surface.perform({ kind: "find", locator: {
      backend: "ax", identifier: "fixture.name", role: "AXTextField",
    } }) as { snapshot: { identifier: string } };
    await context.criterion("found", () => assert.equal(result.snapshot.identifier, "fixture.name"));
  } });
  const plan = defineExecutionPlan({ spec, requirements: { host: { os: ["macos"] }, surfaces: {
    desktop: { kind: "desktop", capabilities: ["ui.inspect"] },
  } }, effects: [
    { resource: "native.app.launch", operation: "execute", boundary: "local",
      securitySensitive: false, recovery: "unknown" },
    { resource: "native.ui.inspect", operation: "read", boundary: "local",
      securitySensitive: false, recovery: "notNeeded" },
  ] });
  const backend = createMacOSNativeSurfaceBackend({
    hostId: "macos-scripted",
    process: { executable: process.execPath, cwd: path.dirname(fixture), argv: [fixture, "ok"],
      closeGraceMs: 20, forceCloseMs: 500 },
    environmentCapabilities: ["app.launch", "app.terminate", "ui.inspect"],
    targets: { "fixture-app": { kind: "launch", options: { appBundlePath: target } } },
  });
  let gateReleases = 0;
  const options: RunCaseV3Options = {
    platform: "macos",
    runnerHostId: "runner-host",
    executionGate: {
      id: "macos-scripted-execution-gate",
      release: async () => { gateReleases += 1; return { status: "released" }; },
      quarantine: () => { throw new Error("Passing scripted execution must not quarantine."); },
    },
    run: { id: "macos-v3-run", title: "macOS v3 scripted binding", app: { id: "fixture-app", name: "Fixture App" },
      hosts: [{ id: "runner-host", os: "macos" }, { id: "macos-scripted", os: "macos" }] },
    surfaces: [{ kind: "native", backend, requirement: { kind: "native", surfaceId: "desktop",
      expectedHostId: "macos-scripted", platform: "macos", backend: "ax", acquisition: "launch",
      capabilities: ["ui.inspect"], target: "fixture-app", timeoutMs: 1_000 } }],
    execution: {
      plan,
      environment: { platform: "macos", host: { os: "macos" }, surfaces: {
        desktop: { kind: "desktop", capabilities: ["ui.inspect"] },
      } },
      policy: { maximumSideEffect: "writesLocal", grants: [
        { resource: "native.app.launch", operations: ["execute"], boundaries: ["local"], allowUnknownRecovery: true },
        { resource: "native.ui.inspect", operations: ["read"], boundaries: ["local"] },
      ] },
      timeoutMs: 300_000,
      cleanupTimeoutMs: 1_000,
    },
    stagingDirectory: path.join(root, "staging"),
    outputDirectory: path.join(root, "report"),
  };
  const result = await runCaseV3(definition, options);
  assert.equal(result.exitCode, 0);
  assert.equal(result.bundle.report.status, "passed");
  assert.equal(result.bundle.report.tests[0]?.attempts.state, "known");
  assert.equal(result.bundle.report.run.surfaces.state, "known");
  assert.equal(gateReleases, 1);
  await stat(path.join(root, "report", "complete.json"));
});

test("macOS v3 action deadline expires before submission and sends zero action frames", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "surfaceloom-macos-v3-deadline-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const marker = path.join(root, "wire.log");
  const spec = {
    id: "macos.v3.deadline.zero-action",
    locale: "zh-CN",
    platforms: ["macos"] as const,
    suite: { id: "macos.v3.deadline", name: "macOS 超时边界" },
    name: "定位超时后不提交原生动作",
    intent: "超出动作时限的查询不得继续发送变更请求。",
    preconditions: [],
    acceptanceCriteria: [{ id: "deadline", text: "提交前超时阻断动作发送。" }],
    sideEffect: "writesLocal" as const,
  };
  const definition = defineCaseV3({ spec, run: async (context: CaseContextV3) => {
    const surface = context.surface("desktop");
    if (surface.kind !== "native" || surface.platform !== "macos") throw new Error("Expected macOS surface.");
    await context.criterion("deadline", () => assert.rejects(surface.perform({ kind: "invoke",
      locator: { backend: "ax", identifier: "fixture.name" } }, { timeoutMs: 10 })));
  } });
  const plan = defineExecutionPlan({ spec, requirements: { host: { os: ["macos"] }, surfaces: {
    desktop: { kind: "desktop", capabilities: ["ui.invoke"] },
  } }, effects: [
    { resource: "native.app.launch", operation: "execute", boundary: "local",
      securitySensitive: false, recovery: "unknown" },
    { resource: "native.ui.invoke", operation: "write", boundary: "local",
      securitySensitive: false, recovery: "unknown" },
  ] });
  const backend = createMacOSNativeSurfaceBackend({
    hostId: "macos-scripted",
    process: { executable: process.execPath, cwd: path.dirname(fixture), argv: [fixture, "slow-find", marker],
      closeGraceMs: 20, forceCloseMs: 500 },
    environmentCapabilities: ["app.launch", "app.terminate", "ui.invoke"],
    targets: { "fixture-app": { kind: "launch", options: { appBundlePath: target } } },
  });
  const result = await runCaseV3(definition, runnerOptions(root, plan, backend, ["ui.invoke"]));
  assert.equal(result.exitCode, 1);
  await new Promise((resolve) => setTimeout(resolve, 40));
  const writes = await readFile(marker, "utf8");
  assert.doesNotMatch(writes, /element\.action/u);
  assert.match(writes, /session\.terminate/u);
});

for (const mode of ["bad-end-proof", "inherited-stdio"] as const) {
  test(`macOS ${mode} cleanup failure forces an honest red v3 verdict`, {
    skip: mode === "inherited-stdio" && process.platform === "win32"
      ? "Windows does not retain inherited pipe ownership after the child exits." : false,
  }, async (t) => {
    const root = await mkdtemp(path.join(os.tmpdir(), `surfaceloom-macos-v3-${mode}-`));
    t.after(() => rm(root, { recursive: true, force: true }));
    const spec = {
      id: `macos.v3.cleanup.${mode}`,
      locale: "zh-CN",
      platforms: ["macos"] as const,
      suite: { id: "macos.v3.cleanup", name: "macOS 清理边界" },
      name: "清理未确认时报告诚实标红",
      intent: "目标或宿主清理未确认时必须发布失败报告与完成标记。",
      preconditions: [],
      acceptanceCriteria: [{ id: "body", text: "主体查询已完成。" }],
      sideEffect: "writesLocal" as const,
    };
    const definition = defineCaseV3({ spec, run: async (context: CaseContextV3) => {
      const surface = context.surface("desktop");
      if (surface.kind !== "native" || surface.platform !== "macos") throw new Error("Expected macOS surface.");
      const found = await surface.perform({ kind: "find", locator: { backend: "ax", identifier: "fixture.name" } });
      await context.criterion("body", () => assert.ok(found));
    } });
    const plan = defineExecutionPlan({ spec, requirements: { host: { os: ["macos"] }, surfaces: {
      desktop: { kind: "desktop", capabilities: ["ui.inspect"] },
    } }, effects: [
      { resource: "native.app.launch", operation: "execute", boundary: "local",
        securitySensitive: false, recovery: "unknown" },
      { resource: "native.ui.inspect", operation: "read", boundary: "local",
        securitySensitive: false, recovery: "notNeeded" },
    ] });
    const backend = createMacOSNativeSurfaceBackend({
      hostId: "macos-scripted",
      process: { executable: process.execPath, cwd: path.dirname(fixture), argv: [fixture, mode],
        closeGraceMs: 20, forceCloseMs: 120 },
      environmentCapabilities: ["app.launch", "app.terminate", "ui.inspect"],
      targets: { "fixture-app": { kind: "launch", options: { appBundlePath: target } } },
    });
    const result = await runCaseV3(definition, runnerOptions(root, plan, backend, ["ui.inspect"]));
    assert.equal(result.exitCode, 1);
    assert.equal(result.bundle.report.status, "failed");
    const attempts = result.bundle.report.tests[0]?.attempts;
    assert.equal(attempts?.state, "known");
    if (attempts?.state === "known") {
      const cleanup = attempts.items[0]?.result.steps.find((step) => step.id.startsWith("kernel.fixtureTeardown."));
      assert.equal(cleanup?.status, "failed");
      assert.match(cleanup?.diagnostic ?? "", /"tainted":true/u);
    }
    await stat(path.join(root, "report", "complete.json"));
  });
}

test("workingDirectory on macOS launch is rejected before host spawn", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "surfaceloom-macos-v3-config-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const marker = path.join(root, "spawn.log");
  assert.throws(() => createMacOSNativeSurfaceBackend({
    hostId: "macos-scripted",
    process: { executable: process.execPath, cwd: path.dirname(fixture), argv: [fixture, "startup-marker", marker] },
    targets: { app: { kind: "launch", options: { appBundlePath: target, workingDirectory: root } } },
  }), /workingDirectory/u);
  await assert.rejects(readFile(marker, "utf8"), (error: NodeJS.ErrnoException) => error.code === "ENOENT");
});

function runnerOptions(root: string, plan: ReturnType<typeof defineExecutionPlan>,
  backend: MacOSNativeSurfaceBackendPort, capabilities: readonly string[]): RunCaseV3Options {
  return {
    platform: "macos",
    runnerHostId: "runner-host",
    run: { id: "macos-v3-deadline", title: "macOS v3 deadline", app: { id: "fixture-app", name: "Fixture App" },
      hosts: [{ id: "runner-host", os: "macos" }, { id: "macos-scripted", os: "macos" }] },
    surfaces: [{ kind: "native", backend, requirement: { kind: "native", surfaceId: "desktop",
      expectedHostId: "macos-scripted", platform: "macos", backend: "ax", acquisition: "launch",
      capabilities, target: "fixture-app", timeoutMs: 1_000 } }],
    execution: {
      plan,
      environment: { platform: "macos", host: { os: "macos" }, surfaces: {
        desktop: { kind: "desktop", capabilities },
      } },
      policy: { maximumSideEffect: "writesLocal", grants: [
        { resource: "native.app.launch", operations: ["execute"], boundaries: ["local"], allowUnknownRecovery: true },
        { resource: "native.ui.inspect", operations: ["read"], boundaries: ["local"] },
        { resource: "native.ui.invoke", operations: ["write"], boundaries: ["local"], allowUnknownRecovery: true },
      ] },
      timeoutMs: 300_000,
      cleanupTimeoutMs: 1_000,
    },
    stagingDirectory: path.join(root, "staging"),
    outputDirectory: path.join(root, "report"),
  };
}
