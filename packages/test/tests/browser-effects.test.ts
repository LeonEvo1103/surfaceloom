import assert from "node:assert/strict";
import test from "node:test";
import { browserEffects, defineExecutionPlan, preflightExecution } from "../src/index.js";
import { browserActionEffect, browserLaunchEffect } from "../src/surfaces/effects.js";
import { spec } from "./support.js";

test("browserEffects includes exactly one session even without actions", () => {
  assert.deepEqual(browserEffects([]), [browserLaunchEffect]);
  assert.throws(() => browserEffects(["session" as never]), /Unknown browser action/);
});

test("browserEffects preserves first use and shares the runtime mapping for every action", () => {
  const kinds = ["navigate", "click", "fill", "waitVisible", "readText"] as const;
  const result = browserEffects([...kinds, ...kinds]);
  assert.deepEqual(result, [browserLaunchEffect, ...kinds.map((kind) => browserActionEffect({ kind }))]);
  assert.ok(Object.isFrozen(result) && result.every(Object.isFrozen));
  assert.equal("grants" in result, false);
});

test("browserEffects cannot authorize its declarations", () => {
  const plan = defineExecutionPlan({ spec: { ...spec(), sideEffect: "externalEffect" },
    requirements: { surfaces: {} }, effects: browserEffects(["navigate"]) });
  assert.throws(() => preflightExecution(plan, { platform: "web", host: { os: "linux" }, surfaces: {} },
    { maximumSideEffect: "externalEffect", grants: [] }), (error: unknown) =>
    error instanceof Error && "code" in error && error.code === "resourceDenied");
});
