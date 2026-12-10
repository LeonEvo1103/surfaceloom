import path from "node:path";
import { types } from "node:util";

import type { MacOSAxLocator, MacOSDesktopCapability, MacOSWaitOptions } from "./contracts.js";
import { MacOSNativeError } from "./error.js";

const stablePattern = /^[A-Za-z0-9][A-Za-z0-9._:@-]*$/u;
const capabilitySet = new Set<MacOSDesktopCapability>([
  "app.launch", "app.attach", "app.terminate", "ui.inspect", "ui.invoke", "ui.set-value",
]);
const locatorKeys = ["identifier", "role", "title"] as const;

export function stableId(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 240 || !stablePattern.test(value)) {
    throw invalid(`${label} must be a stable identifier.`);
  }
  return value;
}

export function absolutePath(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 4_096
      || value.includes("\0") || value.includes("\r") || value.includes("\n") || !path.isAbsolute(value)) {
    throw invalid(`${label} must be an explicit absolute path.`);
  }
  return value;
}

export function timeout(value: unknown, fallback = 5_000): number {
  const resolved = value ?? fallback;
  if (typeof resolved !== "number" || !Number.isSafeInteger(resolved) || resolved < 0 || resolved > 120_000) {
    throw new MacOSNativeError("deadline", "macOS native timeout must be between 0 and 120000 ms.");
  }
  return resolved;
}

export function waitOptions(value: Partial<MacOSWaitOptions> | undefined,
  maximumMs: number): MacOSWaitOptions {
  const timeoutMs = Math.min(timeout(value?.timeoutMs, maximumMs), maximumMs);
  const pollIntervalMs = value?.pollIntervalMs ?? 50;
  if (!Number.isSafeInteger(pollIntervalMs) || pollIntervalMs < 1 || pollIntervalMs > 10_000) {
    throw invalid("macOS wait pollIntervalMs must be between 1 and 10000 ms.");
  }
  return Object.freeze({ timeoutMs, pollIntervalMs });
}

export function capabilities(values: readonly MacOSDesktopCapability[] | undefined):
readonly MacOSDesktopCapability[] {
  const source = values ?? [...capabilitySet];
  if (!Array.isArray(source) || types.isProxy(source)) throw invalid("Capabilities must be a plain array.");
  const result = source.map((value) => {
    if (!capabilitySet.has(value)) throw invalid(`Unsupported macOS capability '${String(value)}'.`);
    return value;
  });
  if (new Set(result).size !== result.length) throw invalid("macOS capabilities must be unique.");
  return Object.freeze(result);
}

export function strictLocator(value: MacOSAxLocator): MacOSAxLocator {
  if (typeof value !== "object" || value === null || types.isProxy(value)) {
    throw invalid("locator must be plain data.");
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw invalid("locator must be plain data.");
  const descriptors = Object.getOwnPropertyDescriptors(value);
  for (const key of Reflect.ownKeys(descriptors)) {
    if (typeof key !== "string" || !(locatorKeys as readonly string[]).includes(key)) {
      throw invalid("locator contains unknown fields.");
    }
    const descriptor = descriptors[key];
    if (descriptor === undefined || !("value" in descriptor) || !descriptor.enumerable) {
      throw invalid(`locator.${key} must be an enumerable data property.`);
    }
  }
  const identifier = optionalSingleLine(descriptors.identifier?.value, "locator.identifier", 512);
  const role = optionalSingleLine(descriptors.role?.value, "locator.role", 128);
  const title = optionalSingleLine(descriptors.title?.value, "locator.title", 1_024);
  if (identifier === undefined && role === undefined && title === undefined) {
    throw invalid("macOS locator must contain at least one stable AX selector.");
  }
  return Object.freeze({
    ...(identifier === undefined ? {} : { identifier }),
    ...(role === undefined ? {} : { role }),
    ...(title === undefined ? {} : { title }),
  });
}

export function exactRecord(value: unknown, label: string, keys: readonly string[]): Record<string, unknown> {
  if (typeof value !== "object" || value === null || types.isProxy(value)) throw invalid(`${label} must be plain data.`);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw invalid(`${label} must be plain data.`);
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(descriptors).some((key) => typeof key !== "string" || !keys.includes(key))) {
    throw invalid(`${label} contains unknown fields.`);
  }
  const result: Record<string, unknown> = Object.create(null);
  for (const key of keys) {
    const descriptor = descriptors[key];
    if (descriptor === undefined || !("value" in descriptor) || !descriptor.enumerable) {
      throw invalid(`${label}.${key} must be an enumerable data property.`);
    }
    result[key] = descriptor.value;
  }
  return result;
}

export function stringValue(value: unknown, label: string, allowEmpty = true): string {
  if (typeof value !== "string" || value.includes("\0") || (!allowEmpty && value.length === 0)) {
    throw invalid(`${label} must be a${allowEmpty ? "" : " non-empty"} string.`);
  }
  return value;
}

export function stringArray(value: unknown, label: string): readonly string[] {
  if (!Array.isArray(value) || types.isProxy(value) || value.length > 256) {
    throw invalid(`${label} must be a bounded array.`);
  }
  const result = value.map((item, index) => stringValue(item, `${label}[${index}]`, false));
  if (new Set(result).size !== result.length) throw invalid(`${label} must not contain duplicates.`);
  return Object.freeze(result);
}

export function integer(value: unknown, label: string, minimum = 0): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum) {
    throw invalid(`${label} must be an integer greater than or equal to ${minimum}.`);
  }
  return value;
}

export function booleanValue(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") throw invalid(`${label} must be boolean.`);
  return value;
}

export function nullableString(value: unknown, label: string): string | null {
  return value === null ? null : stringValue(value, label);
}

export function nullableBoolean(value: unknown, label: string): boolean | null {
  return value === null ? null : booleanValue(value, label);
}

function optionalSingleLine(value: unknown, label: string, maxUtf8Bytes: number): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.length === 0 || value.includes("\0")
      || value.includes("\r") || value.includes("\n") || Buffer.byteLength(value, "utf8") > maxUtf8Bytes) {
    throw invalid(`${label} must be a non-empty single-line string within ${maxUtf8Bytes} bytes.`);
  }
  return value;
}

function invalid(message: string): MacOSNativeError {
  return new MacOSNativeError("invalidPayload", message);
}
