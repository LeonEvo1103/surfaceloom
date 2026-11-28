import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import process from "node:process";
import test from "node:test";
import {
  currentProcessCreationMarker, observeProcessIdentity, type ProcessIdentityRuntime, type ProcessProbeChild,
} from "../src/interactive-session-process.js";

class FakeProbeChild extends EventEmitter implements ProcessProbeChild {
  readonly stdout = Object.assign(new EventEmitter(), { setEncoding: () => undefined });
  kills = 0;
  constructor(readonly command: string, readonly args: readonly string[]) { super(); }
  kill(): boolean { this.kills += 1; return true; }
  answer(text: string): void {
    this.stdout.emit("data", text);
    this.emit("close", 0);
  }
}

/** Virtual time: callbacks fire only from advance(), never on their own. */
function fakeRuntime(platform: NodeJS.Platform, readFile: ProcessIdentityRuntime["readFile"] = async () => {
  throw new Error("readFile is not expected on this platform");
}) {
  let now = 0;
  const timers: { due: number; callback: () => void; cancelled: boolean }[] = [];
  const children: FakeProbeChild[] = [];
  const runtime: ProcessIdentityRuntime = {
    platform, readFile,
    spawn: (command, args) => { const child = new FakeProbeChild(command, args); children.push(child); return child; },
    schedule: (callback, delayMs) => {
      const timer = { due: now + delayMs, callback, cancelled: false };
      timers.push(timer);
      return () => { timer.cancelled = true; };
    },
  };
  const advance = (ms: number): void => {
    now += ms;
    for (const timer of timers) {
      if (!timer.cancelled && timer.due <= now) { timer.cancelled = true; timer.callback(); }
    }
  };
  return { runtime, children, advance };
}

async function isPending(promise: Promise<unknown>): Promise<boolean> {
  let settled = false;
  void promise.then(() => { settled = true; });
  await new Promise((resolve) => { setImmediate(resolve); });
  return !settled;
}

test("Windows own-process probe waits through a cold PowerShell start and accepts the answer", async () => {
  const { runtime, children, advance } = fakeRuntime("win32");
  const marker = currentProcessCreationMarker(runtime);
  advance(8_000);
  assert.equal(await isPending(marker), true, "a cold start inside the budget must not be abandoned");
  const child = children[0]!;
  assert.equal(child.command, "powershell.exe");
  assert.match(child.args.at(-1)!, new RegExp(`Get-Process -Id ${process.pid} `, "u"));
  child.answer("638700000000000000\r\n");
  assert.equal(await marker, "win32:638700000000000000");
  advance(60_000);
  assert.equal(child.kills, 0, "the budget timer must be cancelled once the probe has answered");
});

test("Windows own-process probe that never answers yields null at 15 s and is killed once", async () => {
  const { runtime, children, advance } = fakeRuntime("win32");
  const marker = currentProcessCreationMarker(runtime);
  advance(14_999);
  assert.equal(await isPending(marker), true);
  assert.equal(children[0]!.kills, 0);
  advance(1);
  assert.equal(await marker, null);
  assert.equal(children[0]!.kills, 1);
});

test("other-process probes and non-Windows own probes keep the regular 2 s budget", async () => {
  const cases = [
    { platform: "win32" as const, command: "powershell.exe",
      probe: (runtime: ProcessIdentityRuntime) => observeProcessIdentity(4242, runtime),
      pid: 4242, abandoned: { status: "unknown" } },
    { platform: "darwin" as const, command: "/bin/ps",
      probe: (runtime: ProcessIdentityRuntime) => currentProcessCreationMarker(runtime),
      pid: process.pid, abandoned: null },
  ];
  for (const { platform, command, probe, pid, abandoned } of cases) {
    const { runtime, children, advance } = fakeRuntime(platform);
    const result = probe(runtime);
    assert.equal(children[0]!.command, command);
    assert.ok(children[0]!.args.some((arg) => arg.includes(String(pid))), `${platform} probes pid ${pid}`);
    advance(1_999);
    assert.equal(await isPending(result), true, platform);
    advance(1);
    assert.equal(await isPending(result), false, `${platform} probe must be abandoned at 2 s`);
    assert.deepEqual(await result, abandoned, platform);
    assert.equal(children[0]!.kills, 1, platform);
  }
});

test("an injected Linux runtime supplies the process identity", async () => {
  const reads: string[] = [];
  const fields = ["S", ...Array.from({ length: 18 }, () => "0"), "12345"];
  const { runtime, children } = fakeRuntime("linux", async (path) => {
    reads.push(path);
    return path.endsWith("/stat") ? `42 (fixture) ${fields.join(" ")}\n` : "boot-fixture\n";
  });
  assert.deepEqual(await observeProcessIdentity(42, runtime),
    { status: "present", creationMarker: "linux:boot-fixture:12345" });
  assert.deepEqual(reads, ["/proc/42/stat", "/proc/sys/kernel/random/boot_id"]);
  assert.equal(children.length, 0);
});
