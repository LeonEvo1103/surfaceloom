import { chmod, lstat, mkdir, mkdtemp, readdir, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { AgentTestService, type ManagedWorkspaceProvider } from "../agent-service.js";
import { registerV3, type V3ServiceEntry } from "./v3-service.js";
import { waitBounded } from "../run-lifecycle.js";
import { PersistentRunService } from "../persistent-service.js";
import { FileArtifactStore, FileRunStore } from "../stores/index.js";
import { pathsOverlap } from "../workspaces/local-git-support.js";
import { LocalGitWorkspaceProvider } from "../workspaces/index.js";
import { SurfaceLoomV3Executor } from "../executors/surfaceloom-v3/index.js";

export interface ServiceOptions {
  readonly stateDir?: string;
  readonly repositoryRoot?: string;
}

export function createV3Service(options: ServiceOptions, entries: readonly V3ServiceEntry[]):
  ReturnType<typeof createDefaultService> {
  return createDefaultService(options, entries);
}

export async function validateServicePaths(options: ServiceOptions) {
  const repo = options.repositoryRoot === undefined ? undefined : await directory(options.repositoryRoot);
  const state = options.stateDir === undefined ? undefined : await stateDirectory(options.stateDir, repo);
  return { repo, state };
}

export async function validateOutputDirectory(target: string, repo: string): Promise<string> {
  const resolved = path.resolve(target);
  const segments: string[] = [];
  let cursor = resolved;
  while (true) {
    try {
      const info = await stat(cursor);
      if (!info.isDirectory()) throw new TypeError("Path must be a directory.");
      const canonical = await realpath(cursor);
      const full = segments.length ? path.join(canonical, ...segments.reverse()) : canonical;
      if (pathsOverlap(full, repo)) throw new TypeError("out must not overlap the repository.");
      return full;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      const parent = path.dirname(cursor);
      if (parent === cursor) throw error;
      segments.push(path.basename(cursor));
      cursor = parent;
    }
  }
}

export async function createDefaultService(options: ServiceOptions = {}, entries: readonly V3ServiceEntry[] = []) {
  const { executorId, catalog, registrations } = registerV3(entries);
  const { repo, state: configured } = await validateServicePaths(options);
  const state = configured ?? await mkdtemp(path.join(tmpdir(), "surfaceloom-mcp-"));
  const owned = configured === undefined;
  let service: AgentTestService | undefined;
  let closing: Promise<void> | undefined;
  const close = () => (closing ??= shutdown());
  async function shutdown() {
    if (service && !await waitBounded(service.cancelPreparations(), 10_000)) {
      throw new Error("Snapshot preparation cleanup unconfirmed. State retained.");
    }
    if (owned) {
      await writableTree(state);
      await rm(state, { recursive: true, force: true });
    }
  }
  try {
    if (owned) {
      if (repo && pathsOverlap(await realpath(state), repo)) throw new StateOverlapError();
      await chmod(state, 0o700);
    } else {
      await mkdir(state, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "EEXIST") throw error;
      });
      if (await directory(state) !== state) throw new TypeError("State directory changed.");
    }
    const artifactStore = await FileArtifactStore.open(path.join(state, "artifacts"));
    const runStore = await FileRunStore.open(path.join(state, "runs"));
    const provider = repo === undefined ? unavailableProvider() : new LocalGitWorkspaceProvider({
      sourceRoot: repo, snapshotRoot: path.join(state, "snapshots"),
    });
    const executor = new SurfaceLoomV3Executor(executorId, {
      artifactStore, workRoot: path.join(state, "work"), registrations,
    });
    const runs = await PersistentRunService.create({ runStore, artifactStore, executor,
      workspaceLifecycle: provider });
    service = new AgentTestService({ catalog, runs,
      workspaceProvider: provider, workspaceSources: { repository: {
        provider: provider.id, locator: repo === undefined ? "unconfigured" : ".",
      } } });
    return { service, close };
  } catch (error) { await close().catch(() => undefined); throw error; }
}

function unavailableProvider(): ManagedWorkspaceProvider {
  const missing = () => { throw new Error("Configure --module <service-module> or --repo <git-dir> first."); };
  return { id: "unconfigured", prepare: async () => missing(), getOperation: missing,
    acquireLease: missing, completeLease: missing, release: async () => missing() };
}

async function directory(target: string): Promise<string> {
  const stat = await lstat(path.resolve(target));
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new TypeError("Path must be a non-symlink directory.");
  return realpath(target);
}

export class StateOverlapError extends TypeError {
  constructor() { super("state-dir must not overlap the repository."); }
}

async function stateDirectory(target: string, repo: string | undefined): Promise<string> {
  const resolved = path.resolve(target);
  // Resolve the existing parent before creating anything, including aliases of the repository.
  const parent = await directory(path.dirname(resolved));
  const canonical = path.join(parent, path.basename(resolved));
  if (repo !== undefined && pathsOverlap(canonical, repo)) {
    throw new StateOverlapError();
  }
  return directory(canonical).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return canonical;
  });
}

async function writableTree(target: string): Promise<void> {
  let stat;
  try { stat = await lstat(target); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  if (stat.isSymbolicLink()) return;
  await chmod(target, stat.isDirectory() ? 0o700 : 0o600);
  if (stat.isDirectory()) {
    for (const entry of await readdir(target)) await writableTree(path.join(target, entry));
  }
}
