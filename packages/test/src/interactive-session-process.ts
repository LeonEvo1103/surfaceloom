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

/** The environment a probe child is started with, in place of this process's own. */
export type ProcessProbeEnvironment = Readonly<Record<string, string>>;

export interface ProcessIdentityRuntime extends LinuxProcessRuntime {
  readonly platform: NodeJS.Platform;
  /** Without `environment` the child inherits this process's environment. */
  readonly spawn: (command: string, args: readonly string[],
    environment?: ProcessProbeEnvironment) => ProcessProbeChild;
  readonly schedule: ExecutionClock["schedule"];
}

export const processIdentityRuntime: ProcessIdentityRuntime = Object.freeze({
  ...linuxRuntime,
  platform: process.platform,
  // The environment is copied because Node writes variables of its own into the object a spawn is
  // given: NODE_V8_COVERAGE while collecting coverage, NODE_OPTIONS under the permission model.
  spawn: (command: string, args: readonly string[], environment?: ProcessProbeEnvironment) =>
    spawn(command, [...args], { shell: false, stdio: ["ignore", "pipe", "ignore"],
      env: environment === undefined ? undefined : { ...environment } }),
  schedule: systemClock.schedule,
});

interface CommandProbe {
  readonly command: string;
  readonly args: readonly string[];
  readonly environment?: ProcessProbeEnvironment;
  /** Turns the probe's one-line answer into a marker, or null when the answer has another form. */
  readonly marker: (answer: string) => string | null;
}

// ps renders lstart through strftime("%c") in its own locale and time zone, which is the system zone
// unless TZ is set. The probe therefore gives ps a complete fixed environment, so every observer reads
// the same text for the same process whatever zone or locale it runs under. UTC0 is a POSIX zone that
// needs no zone database; ps is setuid and ignores a TZ given as a file path.
const DARWIN_PS_ENVIRONMENT: ProcessProbeEnvironment = Object.freeze({ LC_ALL: "C", TZ: "UTC0" });
// The C-locale form, such as "Sun Nov 29 18:37:46 2026", with a space-padded day of the month.
const DARWIN_START =
  /^(?:Sun|Mon|Tue|Wed|Thu|Fri|Sat) (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) [ \d]\d \d\d:\d\d:\d\d \d{4}$/u;

/**
 * Whether `observed` proves that the pid now belongs to another process than the one that recorded
 * `recorded`. The text before the first colon names the scheme that produced a marker, and only
 * markers of one scheme are comparable, so a format change must take a new scheme name. A recorded
 * marker of any other scheme says nothing about this pid and never proves reuse: the `darwin:` text
 * earlier builds rendered in their own zone and locale, another platform's marker, or a later format.
 * Such a lease is reclaimed only once its pid is absent.
 */
export function provesPidReuse(recorded: string, observed: string): boolean {
  const scheme = markerScheme(observed);
  return scheme !== null && scheme === markerScheme(recorded) && observed !== recorded;
}

function markerScheme(marker: string): string | null {
  const end = marker.indexOf(":");
  return end > 0 ? marker.slice(0, end) : null;
}

// Probing another process yields `unknown` on timeout, which the lease loop simply retries, so that
// probe keeps a short budget and the loop stays responsive to its timeout and abort signal. The
// current process's own probe has no fallback: without it a lease can be neither acquired nor
// released, and it runs before any probe of another process. On Windows a cold powershell.exe start
// (.NET runtime load, antivirus scanning) can take several seconds, so this probe gets a longer budget.
const REGULAR_PROBE_BUDGET_MS = 2_000;
const WIN32_OWN_PROBE_BUDGET_MS = 15_000;

function commandMarker(probe: CommandProbe, pid: number, budgetMs: number,
  runtime: ProcessIdentityRuntime): Promise<ProcessIdentityObservation> {
  return new Promise((resolve) => {
    let output = "";
    let exceeded = false;
    let settled = false;
    const child = runtime.spawn(probe.command, probe.args, probe.environment);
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
      const answer = output.trim();
      if (code === 0 && answer.length > 0 && answer.length <= 256 && !/[\r\n]/u.test(answer)) {
        // An answer in another form still came from a process that exists: unknown, never absent.
        const creationMarker = probe.marker(answer);
        finish(creationMarker === null ? { status: "unknown" } : { status: "present", creationMarker });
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
  if (!Number.isSafeInteger(pid) || pid <= 0) return Promise.resolve({ status: "unknown" });
  if (runtime.platform === "linux") return observeLinuxProcessIdentity(pid, runtime);
  if (runtime.platform === "darwin") {
    return commandMarker({ command: "/bin/ps", args: ["-p", String(pid), "-o", "lstart="],
      environment: DARWIN_PS_ENVIRONMENT,
      marker: (answer) => DARWIN_START.test(answer) ? `darwin-utc:${answer}` : null,
    }, pid, budgetMs, runtime);
  }
  if (runtime.platform === "win32") {
    const script = `(Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToUniversalTime().Ticks`;
    return commandMarker({ command: "powershell.exe",
      args: ["-NoProfile", "-NonInteractive", "-Command", script],
      marker: (answer) => /^\d+$/u.test(answer) ? `win32:${answer}` : null }, pid, budgetMs, runtime);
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
