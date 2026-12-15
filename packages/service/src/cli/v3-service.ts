import type { CaseDefinitionV3 } from "@surfaceloom/test";
import { TestCatalog } from "../catalog.js";
import type { RegisteredSurfaceLoomV3Test, SurfaceLoomV3CaseOptions,
  SurfaceLoomV3ResolveContext } from "../executors/surfaceloom-v3/index.js";
import type { TestRequirements } from "../test-definition.js";

export interface V3ServiceEntry {
  readonly testId: string;
  readonly definition: CaseDefinitionV3;
  readonly requirements: TestRequirements;
  options(context: SurfaceLoomV3ResolveContext): SurfaceLoomV3CaseOptions | Promise<SurfaceLoomV3CaseOptions>;
}

const artifacts = [
  { name: "report.json", mediaType: "application/json", required: true },
  { name: "index.html", mediaType: "text/html", required: true },
  { name: "ai-review.md", mediaType: "text/markdown", required: true },
  { name: "complete.json", mediaType: "application/json", required: true },
];

export function registerV3(entries: readonly V3ServiceEntry[]) {
  const executorId = entries.length ? "cli.v3" : "cli.empty";
  const catalog = new TestCatalog();
  const registrations: RegisteredSurfaceLoomV3Test[] = [];
  for (const entry of entries) {
    const { testId, definition, requirements, options } = entry;
    const { spec } = definition;
    if (typeof options !== "function" || typeof definition.run !== "function") {
      throw new TypeError(`Invalid v3 registration for ${testId}.`);
    }
    catalog.register({
      schemaVersion: 1, testId, title: spec.name, description: spec.intent,
      caseSpecs: [{ id: spec.id }], effect: spec.sideEffect, requirements,
      coverage: { includes: [spec.suite.id], exclusions: [] },
      parameters: { type: "object", properties: {}, required: [], additionalProperties: false },
      runtime: { executorId, kind: "surfaceloom-v3" },
      output: { resultFormat: "surfaceloom.run-result/v1", artifacts },
    });
    registrations.push({ testId, caseSpecId: spec.id,
      resolve: async context => ({ definition, options: await options.call(entry, context) }) });
  }
  return { executorId, catalog, registrations };
}
