#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { scanArtifact } from "./artifact-scan.mjs";
import { strictSemverPattern } from "./constants.mjs";
import { digestRecord } from "./digest.mjs";
import { validateLicenseEvidence } from "./license-evidence.mjs";
import { packageDescriptor, validatePackageSet } from "./package-graph.mjs";
import { fail, string } from "./shape.mjs";

const packageDirectories = Object.freeze([
  "core",
  "component-catalog",
  "reporter",
  "agent-loop",
  "llm-judge",
  "test",
  "service",
  "native",
  "browser-playwright",
]);

const externalDependencyRoots = new Map([
  ["@anthropic-ai/sdk", ["packages", "llm-judge", "node_modules", "@anthropic-ai", "sdk"]],
  ["openai", ["packages", "llm-judge", "node_modules", "openai"]],
  ["playwright-core", ["packages", "browser-playwright", "node_modules", "playwright-core"]],
  ["@modelcontextprotocol/client", ["packages", "service", "node_modules", "@modelcontextprotocol", "client"]],
  ["@modelcontextprotocol/node", ["packages", "service", "node_modules", "@modelcontextprotocol", "node"]],
  ["@modelcontextprotocol/server", ["packages", "service", "node_modules", "@modelcontextprotocol", "server"]],
  ["zod", ["packages", "service", "node_modules", "zod"]],
]);

export function buildThirdPartyNotices(repositoryRoot) {
  const components = [];
  const sbomDependencies = new Map();
  for (const [name, segments] of externalDependencyRoots.entries()) {
    const dependencyDirectory = path.join(repositoryRoot, ...segments);
    const metadata = JSON.parse(readFileSync(path.join(dependencyDirectory, "package.json"), "utf8"));
    const licenseBytes = readFileSync(path.join(dependencyDirectory, "LICENSE"));
    sbomDependencies.set(name, { version: metadata.version, license: metadata.license });
    components.push({
      name,
      version: metadata.version,
      license: metadata.license,
      licenseText: licenseBytes.toString("utf8"),
      licenseTextByteLength: licenseBytes.length,
      licenseTextDigest: digestRecord(licenseBytes),
    });
  }
  const noticeBytes = Buffer.from(
    `${JSON.stringify({ schemaVersion: "surfaceloom.third-party-notices/1", components }, null, 2)}\n`,
    "utf8",
  );
  const projectLicenseBytes = readFileSync(path.join(repositoryRoot, "LICENSE"));
  validateLicenseEvidence([projectLicenseBytes], [noticeBytes], {
    externalDependencies: new Set(externalDependencyRoots.keys()),
    sbomDependencies,
  });
  return noticeBytes;
}

// Resolve symlinks through the nearest existing ancestor so aliases such as /tmp and
// /private/tmp compare equal even when the output directory does not exist yet.
function canonicalPath(candidate) {
  const missingSegments = [];
  let existing = candidate;
  while (!existsSync(existing)) {
    const parent = path.dirname(existing);
    if (parent === existing) return candidate;
    missingSegments.unshift(path.basename(existing));
    existing = parent;
  }
  return path.join(realpathSync.native(existing), ...missingSegments);
}

function isSameOrInside(parent, child) {
  const relative = path.relative(parent, child);
  return !(relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative));
}

// The output directory is never cleared: a caller-supplied path is only accepted when it is
// absent or empty, and it may not overlap the repository in either direction.
function assertSafeOutputDirectory(repositoryRoot, outputDirectory) {
  const root = canonicalPath(repositoryRoot);
  const output = canonicalPath(outputDirectory);
  if (isSameOrInside(root, output) || isSameOrInside(output, root)) {
    fail(
      "unsafeOutputDirectory",
      "Candidate outputDirectory must not be the repository root, inside it, or one of its ancestors.",
    );
  }
  if (!existsSync(output)) return;
  if (!statSync(output).isDirectory() || readdirSync(output).length > 0) {
    fail(
      "unsafeOutputDirectory",
      "Candidate outputDirectory must be absent or an empty directory; it is never cleared automatically.",
    );
  }
}

