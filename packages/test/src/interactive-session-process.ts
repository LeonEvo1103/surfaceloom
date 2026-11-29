import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import process from "node:process";
import { systemClock } from "./deadline-clock.js";
import type { ExecutionClock } from "./deadline-contracts.js";

export type ProcessIdentityObservation =
  | { readonly status: "absent" }
  | { readonly status: "unknown" }
  | { readonly status: "present"; readonly creationMarker: string };

export interface LinuxProcessRuntime {
  readonly readFile: (path: string) => Promise<string>;
}

const linuxRuntime: LinuxProcessRuntime = Object.freeze({
  readFile: (path: string) => readFile(path, "utf8"),
});

export async function observeLinuxProcessIdentity(pid: number,
  runtime: LinuxProcessRuntime = linuxRuntime): Promise<ProcessIdentityObservation> {
  let stat: string;
  try {
    stat = await runtime.readFile(`/proc/${pid}/stat`);
  } catch (error) {
    return errorCode(error) === "ENOENT" ? { status: "absent" } : { status: "unknown" };
  }
  let bootId: string;
  try { bootId = await runtime.readFile("/proc/sys/kernel/random/boot_id"); }
  catch { return { status: "unknown" }; }
  const close = stat.lastIndexOf(")");
  const fields = close < 0 ? [] : stat.slice(close + 2).trim().split(/\s+/u);
  const startTicks = fields[19]; // proc(5): field 22; fields begins at field 3.
  if (startTicks === undefined || !/^\d+$/u.test(startTicks)) return { status: "unknown" };
  return { status: "present", creationMarker: `linux:${bootId.trim()}:${startTicks}` };
}

/** The subset of a spawned probe child that the command path depends on. */
export interface ProcessProbeChild {
  readonly stdout: {
    setEncoding(encoding: "utf8"): unknown;
    on(event: "data", listener: (chunk: string) => void): unknown;
  };
  kill(): boolean;
  once(event: "error", listener: (error: Error) => void): unknown;
  once(event: "close", listener: (code: number | null) => void): unknown;
}

export interface ProcessIdentityRuntime extends LinuxProcessRuntime {
  readonly platform: NodeJS.Platform;
  readonly spawn: (command: string, args: readonly string[]) => ProcessProbeChild;
  readonly schedule: ExecutionClock["schedule"];
}

const processIdentityRuntime: ProcessIdentityRuntime = Object.freeze({
  ...linuxRuntime,
  platform: process.platform,
  spawn: (command: string, args: readonly string[]) =>
    spawn(command, [...args], { shell: false, stdio: ["ignore", "pipe", "ignore"] }),
  schedule: systemClock.schedule,
});

// Probing another process yields `unknown` on timeout, which the lease loop simply retries, so that
// probe keeps a short budget and the loop stays responsive to its timeout and abort signal. The
// current process's own probe has no fallback: without it a lease can be neither acquired nor
// released, and it runs before any probe of another process. On Windows a cold powershell.exe start
// (.NET runtime load, antivirus scanning) can take several seconds, so this probe gets a longer budget.
const REGULAR_PROBE_BUDGET_MS = 2_000;
const WIN32_OWN_PROBE_BUDGET_MS = 15_000;

function commandMarker(command: string, args: readonly string[], pid: number, budgetMs: number,
  runtime: ProcessIdentityRuntime): Promise<ProcessIdentityObservation> {
  return new Promise((resolve) => {
    let output = "";
    let exceeded = false;
    let settled = false;
    const child = runtime.spawn(command, args);
    const finish = (value: ProcessIdentityObservation): void => {
      if (settled) return;
      settled = true;
      cancelBudget();
      resolve(value);
    };
    const cancelBudget = runtime.schedule(() => {
      exceeded = true;
      child.kill();
      finish({ status: "unknown" });
    }, budgetMs);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      output += chunk;
      if (output.length > 1_024) {
        exceeded = true;
        child.kill();
      }
    });
    child.once("error", () => finish({ status: "unknown" }));
    child.once("close", (code) => {
      if (exceeded) { finish({ status: "unknown" }); return; }
      const marker = output.trim();
      if (code === 0 && marker.length > 0 && marker.length <= 256 && !/[\r\n]/u.test(marker)) {
        finish({ status: "present", creationMarker: `${runtime.platform}:${marker}` });
      } else {
        finish(processExists(pid) ? { status: "unknown" } : { status: "absent" });
      }
    });
  });
}

function processExists(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (error) { return !isMissingProcess(error); }
}

function isMissingProcess(error: unknown): boolean {
  return errorCode(error) === "ESRCH";
}

function errorCode(error: unknown): unknown {
  return typeof error === "object" && error !== null && "code" in error
    ? (error as { code?: unknown }).code : undefined;
}

function probeProcessIdentity(pid: number, budgetMs: number,
  runtime: ProcessIdentityRuntime): Promise<ProcessIdentityObservation> {
  if (runtime.platform === "linux") return observeLinuxProcessIdentity(pid, runtime);
  if (runtime.platform === "darwin") {
    return commandMarker("/bin/ps", ["-p", String(pid), "-o", "lstart="], pid, budgetMs, runtime);
  }
  if (runtime.platform === "win32") {
    const script = `(Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToUniversalTime().Ticks`;
    return commandMarker("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], pid,
      budgetMs, runtime);
  }
  return Promise.resolve({ status: "unknown" });
}

export async function observeProcessIdentity(pid: number,
  runtime: ProcessIdentityRuntime = processIdentityRuntime): Promise<ProcessIdentityObservation> {
  return probeProcessIdentity(pid, REGULAR_PROBE_BUDGET_MS, runtime);
}

export async function currentProcessCreationMarker(
  runtime: ProcessIdentityRuntime = processIdentityRuntime): Promise<string | null> {
  const budgetMs = runtime.platform === "win32" ? WIN32_OWN_PROBE_BUDGET_MS : REGULAR_PROBE_BUDGET_MS;
  const observation = await probeProcessIdentity(process.pid, budgetMs, runtime);
  return observation.status === "present" ? observation.creationMarker : null;
}
