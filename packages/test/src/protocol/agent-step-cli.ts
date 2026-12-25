import { spawn, type ChildProcess } from "node:child_process";
import type { ResourceCleanupReceipt } from "../resources-contracts.js";
import {
  AgentStepExecutionError,
  type AgentStepDriver,
  type AgentStepDriverResult,
  type AgentStepExecutionInput,
  type CliAgentDriverOptions,
} from "./agent-step-contracts.js";
import { assertSafeMachineId, isPlainObject } from "./agent-step-normalize.js";

const MAX_CAPTURE_BYTES = 1_048_576;
let cliResourceSeq = 0;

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

function signalProcessTree(child: ChildProcess, sig: NodeJS.Signals, detached: boolean): void {
  if (detached && typeof child.pid === "number" && child.pid > 0) {
    try {
      process.kill(-child.pid, sig);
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

function createChildLifecycle(child: ChildProcess, detached: boolean) {
  let exited = child.exitCode !== null || child.signalCode !== null;
  let closed = false;
  let terminatePromise: Promise<ResourceCleanupReceipt> | undefined;

  const bothDone = new Promise<void>((resolve) => {
    const check = () => {
      if (exited && closed) resolve();
    };
    child.once("exit", () => {
      exited = true;
      check();
    });
    child.once("close", () => {
      exited = true;
      closed = true;
      check();
    });
    child.once("error", () => {
      exited = true;
      closed = true;
      check();
    });
  });

  const terminate = (graceMs: number): Promise<ResourceCleanupReceipt> => {
    if (terminatePromise) return terminatePromise;
    terminatePromise = (async (): Promise<ResourceCleanupReceipt> => {
      if (exited && closed) return { status: "released" };

      signalProcessTree(child, "SIGTERM", detached);
      const graceful = await raceWithTimeout(bothDone, graceMs);
      if (graceful) return { status: "released" };

      signalProcessTree(child, "SIGKILL", detached);
      const forced = await raceWithTimeout(bothDone, 1_000);
      if (forced) return { status: "released" };

      return {
        status: "unconfirmed",
        reason: "CLI process or inherited stdio handles remained open after kill grace window.",
      };
    })();
    return terminatePromise;
  };

  return { terminate };
}

function parseStrictCliFrames(stdoutText: string): readonly Record<string, unknown>[] {
  const trimmed = stdoutText.trim();
  if (!trimmed) return [];

  // Single JSON document mode (e.g. pretty-printed or single-line JSON).
  try {
    const whole = JSON.parse(trimmed);
    if (!isPlainObject(whole)) {
      throw new AgentStepExecutionError("driver_failed", "CLI agent JSON output must be a JSON object.");
    }
    return [whole];
  } catch (err) {
    if (err instanceof AgentStepExecutionError) throw err;
  }

  // Strict NDJSON mode: every non-empty line must be a valid JSON object.
  const lines = trimmed.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const frames: Record<string, unknown>[] = [];
  for (const line of lines) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      throw new AgentStepExecutionError("driver_failed", "CLI agent emitted malformed or corrupted JSON frame.");
    }
    if (!isPlainObject(parsed)) {
      throw new AgentStepExecutionError("driver_failed", "CLI agent NDJSON frame must be a JSON object.");
    }
    frames.push(parsed);
  }
  return frames;
}

function isErrorFrame(frame: Record<string, unknown>): boolean {
  return frame.is_error === true || frame.type === "error" || frame.ok === false;
}

function defaultParseCliOutput(stdoutText: string, input: AgentStepExecutionInput): AgentStepDriverResult {
  const frames = parseStrictCliFrames(stdoutText);
  for (const frame of frames) {
    if (isErrorFrame(frame)) {
      throw new AgentStepExecutionError("driver_failed", "CLI agent emitted an error frame.");
    }
  }

  const resultFrames = frames.filter(
    (frame) => frame.verdict !== undefined || frame.status !== undefined || frame.stepsExecuted !== undefined || frame.toolCalls !== undefined,
  );
  if (resultFrames.length > 1) {
    throw new AgentStepExecutionError("driver_failed", "CLI agent emitted multiple conflicting result frames.");
  }

  const finalFrame = resultFrames[0];
  if (!finalFrame) {
    if (input.mode === "act-and-verify") {
      throw new AgentStepExecutionError("invalid_verdict", "CLI agent did not emit a structured verdict.");
    }
    return { stepsExecuted: 1, toolCalls: [] };
  }

  const stepsExecuted = finalFrame.stepsExecuted === undefined ? 1 : (finalFrame.stepsExecuted as number);
  const toolCalls = finalFrame.toolCalls === undefined ? [] : (finalFrame.toolCalls as AgentStepDriverResult["toolCalls"]);
  const rawVerdict = finalFrame.verdict !== undefined
    ? finalFrame.verdict
    : (finalFrame.status !== undefined ? finalFrame : undefined);

  if (rawVerdict !== undefined) {
    return {
      stepsExecuted,
      toolCalls,
      verdict: rawVerdict as NonNullable<AgentStepDriverResult["verdict"]>,
    };
  }
  return { stepsExecuted, toolCalls };
}

/**
 * Wraps an external Agent CLI (e.g. evox, claude -p, codex exec, or a custom UI-driving CLI)
 * with process-group ResourceScope Cleanup Truth, hard timeouts, and fail-closed frame parsing.
 */
export function createCliAgentDriver(options: CliAgentDriverOptions): AgentStepDriver {
  if (typeof options.command !== "string" || !options.command.trim()) {
    throw new AgentStepExecutionError("invalid_options", "createCliAgentDriver requires a non-empty command.");
  }
  const driverName = options.name !== undefined ? assertSafeMachineId(options.name, "driver name") : "cli-agent";
  const killGraceMs = options.killGraceMs ?? 2_000;
  if (!Number.isSafeInteger(killGraceMs) || killGraceMs < 50 || killGraceMs > 30_000) {
    throw new AgentStepExecutionError("invalid_options", "killGraceMs must be an integer between 50 and 30000.");
  }

  return Object.freeze({
    name: driverName,
    async execute(input: AgentStepExecutionInput): Promise<AgentStepDriverResult> {
      if (input.signal.aborted) {
        throw new AgentStepExecutionError("timeout", "CLI agent step aborted before spawn.");
      }

      let args: readonly string[];
      let stdinText: string | undefined;
      try {
        args = typeof options.args === "function" ? [...options.args(input)] : [...(options.args ?? [])];
        stdinText = typeof options.stdin === "function" ? options.stdin(input) : options.stdin;
      } catch {
        throw new AgentStepExecutionError("driver_failed", "CLI agent argument or stdin builder failed.");
      }

      const detached = process.platform !== "win32";
      const child = spawn(options.command, [...args], {
        cwd: options.cwd,
        env: options.env ? { ...process.env, ...options.env } : process.env,
        stdio: ["pipe", "pipe", "pipe"],
        detached,
      });

      let spawnError: Error | undefined;
      let stdinError: Error | undefined;
      const lifecycle = createChildLifecycle(child, detached);

      const exitPromise = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
        child.once("error", (err) => {
          spawnError = err;
          resolve({ code: null, signal: null });
        });
        child.once("close", (code, signal) => {
          resolve({ code, signal });
        });
      });

      child.stdin?.on("error", (err) => {
        stdinError = err;
      });

      cliResourceSeq += 1;
      const resourceId = `agent-step.cli.${cliResourceSeq}`;
      try {
        input.context.registerResource({
          id: resourceId,
          ownership: "owned",
          cleanup: () => lifecycle.terminate(killGraceMs),
        });
      } catch {
        await lifecycle.terminate(Math.min(killGraceMs, 500));
        throw new AgentStepExecutionError("driver_failed", "Failed to register CLI agent process for cleanup.");
      }

      const stdoutChunks: Buffer[] = [];
      let stdoutBytes = 0;
      let stdoutTruncated = false;

      child.stdout?.on("data", (chunk: Buffer) => {
        if (stdoutBytes + chunk.length > MAX_CAPTURE_BYTES) {
          stdoutTruncated = true;
        }
        if (stdoutBytes < MAX_CAPTURE_BYTES) {
          stdoutChunks.push(chunk.subarray(0, MAX_CAPTURE_BYTES - stdoutBytes));
        }
        stdoutBytes += chunk.length;
      });
      let stderrBuf = "";
      const MAX_STDERR_LINE_CHARS = 8_192;
      const emitStderrLine = (line: string) => {
        if (!options.onStderrLine) return;
        try {
          options.onStderrLine(line);
        } catch {
          // Local diagnostic callback errors must never break execution or leak into results.
        }
      };
      if (options.onStderrLine && child.stderr) {
        child.stderr.setEncoding("utf8");
        child.stderr.on("data", (chunk: string) => {
          stderrBuf += chunk;
          let nl = stderrBuf.indexOf("\n");
          while (nl !== -1) {
            const line = stderrBuf.slice(0, nl).replace(/\r$/, "");
            stderrBuf = stderrBuf.slice(nl + 1);
            emitStderrLine(line.slice(0, MAX_STDERR_LINE_CHARS));
            nl = stderrBuf.indexOf("\n");
          }
          if (stderrBuf.length > MAX_STDERR_LINE_CHARS) {
            emitStderrLine(stderrBuf.slice(0, MAX_STDERR_LINE_CHARS));
            stderrBuf = "";
          }
        });
        child.stderr.once("end", () => {
          if (stderrBuf.length > 0) {
            emitStderrLine(stderrBuf.replace(/\r$/, "").slice(0, MAX_STDERR_LINE_CHARS));
            stderrBuf = "";
          }
        });
      } else {
        child.stderr?.resume();
      }

      if (stdinText !== undefined && child.stdin && !child.stdin.destroyed) {
        child.stdin.write(stdinText);
      }
      child.stdin?.end();

      const onAbort = () => {
        void lifecycle.terminate(Math.min(killGraceMs, 500));
      };
      if (input.signal.aborted) {
        onAbort();
      } else {
        input.signal.addEventListener("abort", onAbort, { once: true });
      }

      const exit = await exitPromise;
      input.signal.removeEventListener("abort", onAbort);

      if (input.signal.aborted) {
        await lifecycle.terminate(Math.min(killGraceMs, 500));
        throw new AgentStepExecutionError("timeout", "CLI agent step timed out or was aborted.");
      }
      if (spawnError) {
        throw new AgentStepExecutionError("driver_failed", "Failed to spawn CLI agent process.");
      }
      if (stdinError) {
        throw new AgentStepExecutionError("driver_failed", "CLI agent stdin write failed.");
      }
      if (exit.code !== 0 || exit.signal !== null) {
        const detail = exit.signal !== null
          ? `CLI agent terminated by signal ${exit.signal}.`
          : (typeof exit.code === "number"
            ? `CLI agent exited with code ${exit.code}.`
            : "CLI agent exited with non-zero status.");
        throw new AgentStepExecutionError("driver_failed", detail);
      }
      if (stdoutTruncated) {
        throw new AgentStepExecutionError("driver_failed", "CLI agent stdout exceeded maximum capture limit.");
      }

      const stdoutText = Buffer.concat(stdoutChunks).toString("utf8");
      if (options.parseOutput) {
        try {
          return options.parseOutput(stdoutText, input);
        } catch (err) {
          if (err instanceof AgentStepExecutionError) throw err;
          throw new AgentStepExecutionError("driver_failed", "Custom CLI output parser failed.");
        }
      }
      return defaultParseCliOutput(stdoutText, input);
    },
  });
}