export function packNpmCandidates({
  repositoryRoot,
  outputDirectory,
  releaseVersion,
  npmCacheDirectory,
}) {
  const version = string(releaseVersion, "releaseVersion", strictSemverPattern);
  const resolvedRoot = path.resolve(repositoryRoot);
  const resolvedOutput = path.resolve(outputDirectory);
  assertSafeOutputDirectory(resolvedRoot, resolvedOutput);

  const stageRoot = path.join(resolvedOutput, "stage");
  const packRoot = path.join(resolvedOutput, "packs");
  mkdirSync(stageRoot, { recursive: true });
  mkdirSync(packRoot, { recursive: true });

  const noticeBytes = buildThirdPartyNotices(resolvedRoot);
  const stagedManifests = [];
  const stagedByName = new Map();

  for (const dir of packageDirectories) {
    const sourceDirectory = path.join(resolvedRoot, "packages", dir);
    const destinationDirectory = path.join(stageRoot, dir);
    mkdirSync(destinationDirectory, { recursive: true });

    const sourceManifest = JSON.parse(readFileSync(path.join(sourceDirectory, "package.json"), "utf8"));
    const candidateManifest = structuredClone(sourceManifest);
    candidateManifest.version = version;
    candidateManifest.private = false;
    delete candidateManifest.scripts;
    delete candidateManifest.devDependencies;

    for (const field of ["dependencies", "peerDependencies", "optionalDependencies"]) {
      if (!candidateManifest[field]) continue;
      for (const dependencyName of Object.keys(candidateManifest[field])) {
        if (dependencyName.startsWith("@surfaceloom/")) {
          candidateManifest[field][dependencyName] = version;
        }
      }
    }

    const declaredAssets = sourceManifest.files ?? ["dist"];
    for (const asset of declaredAssets) {
      const assetPath = path.join(sourceDirectory, asset);
      if (!existsSync(assetPath)) fail("missingAsset", `Missing declared asset ${asset} in ${dir}.`);
      cpSync(assetPath, path.join(destinationDirectory, asset), { recursive: true });
    }
    cpSync(path.join(sourceDirectory, "README.md"), path.join(destinationDirectory, "README.md"));
    cpSync(path.join(resolvedRoot, "LICENSE"), path.join(destinationDirectory, "LICENSE"));

    const files = new Set([...declaredAssets, "README.md", "LICENSE"]);
    const hasExternalDependency = ["dependencies", "peerDependencies", "optionalDependencies"].some(
      (field) => Object.keys(candidateManifest[field] ?? {}).some((dep) => !dep.startsWith("@surfaceloom/")),
    );
    if (hasExternalDependency) {
      files.add("THIRD_PARTY_NOTICES.json");
      writeFileSync(path.join(destinationDirectory, "THIRD_PARTY_NOTICES.json"), noticeBytes);
    }
    candidateManifest.files = [...files];
    writeFileSync(
      path.join(destinationDirectory, "package.json"),
      `${JSON.stringify(candidateManifest, null, 2)}\n`,
      "utf8",
    );

    stagedManifests.push(candidateManifest);
    stagedByName.set(candidateManifest.name, { dir, destinationDirectory, candidateManifest });
  }

  const descriptors = stagedManifests.map(packageDescriptor);
  const graph = validatePackageSet(descriptors, { allowLocalDependencies: false });
  const env = npmCacheDirectory
    ? { ...process.env, NPM_CONFIG_CACHE: path.resolve(npmCacheDirectory) }
    : process.env;

  const candidates = [];
  for (const packageName of graph.buildOrder) {
    const { dir, destinationDirectory } = stagedByName.get(packageName);
    execFileSync("npm", ["pack", "--silent", "--pack-destination", packRoot], {
      cwd: destinationDirectory,
      stdio: ["ignore", "pipe", "pipe"],
      env,
    });
    const archiveName = `surfaceloom-${dir}-${version}.tgz`;
    const tarballPath = path.join(packRoot, archiveName);
    const bytes = readFileSync(tarballPath);
    const receipt = scanArtifact(bytes, { kind: "tgz", path: `packs/${archiveName}` });
    candidates.push(Object.freeze({
      name: packageName,
      version,
      tarballPath,
      byteLength: receipt.byteLength,
      entryCount: receipt.entryCount,
      sha256: receipt.artifactDigest.value,
    }));
  }

  return Object.freeze({ version, buildOrder: graph.buildOrder, candidates: Object.freeze(candidates) });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const version = process.argv[2] ?? "0.2.0-alpha.2";
  const out = process.argv[3];
  if (!out) {
    process.stderr.write("Usage: node scripts/release/pack-npm-candidates.mjs <version> <output-dir>\n");
    process.exit(2);
  }
  const result = packNpmCandidates({ repositoryRoot: repo, outputDirectory: out, releaseVersion: version });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}
