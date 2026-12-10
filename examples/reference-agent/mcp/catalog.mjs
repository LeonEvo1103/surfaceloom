import { validateTestDefinition } from "@surfaceloom/service";

import { resolveBrowserLaunchOptions } from "../adapter/browser-launch.mjs";
import { referenceAgentBrowserRunOptions } from "../adapter/v3-browser-run-options.mjs";
import { createFaultMatrixCase } from "../fault-matrix/cases.mjs";
import {
  browserHostId as faultBrowserHostId,
  browserSurfaceId as faultBrowserSurfaceId,
  evidenceArtifactId as faultEvidenceArtifactId,
  faultMatrixCases,
  faultMatrixRun,
  runnerHostId as faultRunnerHostId,
} from "../fault-matrix/matrix.mjs";
import { createShowcaseCase } from "../showcase/cases.mjs";
import {
  browserHostId as showcaseBrowserHostId,
  browserSurfaceId as showcaseBrowserSurfaceId,
  probeArtifactId as showcaseProbeArtifactId,
  runnerHostId as showcaseRunnerHostId,
  showcaseCases,
  showcaseRun,
} from "../showcase/matrix.mjs";

export const referenceAgentMcpExecutorId = "reference-agent.v3";

const standardBundleArtifacts = Object.freeze([
  Object.freeze({ name: "report.json", mediaType: "application/json", required: true }),
  Object.freeze({ name: "index.html", mediaType: "text/html", required: true }),
  Object.freeze({ name: "ai-review.md", mediaType: "text/markdown", required: true }),
  Object.freeze({ name: "complete.json", mediaType: "application/json", required: true }),
]);

export function showcaseTestId(key) {
  return `service-test:showcase/${key}`;
}

export function faultMatrixTestId(key) {
  return `service-test:fault-matrix/${key}`;
}

export function createReferenceAgentMcpCatalog({ launchOptions } = {}) {
  let browserPromise;
  const getBrowser = () => {
    if (launchOptions !== undefined) return Promise.resolve(launchOptions);
    browserPromise ??= resolveBrowserLaunchOptions().catch((error) => {
      browserPromise = undefined;
      throw error;
    });
    return browserPromise;
  };

  const definitions = [];
  const registrations = [];

  for (const entry of showcaseCases) {
    const testId = showcaseTestId(entry.key);
    const definition = createShowcaseCase(entry);
    definitions.push(buildV3TestDefinition({
      testId,
      title: `M1 approval showcase: ${entry.key}`,
      description: `Run real-browser reference-agent approval Case ${definition.spec.id} (${entry.key}).`,
      spec: definition.spec,
      tags: ["showcase", "approval", entry.key],
    }));
    registrations.push(Object.freeze({
      testId,
      caseSpecId: definition.spec.id,
      resolve: async () => {
        const browser = await getBrowser();
        return {
          definition,
          options: stripServiceOwnedRunFields(referenceAgentBrowserRunOptions({
            spec: definition.spec,
            run: showcaseRun,
            reportRunId: "service-bound",
            runnerHostId: showcaseRunnerHostId,
            browserHostId: showcaseBrowserHostId,
            browserSurfaceId: showcaseBrowserSurfaceId,
            requiredArtifactId: showcaseProbeArtifactId,
            requireComplete: !entry.incomplete,
            stagingDirectory: "/service-bound",
            outputDirectory: "/service-bound",
            browser,
          })),
        };
      },
    }));
  }

  // Exclude `cleanup-unconfirmed` from long-lived MCP server catalogs because that
  // harness-only row disables `releaseOnClose` until an external `recover()` hook runs.
  for (const entry of faultMatrixCases.filter((item) => !item.cleanupUnconfirmed)) {
    const testId = faultMatrixTestId(entry.key);
    const sample = createFaultMatrixCase(entry);
    definitions.push(buildV3TestDefinition({
      testId,
      title: `P3-088 fault matrix: ${entry.key}`,
      description: `Run real-browser reference-agent fault-matrix Case ${sample.definition.spec.id} (${entry.key}).`,
      spec: sample.definition.spec,
      tags: ["fault-matrix", entry.key],
    }));
    registrations.push(Object.freeze({
      testId,
      caseSpecId: sample.definition.spec.id,
      resolve: async () => {
        const browser = await getBrowser();
        const fresh = createFaultMatrixCase(entry);
        return {
          definition: fresh.definition,
          options: stripServiceOwnedRunFields(referenceAgentBrowserRunOptions({
            spec: fresh.definition.spec,
            run: faultMatrixRun,
            reportRunId: "service-bound",
            runnerHostId: faultRunnerHostId,
            browserHostId: faultBrowserHostId,
            browserSurfaceId: faultBrowserSurfaceId,
            requiredArtifactId: faultEvidenceArtifactId,
            requireComplete: entry.incompleteEvidence !== true,
            stagingDirectory: "/service-bound",
            outputDirectory: "/service-bound",
            browser,
            executionTimeoutMs: 12_000,
            cleanupTimeoutMs: 5_000,
            runnerHostName: "SurfaceLoom fault-matrix runner",
          })),
        };
      },
    }));
  }

  return Object.freeze({
    executorId: referenceAgentMcpExecutorId,
    definitions: Object.freeze(definitions),
    registrations: Object.freeze(registrations),
  });
}

function buildV3TestDefinition({ testId, title, description, spec, tags }) {
  return validateTestDefinition({
    schemaVersion: 1,
    testId,
    title,
    description,
    caseSpecs: [{ id: spec.id }],
    coverage: { includes: ["reference-agent", "playwright", ...tags], exclusions: [] },
    parameters: { type: "object", properties: {}, required: [], additionalProperties: false },
    runtime: { executorId: referenceAgentMcpExecutorId, kind: "surfaceloom-v3" },
    effect: spec.sideEffect,
    requirements: {
      platforms: ["darwin", "linux", "win32"],
      capabilities: ["browser.navigate", "browser.dom.inspect", "browser.dom.invoke"],
      environment: [],
    },
    output: {
      resultFormat: "surfaceloom.run-result/v1",
      artifacts: standardBundleArtifacts,
    },
  });
}

function stripServiceOwnedRunFields(fullOptions) {
  const { id: _ignoredRunId, ...run } = fullOptions.run;
  const { stagingDirectory: _s, outputDirectory: _o, ...rest } = fullOptions;
  return Object.freeze({ ...rest, run: Object.freeze(run) });
}
