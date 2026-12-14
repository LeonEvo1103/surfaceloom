import { resolveBrowserLaunchOptions } from "../adapter/browser-launch.mjs";
import assert from "node:assert/strict";
import { createPlaywrightBrowserRunOptions } from "@surfaceloom/browser-playwright/v3";
import { createHttpLedger, defineCaseV3, runCaseV3 } from "@surfaceloom/test";
import { caseSpec, resource } from "./cases.mjs";
import { exercise } from "./fixture.mjs";
import { verifyCriteria } from "./sl-checks.mjs";

const effects = [
  ["browser.session", "execute", "local", "unknown"],
  ["browser.navigate", "write", "external", "unknown"],
  ["browser.click", "write", "local", "unknown"],
  ["browser.waitVisible", "read", "local", "notNeeded"],
  ["browser.readText", "read", "local", "notNeeded"],
  [resource, "execute", "local", "resettable"],
].map(([resource, operation, boundary, recovery]) => ({
  resource,
  operation,
  boundary,
  recovery,
  securitySensitive: false,
}));
const grants = effects.map((effect) => ({
  resource: effect.resource,
  operations: [effect.operation],
  boundaries: [effect.boundary],
  allowUnknownRecovery: effect.recovery === "unknown",
}));

function ui(page) {
  const locator = (value) => ({ kind: "testId", key: value, value });
  return {
    open: (url) => page.perform({ kind: "navigate", url }),
    stop: () => page.perform({ kind: "click", locator: locator("stop") }),
    state: async () => {
      await page.perform({ kind: "waitVisible", locator: locator("state") });
      return page.perform({ kind: "readText", locator: locator("state") });
    },
  };
}

export async function slAttempt(variant, outputDirectory) {
  const spec = caseSpec(variant);
  let checks;
  const definition = defineCaseV3({
    spec,
    async run(ctx) {
      const ledger = await createHttpLedger(ctx, {
        resource,
        extractRunId: ({ headers }) => headers["x-run"],
        snippetBytes: variant === "truncated" ? 2 : 0,
      });
      const facts = await exercise(variant, ledger, ui(ctx.surface("page")));
      ctx.evidence.submit({
        id: "worker.finished",
        artifactId: "executor",
        correlationId: facts.runId,
        content: { kind: "trace", schemaVersion: "executor.v1", trace: facts },
      });
      const inbox = ledger.bind(facts.runId);
      if (facts.drain) await inbox.seal(facts.drain);
      const reader = variant.startsWith("missing-")
        ? () => ({ state: "unknown", reason: "Missing inbox" })
        : variant === "read-error"
          ? () => {
              throw new Error("Inbox offline");
            }
          : inbox.readExternalEffects;
      checks = await verifyCriteria(ctx, spec, facts, reader, inbox.barrier, variant);
    },
  });
  const result = await runCaseV3(
    definition,
    createPlaywrightBrowserRunOptions({
      spec,
      outputDirectory,
      browser: { ...(await resolveBrowserLaunchOptions()), timeoutMs: 5000 },
      run: { id: spec.id, title: spec.name, app: { id: "multistep", name: "Local agent" } },
      effects,
      policy: { maximumSideEffect: "externalEffect", grants },
      budgets: { executionTimeoutMs: 15000, cleanupTimeoutMs: 5000 },
    }),
  );
  const attempt = result.bundle.report.tests[0].attempts.items[0].result;
  assert.equal(result.cleanup.status, "passed");
  assert.ok(checks, JSON.stringify(attempt.error));
  assert.equal(result.exitCode, Number(checks.some((item) => item !== "pass")));
  const infra = checks.some((item) => item === "unknown" || item === "read-failed");
  assert.equal(result.failureOrigin, infra ? "infrastructure" : result.exitCode ? "business" : null);
  for (const [index, criterion] of spec.acceptanceCriteria.entries()) {
    const step = attempt.steps.find((item) => item.criterionIds?.includes(criterion.id));
    assert.equal(step?.status, checks[index] === "pass" ? "passed" : "failed");
  }
  assert.ok(attempt.steps.every((step) => step.status !== "failed" || step.criterionIds?.length));
  return checks;
}
