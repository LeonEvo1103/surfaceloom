import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { lstat, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

import { parseStrictJson } from "../release/strict-json.mjs";

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const skillsRoot = path.join(repoRoot, "skills");
const expectedSkills = [
  "surfaceloom-adapter",
  "surfaceloom-audit",
  "surfaceloom-author",
  "surfaceloom-review",
  "surfaceloom-verify",
];
const maxSkillFileLines = 250;

async function readExpectedVersion() {
  const pkg = parseStrictJson(
    await readFile(path.join(repoRoot, "packages/test/package.json"), "utf8"),
  );
  assert.equal(typeof pkg.version, "string");
  assert.ok(pkg.version.length > 0);
  return pkg.version;
}

function parseFrontmatter(markdown) {
  const match = /^---\n([\s\S]*?)\n---\n/u.exec(markdown);
  assert.ok(match !== null, "SKILL.md must begin with YAML frontmatter.");
  const fields = new Map();
  let currentMap = null;
  for (const rawLine of match[1].split("\n")) {
    if (rawLine.trim() === "") continue;
    const nested = /^  ([a-zA-Z0-9_-]+):\s*(.+)$/u.exec(rawLine);
    if (nested !== null) {
      assert.ok(currentMap !== null, `Unexpected indented frontmatter line: ${rawLine}`);
      currentMap.set(nested[1], unquoteYaml(nested[2].trim()));
      continue;
    }
    const top = /^([a-zA-Z0-9_-]+):\s*(.*)$/u.exec(rawLine);
    assert.ok(top !== null, `Malformed frontmatter line: ${rawLine}`);
    if (top[2].trim() === "") {
      currentMap = new Map();
      fields.set(top[1], currentMap);
    } else {
      currentMap = null;
      fields.set(top[1], unquoteYaml(top[2].trim()));
    }
  }
  return fields;
}

function unquoteYaml(value) {
  if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
    return JSON.parse(value);
  }
  return value;
}

async function walkRegularFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    const stat = await lstat(fullPath);
    assert.equal(stat.isSymbolicLink(), false, `Symlinks are forbidden under skills/: ${fullPath}`);
    if (stat.isDirectory()) {
      files.push(...(await walkRegularFiles(fullPath)));
    } else {
      assert.equal(stat.isFile(), true, `Unexpected non-regular file: ${fullPath}`);
      files.push(fullPath);
    }
  }
  return files;
}

