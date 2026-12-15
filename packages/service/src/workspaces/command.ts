import { spawn } from "node:child_process";
import os from "node:os";

import type {
  WorkspaceCommandInvocation,
  WorkspaceCommandResult,
  WorkspaceCommandRunner,
} from "./contracts.js";

const maxOutputBytes = 64 * 1024;

export const runWorkspaceCommand: WorkspaceCommandRunner = async (
  invocation,
): Promise<WorkspaceCommandResult> => new Promise((resolve, reject) => {
  let stdout: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  let stderr: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  let failure: Error | undefined;
  let overflowed = false;
  const child = spawn(invocation.file, [...invocation.args], {
    cwd: invocation.cwd,
    env: isolatedCommandEnvironment(),
    signal: invocation.signal,
    shell: false,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  const append = (
    current: Buffer<ArrayBufferLike>,
    chunk: Buffer<ArrayBufferLike>,
  ): Buffer<ArrayBufferLike> => {
    if (current.length + chunk.length > maxOutputBytes) {
      overflowed = true;
      child.kill();
      return current;
    }
    return Buffer.concat([current, chunk]);
  };
  child.stdout.on("data", (chunk: Buffer) => { stdout = append(stdout, chunk); });
  child.stderr.on("data", (chunk: Buffer) => { stderr = append(stderr, chunk); });
  // On abort, Node emits error before the child and its stdio have closed.
  child.once("error", error => { failure = error; });
  child.once("close", (code) => {
    if (failure) { reject(failure); return; }
    if (overflowed) {
      reject(new Error("Workspace command exceeded the bounded output limit."));
      return;
    }
    resolve({
      exitCode: code ?? -1,
      stdout: stdout.toString("utf8"),
      stderr: stderr.toString("utf8"),
    });
  });
});

export async function runGit(
  runner: WorkspaceCommandRunner,
  gitBinary: string,
  cwd: string,
  args: readonly string[],
  signal: AbortSignal,
): Promise<WorkspaceCommandResult> {
  return runner({ file: gitBinary, args, cwd, signal, shell: false });
}

export function isolatedCommandEnvironment(): NodeJS.ProcessEnv {
  const passthroughKeys = [
    "PATH", "Path", "SystemRoot", "SYSTEMROOT", "COMSPEC", "ComSpec", "PATHEXT",
    "TMPDIR", "TEMP", "TMP", "HOME", "USERPROFILE", "LANG", "LC_ALL",
  ];
  const env: NodeJS.ProcessEnv = {
    GIT_TERMINAL_PROMPT: "0",
    GIT_OPTIONAL_LOCKS: "0",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_COUNT: "2",
    GIT_CONFIG_KEY_0: "core.hooksPath",
    GIT_CONFIG_VALUE_0: os.devNull,
    GIT_CONFIG_KEY_1: "core.fsmonitor",
    GIT_CONFIG_VALUE_1: "false",
  };
  for (const key of passthroughKeys) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  return env;
}
