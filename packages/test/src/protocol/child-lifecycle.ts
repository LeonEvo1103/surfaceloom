import { isAbsolute } from "node:path";
import type { ChildProcess } from "node:child_process";
import type { ResourceCleanupReceipt } from "../resources-contracts.js";

export interface ChildEnvOptions {
  readonly command: string;
  readonly inheritEnv?: boolean;
  readonly env?: Record<string, string | undefined>;
}

/**
 * Builds child process environment variables with optional strict isolation.
 * When `inheritEnv` is false, requires an absolute command path (preventing Windows/POSIX
 * implicit parent PATH lookup), suppresses Node auto-inherited `NODE_V8_COVERAGE`,
 * and includes only explicitly provided variables (plus minimal SystemRoot on win32 when omitted).
 */
export function buildChildEnv(options: ChildEnvOptions): NodeJS.ProcessEnv {
  if (options.inheritEnv === false) {
    if (!isAbsolute(options.command)) {
      throw new Error("inheritEnv=false requires an absolute command path.");
    }
    const clean: NodeJS.ProcessEnv = {};
    if (process.platform === "win32" && process.env.SystemRoot) {
      clean.SystemRoot = process.env.SystemRoot;
    }
    // Node's child_process auto-forwards NODE_V8_COVERAGE from process.env if key is absent.
    if (process.env.NODE_V8_COVERAGE !== undefined) {
      clean.NODE_V8_COVERAGE = "";
    }
    if (options.env) {
      for (const [k, v] of Object.entries(options.env)) {
        if (v !== undefined) {
          clean[k] = v;
        }
      }
    }
    return clean;
  }

  if (!options.env) {
    return process.env;
  }
  const merged: NodeJS.ProcessEnv = { ...process.env };
  for (const [k, v] of Object.entries(options.env)) {
    if (v === undefined) {
      delete merged[k];
    } else {
      merged[k] = v;
    }
  }
  return merged;
}

function raceWithTimeout(promise: Promise<void>, ms: number): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(false);
    }, ms);
    promise.then(
      () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(true);
      },
      () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(false);
      },
    );
  });
}

function isProcessGroupAlive(pgid: number): boolean {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    // ESRCH means no process in the group exists; EPERM means it still exists.
    return code !== "ESRCH";
  }
}

async function waitForProcessGroupExit(pgid: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (isProcessGroupAlive(pgid)) {
    if (Date.now() >= deadline) return false;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 20);
      timer.unref?.();
    });
  }
  return true;
}

function signalProcessTree(child: ChildProcess, sig: NodeJS.Signals, detached: boolean, pgid: number | undefined): void {
  if (detached && pgid !== undefined && pgid > 0) {
    try {
      process.kill(-pgid, sig);
      return;
    } catch {
      // Fall back to direct child signal if process group already exited.
    }
  }
  try {
    child.kill(sig);
  } catch {
    // Ignore ESRCH if process exited concurrently.
  }
}

export interface ChildLifecycle {
  readonly exited: Promise<{ readonly code: number | null; readonly signal: NodeJS.Signals | null }>;
  getSpawnError(): Error | undefined;
  terminate(graceMs: number): Promise<ResourceCleanupReceipt>;
}

/**
 * Shared fail-closed child process lifecycle manager for CLI agents and MCP stdio servers.
 * Distinguishes spawn failures (`child.pid === undefined`) from runtime kill errors,
 * confirms BOTH `exit`/`close` AND POSIX process-group disappearance (`ESRCH`) before
 * reporting `"released"`, and shares one idempotent termination Promise.
 */
export function createChildLifecycle(child: ChildProcess, detached: boolean): ChildLifecycle {
  const pgid = typeof child.pid === "number" && child.pid > 0 ? child.pid : undefined;
  let spawnError: Error | undefined;
  let spawnFailed = false;
  let hasExited = child.exitCode !== null || child.signalCode !== null;
  let hasClosed = false;
  let terminatePromise: Promise<ResourceCleanupReceipt> | undefined;

  let resolveExitInfo!: (info: { readonly code: number | null; readonly signal: NodeJS.Signals | null }) => void;
  const exited = new Promise<{ readonly code: number | null; readonly signal: NodeJS.Signals | null }>((resolve) => {
    resolveExitInfo = resolve;
  });

  const bothDone = new Promise<void>((resolve) => {
    let done = false;
    const check = () => {
      if (!done && (spawnFailed || (hasExited && hasClosed))) {
        done = true;
        resolve();
      }
    };
    child.once("exit", () => {
      hasExited = true;
      check();
    });
    child.once("close", (code, signal) => {
      hasExited = true;
      hasClosed = true;
      resolveExitInfo({ code, signal });
      check();
    });
    child.on("error", (err) => {
      if (child.pid === undefined) {
        spawnError = err;
        spawnFailed = true;
        resolveExitInfo({ code: null, signal: null });
        check();
      }
    });
  });

  const terminate = (graceMs: number): Promise<ResourceCleanupReceipt> => {
    if (terminatePromise) return terminatePromise;
    terminatePromise = (async (): Promise<ResourceCleanupReceipt> => {
      if (spawnFailed) {
        return { status: "released" };
      }

      const checkGroupClean = async (waitMs: number): Promise<boolean> => {
        if (!detached || pgid === undefined) return true;
        return waitForProcessGroupExit(pgid, waitMs);
      };

      if (hasExited && hasClosed) {
        if (!detached || pgid === undefined || !isProcessGroupAlive(pgid)) {
          return { status: "released" };
        }
        // Parent exited and closed pipes, but detached grandchild in process group is still alive.
        signalProcessTree(child, "SIGTERM", detached, pgid);
        if (await checkGroupClean(graceMs)) return { status: "released" };
        signalProcessTree(child, "SIGKILL", detached, pgid);
        if (await checkGroupClean(1_000)) return { status: "released" };
        return {
          status: "unconfirmed",
          reason: "Descendant processes in child process group remained alive after kill grace window.",
        };
      }

      try {
        child.stdin?.end();
      } catch {
        // Ignore already-closed stdin.
      }

      signalProcessTree(child, "SIGTERM", detached, pgid);
      const graceful = await raceWithTimeout(bothDone, graceMs);
      if (graceful && (await checkGroupClean(Math.min(graceMs, 500)))) {
        return { status: "released" };
      }

      signalProcessTree(child, "SIGKILL", detached, pgid);
      const forced = await raceWithTimeout(bothDone, 1_000);
      if (forced && (await checkGroupClean(1_000))) {
        return { status: "released" };
      }

      return {
        status: "unconfirmed",
        reason: "Child process, process group, or inherited stdio handles remained open after kill grace window.",
      };
    })();
    return terminatePromise;
  };

  return {
    exited,
    getSpawnError: () => spawnError,
    terminate,
  };
}
