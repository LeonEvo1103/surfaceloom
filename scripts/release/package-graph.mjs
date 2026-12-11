import { releasePackageNames, strictSemverPattern } from "./constants.mjs";
import { dictionary, fail, list, record, sameJson, string } from "./shape.mjs";

const packageFields = [
  "name", "version", "dependencies", "peerDependencies", "peerDependenciesMeta",
  "optionalDependencies", "exports", "bin", "assets", "license",
];
const sourceManifestFields = [
  "name", "version", "license", "private", "repository", "type", "main", "types",
  "exports", "bin", "files", "scripts", "dependencies", "peerDependencies",
  "peerDependenciesMeta", "optionalDependencies", "devDependencies", "engines",
  "description", "keywords", "homepage", "bugs", "mcpName",
];

export function packageDescriptor(packageJson) {
  const source = record(packageJson, "package manifest", sourceManifestFields, ["name", "version", "license"]);
  if (source.description !== undefined) string(source.description, "description", /\S/u);
  if (source.keywords !== undefined) {
    const keywords = list(source.keywords, "keywords", { min: 1 })
      .map(value => string(value, "keyword", /\S/u));
    if (new Set(keywords).size !== keywords.length) fail("duplicateKeyword", "keywords must be unique.");
  }
  if (source.homepage !== undefined) httpsUrl(source.homepage, "homepage");
  if (source.bugs !== undefined) httpsUrl(record(source.bugs, "bugs", ["url"]).url, "bugs.url");
  if (source.mcpName !== undefined) {
    string(source.mcpName, "mcpName", /^io\.github\.[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u);
  }
  const peerDependencies = dependencyMap(source.peerDependencies, "peerDependencies");
  return Object.freeze({
    name: string(source.name, "package name"),
    version: string(source.version, "package version", strictSemverPattern),
    dependencies: dependencyMap(source.dependencies, "dependencies"),
    peerDependencies,
    peerDependenciesMeta: peerDependencyMetadata(
      source.peerDependenciesMeta, peerDependencies, "peerDependenciesMeta"),
    optionalDependencies: dependencyMap(source.optionalDependencies, "optionalDependencies"),
    exports: jsonValue(source.exports ?? {}, "exports"),
    bin: jsonValue(source.bin ?? {}, "bin"),
    assets: Object.freeze(list(source.files ?? [], "files").map((entry, index) =>
      string(entry, `files[${index}]`))),
    license: string(source.license, "package license"),
  });
}

export function validatePackageSet(value, { allowLocalDependencies, packageNames = releasePackageNames }) {
  const packages = list(value, "packages");
  if (packages.length !== packageNames.length) {
    fail("packageCount", `Release must contain exactly ${packageNames.length} packages.`);
  }
  const byName = new Map();
  for (const [index, input] of packages.entries()) {
    const item = record(input, `packages[${index}]`, packageFields);
    string(item.name, `packages[${index}].name`);
    string(item.version, `packages[${index}].version`, strictSemverPattern);
    for (const field of ["dependencies", "peerDependencies", "optionalDependencies"]) {
      item[field] = dependencyMap(item[field], `${item.name}.${field}`);
      if (!allowLocalDependencies) {
        for (const range of Object.values(item[field])) {
          if (/^(?:file|link|workspace):/u.test(range)) fail("localDependency", "Final package dependencies must be publishable.");
        }
      }
    }
    item.peerDependenciesMeta = peerDependencyMetadata(
      item.peerDependenciesMeta, item.peerDependencies, `${item.name}.peerDependenciesMeta`);
    item.exports = jsonValue(item.exports, `${item.name}.exports`);
    item.bin = jsonValue(item.bin, `${item.name}.bin`);
    const assets = list(item.assets, `${item.name}.assets`);
    const assetNames = assets.map((entry, index) => string(entry, `${item.name}.assets[${index}]`));
    if (new Set(assetNames).size !== assetNames.length) fail("duplicateAsset", `${item.name}.assets contains duplicates.`);
    if (string(item.license, `${item.name}.license`) !== "MIT") fail("packageLicense", `${item.name} must declare MIT.`);
    if (byName.has(item.name)) fail("duplicatePackage", `Duplicate package ${item.name}.`);
    byName.set(item.name, item);
  }
  for (const name of packageNames) {
    if (!byName.has(name)) fail("missingPackage", `Missing release package ${name}.`);
  }
  for (const name of byName.keys()) {
    if (!packageNames.includes(name)) fail("unexpectedPackage", `Unexpected release package ${name}.`);
  }
  if (!allowLocalDependencies) {
    for (const item of packages) {
      for (const field of ["dependencies", "peerDependencies", "optionalDependencies"]) {
        for (const [name, range] of Object.entries(item[field])) {
          const dependency = byName.get(name);
          if (dependency !== undefined && range !== dependency.version) {
            fail("dependencyVersion", `${item.name} must pin ${name} to ${dependency.version}.`);
          }
        }
      }
    }
  }
  return { packages, byName, buildOrder: topologicalOrder(byName, packageNames) };
}

export function assertPackageSnapshotMatches(actual, expected) {
  if (!sameJson(actual, expected)) fail("packageMismatch", "Plan and manifest package snapshots differ.");
}

export function localDependencyBlockers(packages) {
  const blockers = [];
  for (const item of packages) {
    for (const field of ["dependencies", "peerDependencies", "optionalDependencies"]) {
      for (const [name, range] of Object.entries(item[field])) {
        if (/^(?:file|link|workspace):/u.test(range)) blockers.push(`${item.name}:${field}:${name}:${range}`);
      }
    }
  }
  return blockers.sort();
}

function topologicalOrder(byName, packageNames) {
  const visiting = new Set();
  const visited = new Set();
  const output = [];
  const visit = (name) => {
    if (visiting.has(name)) fail("dependencyCycle", `Release package dependency cycle includes ${name}.`);
    if (visited.has(name)) return;
    visiting.add(name);
    const item = byName.get(name);
    for (const field of ["dependencies", "peerDependencies", "optionalDependencies"]) {
      for (const dependency of Object.keys(item[field]).sort()) {
        if (dependency.startsWith("@surfaceloom/") && !byName.has(dependency)) {
          fail("missingPackageDependency", `${name} depends on absent ${dependency}.`);
        }
        if (byName.has(dependency)) visit(dependency);
      }
    }
    visiting.delete(name);
    visited.add(name);
    output.push(name);
  };
  for (const name of packageNames) visit(name);
  return Object.freeze(output);
}

function dependencyMap(value, label) {
  if (value === undefined) return Object.freeze({});
  const input = dictionary(value, label);
  const output = Object.create(null);
  for (const [name, range] of Object.entries(input)) output[string(name, `${label} name`)] = string(range, `${label}.${name}`);
  return Object.freeze(output);
}

function peerDependencyMetadata(value, peerDependencies, label) {
  if (value === undefined) return Object.freeze({});
  const input = dictionary(value, label);
  const output = Object.create(null);
  for (const [name, value] of Object.entries(input)) {
    string(name, `${label} name`);
    if (!Object.hasOwn(peerDependencies, name)) {
      fail("unknownPeerMetadata", `${label}.${name} does not name a declared peer dependency.`);
    }
    const metadata = record(value, `${label}.${name}`, ["optional"]);
    if (typeof metadata.optional !== "boolean") {
      fail("invalidPeerMetadata", `${label}.${name}.optional must be boolean.`);
    }
    output[name] = Object.freeze({ optional: metadata.optional });
  }
  return Object.freeze(output);
}

function jsonValue(value, label, seen = new Set()) {
  if (value === null || typeof value === "string" || typeof value === "boolean"
      || (typeof value === "number" && Number.isFinite(value))) return value;
  if (seen.has(value)) fail("invalidPackageMetadata", `${label} contains a cycle.`);
  seen.add(value);
  if (Array.isArray(value)) return Object.freeze(value.map((entry, index) => jsonValue(entry, `${label}[${index}]`, seen)));
  const input = dictionary(value, label);
  const output = Object.create(null);
  for (const [key, entry] of Object.entries(input)) output[key] = jsonValue(entry, `${label}.${key}`, seen);
  seen.delete(value);
  return Object.freeze(output);
}

function httpsUrl(value, label) {
  string(value, label);
  let url;
  try { url = new URL(value); } catch { fail("invalidUrl", `${label} must be an https URL.`); }
  if (url.protocol !== "https:") fail("invalidUrl", `${label} must be an https URL.`);
}
