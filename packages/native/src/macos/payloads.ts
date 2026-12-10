import type { JsonObject, JsonValue } from "../contracts.js";
import type { MacOSAxLocator, MacOSWaitOptions } from "./contracts.js";

export function locatorPayload(locator: MacOSAxLocator): JsonObject {
  return Object.freeze({
    backend: "ax",
    ...(locator.identifier === undefined ? {} : { identifier: locator.identifier }),
    ...(locator.role === undefined ? {} : { role: locator.role }),
    ...(locator.title === undefined ? {} : { title: locator.title }),
  }) as JsonObject;
}

export function waitPayload(wait: MacOSWaitOptions): JsonObject {
  return Object.freeze({ timeoutMs: wait.timeoutMs, pollIntervalMs: wait.pollIntervalMs });
}

export function jsonStringArray(values: readonly string[]): readonly JsonValue[] {
  return Object.freeze([...values]);
}

export function jsonEnvironment(values: Readonly<Record<string, string>>): JsonObject {
  return Object.freeze({ ...values });
}
