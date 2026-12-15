import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { v3Registration, v3ServiceDefinition, v3TestId, type V3FixtureBehavior }
  from "../executors/surfaceloom-v3/helpers.js";

export async function repository(t: TestContext) {
  const root = await mkdtemp(path.join(tmpdir(), "sl-verify-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repo = path.join(root, "suite");
  await mkdir(repo);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  git("init", "-q");
  git("config", "user.name", "SurfaceLoom");
  git("config", "user.email", "fixture@invalid.example");
  await writeFile(path.join(repo, "fixture"), "suite");
  git("add", ".");
  git("commit", "-qm", "suite");
  return { root, repo, git, revision: git("rev-parse", "HEAD") };
}

export function entry(testId = v3TestId, behavior: V3FixtureBehavior = {}) {
  const { definition, options } = v3Registration(behavior).resolve();
  return { testId, definition, requirements: v3ServiceDefinition().requirements, options: () => options };
}
