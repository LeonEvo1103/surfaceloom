import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

export async function runMacOSV3LiveCase({
  acquireInteractiveSessionLease,
  createMacOSNativeSurfaceBackend,
  defineCaseV3,
  defineExecutionPlan,
  runCaseV3,
  leaseDir,
  hostProcess,
  appBundlePath,
  stagingDirectory,
  outputDirectory,
}) {
  const spec = {
    id: "macos.fixture.v3.live",
    locale: "zh-CN",
    platforms: ["macos"],
    suite: { id: "macos.fixture.v3", name: "macOS 原生桌面实机验收" },
    name: "通过 TypeScript v3 内核操作真实 AppKit 窗口并生成报告",
    intent: "验证 runCaseV3 经公开 macOS v3 surface 后端驱动真实 AppKit AX 控件并确认资源清理与报告摘要。",
    preconditions: [{ id: "tcc-trusted", text: "当前交互式桌面宿主已由用户显式授予 macOS 辅助功能权限。" }],
    acceptanceCriteria: [
      { id: "invoke", text: "点击触发按钮后计数精确加一。" },
      { id: "mirror", text: "写入文本后镜像框同步回读一致。" },
    ],
    sideEffect: "writesLocal",
  };
  const definition = defineCaseV3({
    spec,
    run: async (context) => {
      const desktop = context.surface("desktop");
      await desktop.perform({ kind: "invoke", locator: { backend: "ax", identifier: "surfaceloom.fixture.invoke" } });
      const count = await desktop.perform({
        kind: "find",
        locator: { backend: "ax", identifier: "surfaceloom.fixture.invoke-count" },
      });
      await context.criterion("invoke", () => assert.equal(count.snapshot.value, "1"));

      await desktop.perform({
        kind: "setValue",
        locator: { backend: "ax", identifier: "surfaceloom.fixture.value-input" },
        value: "SurfaceLoom v3 live ✓",
      });
      const mirror = await desktop.perform({
        kind: "find",
        locator: { backend: "ax", identifier: "surfaceloom.fixture.value-mirror" },
      });
      await context.criterion("mirror", () => assert.equal(mirror.snapshot.value, "SurfaceLoom v3 live ✓"));
    },
  });
  const capabilities = ["ui.inspect", "ui.invoke", "ui.set-value"];
  const plan = defineExecutionPlan({
    spec,
    requirements: { host: { os: ["macos"] }, surfaces: { desktop: { kind: "desktop", capabilities } } },
    effects: [
      { resource: "native.app.launch", operation: "execute", boundary: "local", securitySensitive: false, recovery: "unknown" },
      { resource: "native.ui.inspect", operation: "read", boundary: "local", securitySensitive: false, recovery: "notNeeded" },
      { resource: "native.ui.invoke", operation: "write", boundary: "local", securitySensitive: false, recovery: "unknown" },
      { resource: "native.ui.set-value", operation: "write", boundary: "local", securitySensitive: false, recovery: "unknown" },
    ],
  });
  const backend = createMacOSNativeSurfaceBackend({
    hostId: "macos-live-host",
    process: hostProcess,
    targets: { "macos-fixture": { kind: "launch", options: { appBundlePath } } },
  });
  const v3GateLease = await acquireInteractiveSessionLease({
    directory: leaseDir,
    name: "macos-v3-execution-gate",
    timeoutMs: 5_000,
    retryIntervalMs: 25,
  });
  let gateReleaseCount = 0;
  const result = await runCaseV3(definition, {
    platform: "macos",
    runnerHostId: "runner-host",
    executionGate: {
      id: "macos-live-v3-execution-gate",
      release: async () => {
        const receipt = await v3GateLease.release();
        gateReleaseCount += 1;
        return receipt;
      },
      quarantine: async (reason) => {
        throw new Error(`macOS v3 live execution gate quarantined: ${reason}`);
      },
    },
    run: {
      id: "macos-live-v3-run",
      title: "macOS live AppKit AX conformance",
      app: { id: "macos-fixture", name: "SurfaceLoom AX Fixture" },
      hosts: [{ id: "runner-host", os: "macos" }, { id: "macos-live-host", os: "macos" }],
    },
    surfaces: [{
      kind: "native",
      backend,
      requirement: {
        kind: "native",
        surfaceId: "desktop",
        expectedHostId: "macos-live-host",
        platform: "macos",
        backend: "ax",
        acquisition: "launch",
        capabilities,
        target: "macos-fixture",
        timeoutMs: 10_000,
      },
    }],
    execution: {
      plan,
      environment: { platform: "macos", host: { os: "macos" }, surfaces: { desktop: { kind: "desktop", capabilities } } },
      policy: {
        maximumSideEffect: "writesLocal",
        grants: [
          { resource: "native.app.launch", operations: ["execute"], boundaries: ["local"], allowUnknownRecovery: true },
          { resource: "native.ui.inspect", operations: ["read"], boundaries: ["local"] },
          { resource: "native.ui.invoke", operations: ["write"], boundaries: ["local"], allowUnknownRecovery: true },
          { resource: "native.ui.set-value", operations: ["write"], boundaries: ["local"], allowUnknownRecovery: true },
        ],
      },
      timeoutMs: 30_000,
      cleanupTimeoutMs: 5_000,
    },
    stagingDirectory,
    outputDirectory,
  });
  assert.equal(result.exitCode, 0);
  assert.equal(result.bundle.report.status, "passed");
  assert.equal(gateReleaseCount, 1);
  const complete = JSON.parse(await readFile(path.join(outputDirectory, "complete.json"), "utf8"));
  for (const file of ["report.json", "index.html", "ai-review.md"]) {
    const bytes = await readFile(path.join(outputDirectory, file));
    assert.equal(complete.files[file], createHash("sha256").update(bytes).digest("hex"));
  }
  return { id: spec.id, status: "passed", reportSha256: complete.reportSha256 };
}
