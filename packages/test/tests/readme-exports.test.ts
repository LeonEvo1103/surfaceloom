import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import * as api from "@surfaceloom/test";

function examples(markdown: string) {
  return Array.from(markdown.matchAll(/^```(?:ts|typescript|js|javascript)\s*\n([\s\S]*?)^```/gmu),
    ([, code]) => ts.createSourceFile("example.ts", code!, ts.ScriptTarget.Latest, true));
}

function imports(file: ts.SourceFile) {
  return file.statements.filter(ts.isImportDeclaration).filter(node =>
    ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text === "@surfaceloom/test");
}

function checkRuntimeExports(file: ts.SourceFile) {
  for (const node of imports(file)) {
    const clause = node.importClause;
    if (!clause || clause.isTypeOnly) continue;
    if (clause.name) assert.ok(Object.hasOwn(api, "default"), "Missing default export");
    const bindings = clause.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    for (const item of bindings.elements) {
      const name = (item.propertyName ?? item.name).text;
      if (!item.isTypeOnly) assert.ok(Object.hasOwn(api, name), `Missing runtime export: ${name}`);
    }
  }
}

test("README imports resolve through the built package root and the observation example typechecks", async () => {
  const files = examples(await readFile(new URL("../README.md", import.meta.url), "utf8"));
  files.forEach(checkRuntimeExports);
  const blocks = files.filter(file => imports(file).length);
  assert.ok(blocks.length >= 5);
  const observation = blocks.find(file => file.text.includes("assertObservation("));
  assert.ok(observation);
  const source = blocks.map(file => file === observation
    ? `declare const context: import("@surfaceloom/test").CaseContext;
       declare const agent: { readRun(): Promise<{ state: string }> };
       ${file.text}`
    : imports(file).map(node => node.getText()).join("\n"));
  const options: ts.CompilerOptions = { module: ts.ModuleKind.NodeNext, target: ts.ScriptTarget.ES2022,
    strict: true, skipLibCheck: true, noEmit: true, verbatimModuleSyntax: true };
  const host = ts.createCompilerHost(options);
  const read = host.readFile;
  const names = source.map((_, index) => path.resolve(`readme-example-${index}.mts`));
  host.readFile = name => source[names.indexOf(path.resolve(name))] ?? read(name);
  const program = ts.createProgram(names, options, host);
  const errors = ts.getPreEmitDiagnostics(program);
  assert.equal(errors.length, 0, ts.formatDiagnostics(errors, host));
});

test("README check catches stale runtime imports even under an alias", () => {
  const [file] = examples('```ts\nimport { observationAvailable as read } from "@surfaceloom/test";\n```');
  assert.throws(() => checkRuntimeExports(file!), /Missing runtime export: observationAvailable/u);
});
