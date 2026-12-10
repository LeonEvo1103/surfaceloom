import { chmod, lstat, mkdir, mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  AgentTestService,
  FileArtifactStore,
  FileRunStore,
  LocalGitWorkspaceProvider,
  PersistentRunService,
  SurfaceLoomV3Executor,
  TestCatalog,
} from "@surfaceloom/service";
import {
  createSurfaceLoomMcpHandler,
  listenSurfaceLoomMcp,
  serveSurfaceLoomMcpStdio,
} from "@surfaceloom/service/mcp";

import { createReferenceAgentMcpCatalog } from "./catalog.mjs";

const defaultRepositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
export const defaultReferenceAgentSourceKey = "repository";

export async function createReferenceAgentMcpRuntime({
  repositoryRoot = defaultRepositoryRoot,
  stateDir,
  sourceKey = defaultReferenceAgentSourceKey,
  launchOptions,
} = {}) {
  if (typeof sourceKey !== "string" || sourceKey.trim().length === 0) {
    throw new TypeError("sourceKey must be a non-empty string.");
  }
  const canonicalRepositoryRoot = await resolveNonSymlinkDirectory(repositoryRoot, "repositoryRoot");
  const { canonicalStateDir, ownsStateDir } = await prepareStateDirectory(stateDir, canonicalRepositoryRoot);

  try {
    const catalogBundle = createReferenceAgentMcpCatalog({ launchOptions });
    const artifactStore = await FileArtifactStore.open(path.join(canonicalStateDir, "artifacts"));
    const runStore = await FileRunStore.open(path.join(canonicalStateDir, "runs"));
    const workspaceProvider = new LocalGitWorkspaceProvider({
      sourceRoot: path.dirname(canonicalRepositoryRoot),
      snapshotRoot: path.join(canonicalStateDir, "snapshots"),
    });
    const executor = new SurfaceLoomV3Executor(catalogBundle.executorId, {
      artifactStore,
      workRoot: path.join(canonicalStateDir, "v3-work"),
      registrations: catalogBundle.registrations,
    });
    const runs = await PersistentRunService.create({
      runStore,
      artifactStore,
      executor,
      workspaceLifecycle: workspaceProvider,
    });
    const service = new AgentTestService({
      catalog: new TestCatalog(catalogBundle.definitions),
      runs,
      workspaceProvider,
      workspaceSources: {
        [sourceKey]: {
          provider: workspaceProvider.id,
          locator: path.basename(canonicalRepositoryRoot),
        },
      },
    });

    const activeTransports = new Set();
    let closePromise;

    const close = () => {
      closePromise ??= (async () => {
        const closers = [...activeTransports].map((handle) => handle.close().catch(() => undefined));
        activeTransports.clear();
        await Promise.allSettled(closers);
        if (ownsStateDir) {
          await makeTreeWritable(canonicalStateDir);
          await rm(canonicalStateDir, { recursive: true, force: true });
        }
      })();
      return closePromise;
    };

    return Object.freeze({
      service,
      sourceKey,
      repositoryRoot: canonicalRepositoryRoot,
      stateDir: canonicalStateDir,
      ownsStateDir,
      testCount: catalogBundle.definitions.length,
      startStdio(options = {}) {
        const server = serveSurfaceLoomMcpStdio(service, options);
        activeTransports.add(server);
        return Object.freeze({
          close: async () => {
            activeTransports.delete(server);
            await server.close();
          },
        });
      },
      async startHttp(options = {}) {
        const handler = createSurfaceLoomMcpHandler(service);
        const server = await listenSurfaceLoomMcp(handler, options);
        activeTransports.add(server);
        return Object.freeze({
          url: server.url,
          close: async () => {
            activeTransports.delete(server);
            await server.close();
          },
        });
      },
      close,
    });
  } catch (error) {
    if (ownsStateDir) {
      await makeTreeWritable(canonicalStateDir).catch(() => undefined);
      await rm(canonicalStateDir, { recursive: true, force: true }).catch(() => undefined);
    }
    throw error;
  }
}

async function resolveNonSymlinkDirectory(target, label) {
  if (typeof target !== "string" || target.trim().length === 0) {
    throw new TypeError(`${label} must be a non-empty path.`);
  }
  const resolved = path.resolve(target);
  const stats = await lstat(resolved);
  if (stats.isSymbolicLink() || !stats.isDirectory()) {
    throw new TypeError(`${label} must be a real directory, not a symbolic link.`);
  }
  return realpath(resolved);
}

async function prepareStateDirectory(stateDir, canonicalRepositoryRoot) {
  if (stateDir === undefined) {
    const created = await mkdtemp(path.join(os.tmpdir(), "surfaceloom-reference-mcp-"));
    await chmod(created, 0o700);
    return { canonicalStateDir: await realpath(created), ownsStateDir: true };
  }
  if (typeof stateDir !== "string" || stateDir.trim().length === 0) {
    throw new TypeError("stateDir must be a non-empty path.");
  }
  const resolved = path.resolve(stateDir);
  try {
    const existing = await lstat(resolved);
    if (existing.isSymbolicLink() || !existing.isDirectory()) {
      throw new TypeError("stateDir must be a real directory, not a symbolic link.");
    }
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
    await mkdir(resolved, { recursive: true, mode: 0o700 });
  }
  const canonicalStateDir = await realpath(resolved);
  if (pathsOverlap(canonicalStateDir, canonicalRepositoryRoot)) {
    throw new TypeError("stateDir must not overlap repositoryRoot.");
  }
  return { canonicalStateDir, ownsStateDir: false };
}

function pathsOverlap(left, right) {
  const relLeft = path.relative(left, right);
  const relRight = path.relative(right, left);
  return relLeft === "" || (!relLeft.startsWith("..") && !path.isAbsolute(relLeft))
    || relRight === "" || (!relRight.startsWith("..") && !path.isAbsolute(relRight));
}

async function makeTreeWritable(target) {
  let stats;
  try { stats = await lstat(target); } catch (error) {
    if (error?.code === "ENOENT") return;
    throw error;
  }
  if (stats.isSymbolicLink()) return;
  await chmod(target, stats.isDirectory() ? 0o700 : 0o600);
  if (stats.isDirectory()) {
    for (const entry of await readdir(target)) {
      await makeTreeWritable(path.join(target, entry));
    }
  }
}
