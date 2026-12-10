#!/usr/bin/env node

import { execFile, spawn } from "node:child_process";
import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const gitMaxBuffer = 64 * 1024 * 1024;
const root = path.resolve(import.meta.dirname, "..");
const historyMode = process.argv.includes("--history");
const revisionIndex = process.argv.indexOf("--revision");
const revision = revisionIndex === -1 ? undefined : process.argv[revisionIndex + 1];
if (revisionIndex !== -1 && (revision === undefined || revision.startsWith("--"))) {
  throw new Error("--revision requires one Git revision.");
}
if (revision !== undefined && !historyMode) throw new Error("--revision requires --history.");
const forbiddenTerms = (process.env.SURFACELOOM_FORBIDDEN_TERMS ?? "")
  .split(",").map((value) => value.trim()).filter(Boolean);
const maximumBytes = 5 * 1024 * 1024;
const findings = [];
const rules = [
  ["private-key", /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/],
  ["github-token", /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/],
  ["provider-secret", /\b(?:sk-[A-Za-z0-9_-]{24,}|xox[baprs]-[A-Za-z0-9-]{20,})\b/],
  ["aws-access-key", /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
];
const forbiddenExtensions = new Set([".env", ".har", ".key", ".mobileprovision", ".p12", ".pem", ".sqlite", ".trace"]);
let scannedItems = 0;

if (historyMode) await scanHistory();
else await scanWorkingTree();

const result = {
  mode: historyMode ? "history" : "working-tree",
  ...(revision === undefined ? {} : { revision }),
  scannedItems,
  findings: findings.slice(0, 100),
  truncatedFindings: Math.max(0, findings.length - 100),
};
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
if (findings.length > 0) process.exitCode = 1;

async function scanWorkingTree() {
  const result = await run("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], {
    cwd: root,
    encoding: "buffer",
    maxBuffer: gitMaxBuffer,
  });
  const files = result.stdout.toString("utf8").split("\0").filter(Boolean);
  for (const relative of files) {
    const fullPath = path.join(root, relative);
    try {
      const info = await lstat(fullPath);
      if (info.isSymbolicLink()) {
        scannedItems += 1;
        checkPathOnly(relative);
        findings.push({ rule: "symlink-file", path: relative });
        continue;
      }
      if (!info.isFile()) continue;
      if (info.size > maximumBytes) {
        scannedItems += 1;
        checkPathOnly(relative);
        findings.push({ rule: "oversized-file", path: relative });
        continue;
      }
      const content = await readFile(fullPath);
      scan(relative, content);
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }
}

async function scanHistory() {
  const commits = await run("git", ["rev-list", revision ?? "--all"], { cwd: root, maxBuffer: gitMaxBuffer });
  for (const commitId of commits.stdout.split("\n").filter(Boolean)) {
    const metadata = await run("git", ["show", "--no-patch", "--format=%an%n%ae%n%cn%n%ce%n%B", commitId], {
      cwd: root,
      encoding: "buffer",
      maxBuffer: gitMaxBuffer,
    });
    scan(`<commit-metadata:${commitId.slice(0, 12)}>`, metadata.stdout);
  }
  const objects = await run("git", ["rev-list", "--objects", revision ?? "--all"], { cwd: root, maxBuffer: gitMaxBuffer });
  const objectPaths = new Map();
  for (const line of objects.stdout.split("\n")) {
    if (line === "") continue;
    const separator = line.indexOf(" ");
    const objectId = separator === -1 ? line : line.slice(0, separator);
    const relative = separator === -1 ? "<git-object>" : line.slice(separator + 1);
    if (!objectPaths.has(objectId)) objectPaths.set(objectId, relative);
  }
  const headers = await batchCheckObjects([...objectPaths.keys()]);
  for (const { objectId, type, size } of headers) {
    if (type !== "blob") continue;
    const relative = objectPaths.get(objectId) ?? "<git-object>";
    if (size > maximumBytes) {
      scannedItems += 1;
      checkPathOnly(relative);
      findings.push({ rule: "oversized-blob", path: relative });
      continue;
    }
    const content = await run("git", ["cat-file", "blob", objectId], { cwd: root, encoding: "buffer", maxBuffer: maximumBytes + 1 });
    scan(relative, content.stdout);
  }
}

function batchCheckObjects(objectIds) {
  if (objectIds.length === 0) return Promise.resolve([]);
  return new Promise((resolve, reject) => {
    const child = spawn("git", ["cat-file", "--batch-check"], { cwd: root, stdio: ["pipe", "pipe", "pipe"] });
    const stdout = [];
    const stderr = [];
    child.stdout.on("data", (chunk) => stdout.push(chunk));
    child.stderr.on("data", (chunk) => stderr.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`git cat-file --batch-check exited with ${code}: ${Buffer.concat(stderr).toString("utf8")}`));
        return;
      }
      const parsed = Buffer.concat(stdout).toString("utf8").split("\n").filter(Boolean).map((line) => {
        const [objectId, type, rawSize] = line.split(" ");
        return { objectId, type, size: Number(rawSize) };
      });
      resolve(parsed);
    });
    child.stdin.end(`${objectIds.join("\n")}\n`);
  });
}

function checkPathOnly(relative) {
  const extension = path.extname(relative).toLowerCase();
  if (forbiddenExtensions.has(extension) || path.basename(relative).startsWith(".env")) {
    findings.push({ rule: "forbidden-file-type", path: relative });
  }
  forbiddenTerms.forEach((term, index) => {
    if (relative.toLocaleLowerCase("en-US").includes(term.toLocaleLowerCase("en-US"))) {
      findings.push({ rule: `forbidden-term-${index + 1}`, path: relative });
    }
  });
}

function scan(relative, content) {
  scannedItems += 1;
  const extension = path.extname(relative).toLowerCase();
  if (forbiddenExtensions.has(extension) || path.basename(relative).startsWith(".env")) {
    findings.push({ rule: "forbidden-file-type", path: relative });
  }
  if (content.length > maximumBytes) findings.push({ rule: "oversized-file", path: relative });
  if (content.includes(0)) {
    findings.push({ rule: "binary-file", path: relative });
    return;
  }
  const text = content.toString("utf8");
  for (const [rule, pattern] of rules) if (pattern.test(text)) findings.push({ rule, path: relative });
  forbiddenTerms.forEach((term, index) => {
    const normalizedTerm = term.toLocaleLowerCase("en-US");
    if (relative.toLocaleLowerCase("en-US").includes(normalizedTerm)
      || text.toLocaleLowerCase("en-US").includes(normalizedTerm)) {
      findings.push({ rule: `forbidden-term-${index + 1}`, path: relative });
    }
  });
}
