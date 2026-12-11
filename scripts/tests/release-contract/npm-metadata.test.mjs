import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { releasePackageNames } from "../../release/constants.mjs";
import { packageDescriptor } from "../../release/package-graph.mjs";

const read = file => JSON.parse(readFileSync(file, "utf8"));
test("nine npm packages carry English metadata and consistent registry identity", () => {
  const server = read("server.json");
  assert.ok(server.description.length <= 100);
  assert.equal(server.version, "0.2.0-alpha.2");
  for (const name of releasePackageNames) {
    const folder = `packages/${name.split("/")[1]}`;
    const pkg = read(`${folder}/package.json`);
    assert.match(pkg.description, /^[\x20-\x7e]+$/u);
    assert.ok(pkg.description.length <= 140);
    assert.ok(pkg.keywords.length >= 6 && pkg.keywords.length <= 10);
    for (const keyword of pkg.keywords) assert.match(keyword, /^[a-z0-9-]+$/u);
    assert.equal(pkg.homepage, "https://leonevo1103.github.io/surfaceloom/");
    assert.equal(pkg.bugs.url, "https://github.com/LeonEvo1103/surfaceloom/issues");
    assert.equal(pkg.version, server.version);
    assert.equal(pkg.private, true);
    const lock = read(`${folder}/package-lock.json`);
    assert.equal(lock.version, pkg.version); assert.equal(lock.packages[""].version, pkg.version);
    for (const [dep, spec] of Object.entries(pkg.peerDependencies ?? {})) {
      if (dep.startsWith("@surfaceloom/")) {
        assert.equal(spec, pkg.version);
        assert.equal(lock.packages[""].peerDependencies?.[dep], pkg.version);
      }
    }
    packageDescriptor(pkg);
    if (name === "@surfaceloom/service") {
      assert.equal(pkg.mcpName, server.name);
      assert.equal(pkg.bin["surfaceloom-mcp"], "./dist/cli/bin.js");
      assert.equal(server.packages[0].version, pkg.version);
      assert.equal(server.packages[0].identifier, pkg.name);
    }
  }
});

test("optional source metadata is validated without changing frozen descriptor fields", () => {
  const base = { name: "@surfaceloom/core", version: "0.2.0-alpha.2", license: "MIT" };
  const valid = { description: "Core contracts", keywords: ["testing"], homepage: "https://example.com",
    bugs: { url: "https://example.com/issues" }, mcpName: "io.github.LeonEvo1103/surfaceloom" };
  assert.deepEqual(packageDescriptor({ ...base, ...valid }), packageDescriptor(base));
  for (const [field, values] of Object.entries({ description: ["", "  ", 3], keywords: [[], [""], ["x", "x"], "x"],
    homepage: ["http://example.com", "bad", 3], bugs: [{}, { url: "http://example.com" }, "url"],
    mcpName: ["surfaceloom", "io.github.a/b/c", 3] })) {
    for (const value of values) assert.throws(() => packageDescriptor({ ...base, [field]: value }));
  }
});
