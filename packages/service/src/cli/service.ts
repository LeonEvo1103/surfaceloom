import { chmod, lstat, mkdir, mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { AgentTestService, type ManagedWorkspaceProvider } from "../agent-service.js";
import { TestCatalog } from "../catalog.js";
import { PersistentRunService } from "../persistent-service.js";
import { FileArtifactStore, FileRunStore } from "../stores/index.js";
import { LocalGitWorkspaceProvider } from "../workspaces/index.js";
import { SurfaceLoomV3Executor } from "../executors/surfaceloom-v3/index.js";

export interface ServiceOptions {
  readonly stateDir?: string;
  readonly repositoryRoot?: string;
}

export async function createDefaultService(options: ServiceOptions = {}) {
  const repo = options.repositoryRoot === undefined ? undefined : await directory(options.repositoryRoot);
  const state = options.stateDir === undefined
    ? await mkdtemp(path.join(tmpdir(), "surfaceloom-mcp-"))
    : await stateDirectory(options.stateDir, repo);
  const owned = options.stateDir === undefined;
  let closing: Promise<void> | undefined;
  const close = () => (closing ??= owned
    ? writableTree(state).then(() => rm(state, { recursive: true, force: true }))
    : Promise.resolve());
  try {
    if (owned) await chmod(state, 0o700);
    const artifactStore = await FileArtifactStore.open(path.join(state, "artifacts"));
    const runStore = await FileRunStore.open(path.join(state, "runs"));
    const provider = repo === undefined ? unavailableProvider() : new LocalGitWorkspaceProvider({
      sourceRoot: repo, snapshotRoot: path.join(state, "snapshots"),
    });
    const executor = new SurfaceLoomV3Executor("cli.empty", {
      artifactStore, workRoot: path.join(state, "work"), registrations: [],
    });
    const runs = await PersistentRunService.create({ runStore, artifactStore, executor,
      workspaceLifecycle: provider });
    const service = new AgentTestService({ catalog: new TestCatalog([]), runs,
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

async function stateDirectory(target: string, repo: string | undefined): Promise<string> {
  const resolved = path.resolve(target);
  // Resolve the existing parent before creating anything, including aliases of the repository.
  const parent = await directory(path.dirname(resolved));
  const canonical = path.join(parent, path.basename(resolved));
  const contains = (a: string, b: string) => {
    const relative = path.relative(a, b);
    return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
  };
  if (repo !== undefined && (contains(canonical, repo) || contains(repo, canonical))) {
    throw new TypeError("state-dir must not overlap the repository.");
  }
  await mkdir(canonical, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "EEXIST") throw error;
  });
  return directory(canonical);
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