async function typecheckTemplateSource(sourceText) {
  const tscCli = path.join(repoRoot, "packages/test/node_modules/typescript/bin/tsc");
  const tempDir = await mkdtemp(path.join(tmpdir(), "surfaceloom-skill-tsc-"));
  try {
    const templateFile = path.join(tempDir, "template.ts");
    const tsconfigFile = path.join(tempDir, "tsconfig.json");
    await writeFile(templateFile, sourceText, "utf8");
    const tsconfig = {
      compilerOptions: {
        target: "ES2022",
        module: "NodeNext",
        moduleResolution: "NodeNext",
        noEmit: true,
        strict: true,
        noUncheckedIndexedAccess: true,
        exactOptionalPropertyTypes: true,
        noImplicitOverride: true,
        noFallthroughCasesInSwitch: true,
        skipLibCheck: true,
        types: ["node"],
        typeRoots: [path.join(repoRoot, "packages/test/node_modules/@types")],
        paths: {
          "@surfaceloom/native/*": [path.join(repoRoot, "packages/native/dist/*/index.d.ts")],
          "@surfaceloom/service": [path.join(repoRoot, "packages/service/dist/index.d.ts")],
          "@surfaceloom/service/*": [path.join(repoRoot, "packages/service/dist/*/index.d.ts")],
          "@surfaceloom/core": [path.join(repoRoot, "packages/core/dist/index.d.ts")],
          "@surfaceloom/reporter": [path.join(repoRoot, "packages/reporter/dist/index.d.ts")],
          "@surfaceloom/llm-judge": [path.join(repoRoot, "packages/llm-judge/dist/index.d.ts")],
          "@surfaceloom/test": [path.join(repoRoot, "packages/test/dist/index.d.ts")],
          "@surfaceloom/browser-playwright": [
            path.join(repoRoot, "packages/browser-playwright/dist/index.d.ts"),
          ],
          "@surfaceloom/browser-playwright/v3": [
            path.join(repoRoot, "packages/browser-playwright/dist/v3.d.ts"),
          ],
        },
      },
      files: ["./template.ts"],
    };
    await writeFile(tsconfigFile, JSON.stringify(tsconfig, null, 2), "utf8");
    return await execFileAsync(process.execPath, [tscCli, "-p", tsconfigFile], {
      cwd: tempDir,
      timeout: 30_000,
    });
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

test("official skills declare valid SKILL.md frontmatter, version parity, and <=250 lines", async () => {
  const expectedVersion = await readExpectedVersion();
  const directEntries = await readdir(skillsRoot, { withFileTypes: true });
  for (const entry of directEntries) assert.ok(entry.isDirectory(), entry.name);
  const entries = directEntries.map((entry) => entry.name).sort();
  assert.deepEqual(entries, expectedSkills);

  const allFiles = await walkRegularFiles(skillsRoot);
  for (const file of allFiles) {
    const text = await readFile(file, "utf8");
    const lineCount = text.endsWith("\n") ? text.split("\n").length - 1 : text.split("\n").length;
    assert.ok(
      lineCount <= maxSkillFileLines,
      `${path.relative(repoRoot, file)} has ${lineCount} lines (limit ${maxSkillFileLines}).`,
    );
  }

  for (const skillName of expectedSkills) {
    const skillPath = path.join(skillsRoot, skillName, "SKILL.md");
    const text = await readFile(skillPath, "utf8");
    const fm = parseFrontmatter(text);
    assert.equal(fm.get("name"), skillName);
    assert.equal(fm.get("license"), "MIT");
    const description = fm.get("description");
    assert.equal(typeof description, "string");
    assert.ok(description.length >= 40 && description.length <= 1024);
    const metadata = fm.get("metadata");
    assert.ok(metadata instanceof Map, `${skillName} frontmatter must declare metadata.`);
    assert.equal(metadata.get("version"), expectedVersion);
    assert.equal(metadata.get("repository"), "https://github.com/LeonEvo1103/surfaceloom");
  }
});

test("independent review links to its bundled review checklist", async () => {
  const root = path.join(skillsRoot, "surfaceloom-review");
  const reference = "references/review-checklist.md";
  assert.ok((await readFile(path.join(root, "SKILL.md"), "utf8")).includes(`](${reference})`));
  const checklist = await readFile(path.join(root, reference), "utf8");
  assert.ok(checklist.trim().length > 0);
});

test("execution-consistency audit links to its bundled audit patterns reference", async () => {
  const root = path.join(skillsRoot, "surfaceloom-audit");
  const reference = "references/audit-patterns.md";
  assert.ok((await readFile(path.join(root, "SKILL.md"), "utf8")).includes(`](${reference})`));
  const patterns = await readFile(path.join(root, reference), "utf8");
  assert.ok(patterns.trim().length > 0);
});

test("cross-client plugin manifests are strict JSON aligned with repository version and skills path", async () => {
  const expectedVersion = await readExpectedVersion();
  for (const relPath of [
    ".claude-plugin/plugin.json",
    ".cursor-plugin/plugin.json",
    ".codex-plugin/plugin.json",
  ]) {
    const fullPath = path.join(repoRoot, relPath);
    const stat = await lstat(fullPath);
    assert.equal(stat.isSymbolicLink(), false, relPath);
    const manifest = parseStrictJson(await readFile(fullPath, "utf8"));
    assert.equal(manifest.name, "surfaceloom", relPath);
    assert.equal(manifest.version, expectedVersion, relPath);
    assert.equal(manifest.license, "MIT", relPath);
    assert.equal(manifest.repository, "https://github.com/LeonEvo1103/surfaceloom", relPath);
    const description = manifest.interface?.longDescription ?? manifest.description;
    for (const name of expectedSkills) assert.ok(description.includes(name), `${relPath} omits ${name}`);
    assert.match(manifest.skills, /^\.\/skills\/?$/u, relPath);
  }

  const marketplacePath = path.join(repoRoot, ".claude-plugin/marketplace.json");
  assert.equal((await lstat(marketplacePath)).isSymbolicLink(), false);
  const marketplace = parseStrictJson(await readFile(marketplacePath, "utf8"));
  assert.deepEqual(Object.keys(marketplace).sort(), ["metadata", "name", "owner", "plugins"]);
  assert.deepEqual(Object.keys(marketplace.owner), ["name"]);
  assert.equal(marketplace.metadata.version, expectedVersion);
  assert.equal(marketplace.name, "surfaceloom");
  assert.equal(Array.isArray(marketplace.plugins), true);
  assert.equal(marketplace.plugins.length, 1);
  assert.equal(marketplace.plugins[0].name, "surfaceloom");
  assert.equal(marketplace.plugins[0].source, "./");
  assert.equal(marketplace.plugins[0].version, expectedVersion);
  assert.equal(marketplace.plugins[0].license, "MIT");
  for (const name of expectedSkills) assert.ok(marketplace.plugins[0].description.includes(name), name);

  const rootPluginPath = path.join(repoRoot, "plugin.json");
  assert.equal((await lstat(rootPluginPath)).isSymbolicLink(), false);
  const rootPlugin = parseStrictJson(await readFile(rootPluginPath, "utf8"));
  assert.equal(rootPlugin.$schema, "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json");
  assert.equal(rootPlugin.name, "surfaceloom");
  assert.equal(rootPlugin.version, expectedVersion);
  assert.equal(rootPlugin.license, "MIT");
  assert.equal(rootPlugin.repository, "https://github.com/LeonEvo1103/surfaceloom");
  assert.equal(rootPlugin.homepage, "https://leonevo1103.github.io/surfaceloom/");

  // The root Agent Plugin is intentionally skills-only: `@surfaceloom/service` requires a
  // repository-scoped `--module` path, so shipping a repo-agnostic root `mcp.json` would only
  // start an empty Case catalog.
  const rootMcpPath = path.join(repoRoot, "mcp.json");
  await assert.rejects(() => lstat(rootMcpPath), { code: "ENOENT" });
});

for (const template of [
  "surfaceloom-adapter/references/adapter-template.ts",
  "surfaceloom-author/references/browser-approval-template.ts",
  "surfaceloom-author/references/simple-chat-template.ts",
]) {
  test(`${template} typechecks against built @surfaceloom/* types`, async () => {
    await typecheckTemplateSource(await readFile(path.join(skillsRoot, template), "utf8"));
  });
}

test("adapter template runs the allow, deny and cancel controls through the package entry", async () => {
  const cwd = path.join(repoRoot, "packages/test");
  const cli = path.join(cwd, "node_modules/tsx/dist/cli.mjs");
  const source = await readFile(path.join(skillsRoot, "surfaceloom-adapter/references/adapter-template.ts"), "utf8");
  await execFileAsync(process.execPath, [cli, "--input-type=module", "--eval", source], { cwd, timeout: 30_000 });
});

test("template typecheck rejects drifted @surfaceloom/* API identifiers", async () => {
  const templatePath = path.join(
    skillsRoot,
    "surfaceloom-author/references/browser-approval-template.ts",
  );
  const source = await readFile(templatePath, "utf8");
  const drifted = source.replace("toHaveNoExternalEffect", "toHaveZeroExternalSideEffects");
  assert.notEqual(drifted, source);
  await assert.rejects(() => typecheckTemplateSource(drifted));
});

test("API import map runtime and type exports exist in built packages", async () => {
  const markdown = await readFile(path.join(skillsRoot, "surfaceloom-author/references/api-cheatsheet.md"), "utf8");
  const section = markdown.split("## Package Import Map")[1].split("\n## ")[0];
  let module;
  let packageName;
  let checked = 0;
  const typeImports = [];
  for (const line of section.split("\n")) {
    const heading = /^- \*\*`(@surfaceloom\/[^`]+)`/u.exec(line);
    if (heading) {
      packageName = heading[1];
      const [name, ...subpath] = packageName.slice("@surfaceloom/".length).split("/");
      const directory = path.join(repoRoot, "packages", name);
      const pkg = JSON.parse(await readFile(path.join(directory, "package.json"), "utf8"));
      const entry = pkg.exports[subpath.length ? `./${subpath.join("/")}` : "."].import;
      module = await import(pathToFileURL(path.join(directory, entry)).href);
    } else if (line.trimStart().startsWith("- Types:")) {
      const typeSymbols = [...line.matchAll(/`(\w+)`/gu)].map(([, symbol]) => symbol);
      typeImports.push([packageName, typeSymbols]);
    } else if (line.trimStart().startsWith("- ")) {
      for (const [, symbol] of line.matchAll(/`(\w+)`/gu)) {
        assert.ok(Object.hasOwn(module, symbol), `${packageName}: ${symbol}`);
        checked++;
      }
    }
  }
  assert.ok(checked > 0);
  assert.ok(typeImports.length > 0);
  const source = typeImports.map(([name, symbols]) => `import type { ${symbols.join(", ")} } from "${name}";`).join("\n");
  await typecheckTemplateSource(source);
  await assert.rejects(() => typecheckTemplateSource(source.replace("CaseSpec", "RenamedCaseSpec")));
});

test("author templates keep declarations independent and route by declared effects", async () => {
  const root = path.join(skillsRoot, "surfaceloom-author");
  const author = await readFile(path.join(root, "SKILL.md"), "utf8");
  assert.match(author, /declared effects/iu);
  assert.match(author, /never downgrade a side-effect Case to `expectReply`/iu);
  for (const name of ["simple-chat", "browser-approval"]) {
    const reference = `references/${name}-template.ts`;
    assert.ok(author.includes(`](${reference})`));
    const source = await readFile(path.join(root, reference), "utf8");
    assert.match(source, /browserEffects\(/u);
    assert.match(source, /policy: reviewedPolicy/u);
    assert.doesNotMatch(source, /grants\s*:|effects\.map/u);
    assert.match(source, name === "simple-chat" ? /await expectReply\(/u : /toHaveNoExternalEffect\(/u);
  }
});

test("chat template rejects stale or missing data on either side, including after reload", async () => {
  const cwd = path.join(repoRoot, "packages/test");
  const cli = path.join(cwd, "node_modules/tsx/dist/cli.mjs");
  const source = await readFile(path.join(skillsRoot, "surfaceloom-author/references/simple-chat-template.ts"), "utf8");
  const controls = `
    import assert from "node:assert/strict";
    const turn = { workspace: "w", session: "s", runId: "r", userMessageId: "u", answerId: "a" };
    const current = { ...turn, text: "expected" };
    let pair = [current, current];
    const read = bindReply(turn, async () => pair);
    assert.equal((await read()).state, "available");
    for (const key of Object.keys(turn)) {
      const old = { ...current, [key]: "old" };
      for (pair of [[old, current], [current, old], [old, old]]) {
        assert.equal((await read()).state, "unknown", key);
      }
    }
    pair = [current, undefined];
    assert.equal((await read()).state, "unknown");
    pair = [current, current];
    assert.equal((await read()).state, "available");
  `;
  await execFileAsync(process.execPath, [cli, "--input-type=module", "--eval", source + controls],
    { cwd, timeout: 30_000 });
});

test("review catches five requirement downgrades independently of the runner verdict", async () => {
  for (const name of ["SKILL.md", "references/review-checklist.md"]) {
    const guide = await readFile(path.join(skillsRoot, "surfaceloom-review", name), "utf8");
    for (const rule of [/autonomous.*names the tool/iu, /reload.*session and message identity/iu,
      /stop then continue.*another completed turn/iu, /allow once.*zero writes before approval/iu,
      /side-effect Case.*expectReply/iu, /full.*partial.*missing/iu, /runner verdict/iu]) {
      assert.match(guide, rule);
    }
  }
});

test("a non-zero exit code requires structured evidence before attributing failure", async () => {
  const adapter = await readFile(path.join(skillsRoot, "surfaceloom-adapter/SKILL.md"), "utf8");
  assert.match(adapter, /workspace.*session.*runId.*messageId.*answerId/u);
  assert.match(adapter, /never map.*non-zero exit code.*structured status.*documented exit semantics/iu);
  const verify = await readFile(path.join(skillsRoot, "surfaceloom-verify/SKILL.md"), "utf8");
  assert.doesNotMatch(verify, /Product defect caught|fix the (?:product|application)/iu);
  assert.match(verify, /confirm.*criterion.*evidence.*product.*harness.*test/iu);
  assert.match(verify, /non-zero exit code alone cannot establish tool failure or a product defect/iu);
});
