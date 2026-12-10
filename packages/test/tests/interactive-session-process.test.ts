import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import test from "node:test";
import {
  currentProcessCreationMarker, observeProcessIdentity, processIdentityRuntime, provesPidReuse,
  type ProcessIdentityObservation, type ProcessIdentityRuntime, type ProcessProbeChild,
  type ProcessProbeEnvironment,
} from "../src/interactive-session-process.js";

class FakeProbeChild extends EventEmitter implements ProcessProbeChild {
  readonly stdout = Object.assign(new EventEmitter(), { setEncoding: () => undefined });
  kills = 0;
  constructor(readonly command: string, readonly args: readonly string[],
    readonly env: ProcessProbeEnvironment | undefined) { super(); }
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
    spawn: (command, args, env) => {
      const child = new FakeProbeChild(command, args, env);
      children.push(child);
      return child;
    },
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
  assert.equal(child.env, undefined, "the Windows probe keeps inheriting this process's environment");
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

test("Windows probe rejects non-numeric output and invalid PIDs without spawning", async () => {
  const { runtime, children } = fakeRuntime("win32");
  assert.deepEqual(await observeProcessIdentity(-5, runtime), { status: "unknown" });
  assert.deepEqual(await observeProcessIdentity(Number.NaN, runtime), { status: "unknown" });
  assert.equal(children.length, 0);

  const probe = observeProcessIdentity(4242, runtime);
  children[0]!.answer("unexpected warning text\r\n");
  assert.deepEqual(await probe, { status: "unknown" });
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

test("macOS probe gives ps a complete fixed environment and keeps its C-locale UTC answer", async () => {
  const { runtime, children } = fakeRuntime("darwin");
  const observation = observeProcessIdentity(4242, runtime);
  const child = children[0]!;
  assert.equal(child.command, "/bin/ps");
  assert.deepEqual(child.args, ["-p", "4242", "-o", "lstart="]);
  assert.deepEqual(child.env, { LC_ALL: "C", TZ: "UTC0" },
    "ps must not inherit this process's time zone or locale");
  child.answer("Sun Nov 29 18:37:46 2026    \n");
  assert.deepEqual(await observation,
    { status: "present", creationMarker: "darwin-utc:Sun Nov 29 18:37:46 2026" });
});

test("macOS probe treats a start time in any other form as unknown, never as a marker", async () => {
  const cases: readonly { readonly output: string; readonly expected: ProcessIdentityObservation }[] = [
    { output: "Sun Mar  1 09:05:07 2026\n",
      expected: { status: "present", creationMarker: "darwin-utc:Sun Mar  1 09:05:07 2026" } },
    // What ps prints for the same field under zh_CN.UTF-8 and de_DE.UTF-8.
    { output: "\u4e00 11\u6708/30 03:37:46 2026  \n", expected: { status: "unknown" } },
    { output: "So. 29 Nov. 19:09:42 2026   \n", expected: { status: "unknown" } },
    { output: "Sun Nov 29 18:37:46 2026 +0000\n", expected: { status: "unknown" } },
    { output: "started Sun Nov 29 18:37:46 2026\n", expected: { status: "unknown" } },
  ];
  for (const { output, expected } of cases) {
    const { runtime, children } = fakeRuntime("darwin");
    const observation = observeProcessIdentity(4242, runtime);
    children[0]!.answer(output);
    assert.deepEqual(await observation, expected, JSON.stringify(output));
  }
});

test("only markers of one scheme can prove PID reuse", () => {
  const observed = "darwin-utc:Sun Nov 29 18:37:46 2026";
  assert.equal(provesPidReuse("darwin-utc:Sun Nov 29 18:37:45 2026", observed), true,
    "same scheme, another start");
  assert.equal(provesPidReuse("linux:boot-a:12345", "linux:boot-b:12345"), true);
  assert.equal(provesPidReuse(observed, observed), false, "the same process");
  for (const recorded of [
    "darwin:Mon Nov 30 03:37:46 2026", // an earlier macOS build, in its own zone and locale
    "linux:boot-fixture:12345", "darwin-utc-2:Sun Nov 29 18:37:46 2026", "1795977466",
  ]) {
    assert.equal(provesPidReuse(recorded, observed), false, recorded);
  }
  // An observed marker that names no scheme proves nothing either.
  assert.equal(provesPidReuse("1795977465", "1795977466"), false);
  assert.equal(provesPidReuse(":1795977465", ":1795977466"), false);
});

test("the default runtime starts a probe child with the given environment instead of this process's", async (t) => {
  const coverage = await mkdtemp(path.join(tmpdir(), "surfaceloom-probe-environment-"));
  const saved = { NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE, PROBE_SENTINEL: process.env.PROBE_SENTINEL };
  t.after(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    await rm(coverage, { recursive: true, force: true });
  });
  // Node adds NODE_V8_COVERAGE to the environment object a spawn is given, so a frozen one must be
  // copied before it is handed over.
  process.env.NODE_V8_COVERAGE = coverage;
  process.env.PROBE_SENTINEL = "inherited";
  const childEnvironment = (environment?: ProcessProbeEnvironment): Promise<Record<string, string>> =>
    new Promise((resolve, reject) => {
      const child = processIdentityRuntime.spawn(process.execPath,
        ["-e", "process.stdout.write(JSON.stringify(process.env))"], environment);
      let output = "";
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk) => { output += chunk; });
      child.once("error", reject);
      child.once("close", () => {
        try { resolve(JSON.parse(output) as Record<string, string>); } catch (error) { reject(error); }
      });
    });
  const isolated = await childEnvironment(Object.freeze({ PROBE_FIXTURE: "given" }));
  assert.equal(isolated.PROBE_FIXTURE, "given");
  assert.equal(isolated.PROBE_SENTINEL, undefined, "this process's environment must not reach the child");
  assert.equal((await childEnvironment()).PROBE_SENTINEL, "inherited");
});
