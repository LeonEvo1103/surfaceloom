import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { type AgentTestService, needsAcknowledgement } from "../agent-service.js";
import { normalizeParameters } from "../parameter-normalization.js";
import { isolatedCommandEnvironment, runWorkspaceCommand } from "../workspaces/command.js";
import { inspectRevision } from "../workspaces/local-git-repository.js";
import { validateServicePaths, type ServiceOptions } from "./service.js";

export async function inspectSource(options: ServiceOptions, revision: string, signal: AbortSignal) {
  const { repo } = await validateServicePaths(options);
  if (!repo) throw new TypeError("--repo is required.");
  if (revision.length > 200 || /[\r\n\0]/u.test(revision)) throw new TypeError("Invalid --revision.");
  const { clean, resolvedRevision } = await inspectRevision(repo, revision, {
    runner: runWorkspaceCommand, gitBinary: "git", signal,
    verifyBoundary: async () => {
      if ((await validateServicePaths(options)).repo !== repo) throw new Error("Repository changed.");
    },
  });
  // Stream Git-quoted records so large trees do not exhaust the workspace command output budget.
  const child = spawn("git", ["ls-tree", "-r", resolvedRevision], {
    cwd: repo, signal, shell: false, env: isolatedCommandEnvironment(), stdio: ["ignore", "pipe", "ignore"],
  });
  const trackedSymlinks: string[] = [];
  const lines = createInterface({ input: child.stdout });
  lines.on("line", line => {
    if (line.startsWith("120000 ")) trackedSymlinks.push(line.slice(line.indexOf("\t") + 1));
  });
  const [code] = await once(child, "close");
  if (code !== 0) throw new Error("Cannot inspect Git tree.");
  const errors: string[] = [];
  if (!clean) errors.push("DIRTY_WORKTREE: Use a clean, committed suite repository.");
  if (trackedSymlinks.length) errors.push("SNAPSHOT_UNSAFE: Target revision contains tracked symlinks. " +
    "Use a separate, committed suite repository as the snapshot source and verify the target application revision in the product adapter.");
  return { revision, resolvedRevision, worktree: clean ? "clean" : "dirty",
    trackedSymlinks, stateDirOverlap: false, errors };
}

export function checkTest(service: AgentTestService, testId: string) {
  const definition = service.checkRuntime(testId);
  normalizeParameters(definition);
  if (definition.runtime.kind !== "surfaceloom-v3") throw new Error(`${testId} requires a v3 Reporter bundle.`);
}

export function doctor(service: AgentTestService, source: Awaited<ReturnType<typeof inspectSource>>) {
  const errors = [...source.errors];
  const requiredAcks = new Set<string>();
  const catalog = service.catalog().map(({ testId, effect }) => {
    if (needsAcknowledgement(effect)) requiredAcks.add(effect);
    try {
      checkTest(service, testId);
      return { testId, effect, resolvable: true };
    } catch (error) {
      errors.push(`${testId}: ${String(error)}`);
      return { testId, effect, resolvable: false };
    }
  });
  if (!catalog.length) errors.push("Catalog is empty. Register Cases via createV3Service.");
  process.stdout.write(JSON.stringify({ ...source, catalog, requiredAcks: [...requiredAcks], errors }) + "\n");
  return errors.length ? 2 : 0;
}
