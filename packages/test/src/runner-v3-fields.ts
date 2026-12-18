import { types } from "node:util";
import path from "node:path";
import { jsonSnapshot } from "./evidence/json-data.js";

export function stringArray(input: unknown, label: string): readonly string[] {
  const values = items(input, label);
  if (values.some((value) => typeof value !== "string")) throw new Error(`${label} must contain strings.`);
  return Object.freeze(values as string[]);
}

export type Descriptors = Record<PropertyKey, PropertyDescriptor>;

export function record(input: unknown, label: string, allowed: readonly string[]): Descriptors {
  if (typeof input !== "object" || input === null || types.isProxy(input)
      || Object.getPrototypeOf(input) !== Object.prototype) {
    throw new Error(`${label} must be a plain data object.`);
  }
  const descriptors = Object.getOwnPropertyDescriptors(input);
  if (Reflect.ownKeys(descriptors).some((key) => typeof key !== "string" || !allowed.includes(key))) {
    throw new Error(`${label} contains unknown metadata.`);
  }
  return descriptors;
}

export function required(input: Descriptors, name: string, label: string): unknown {
  const value = optional(input, name, label);
  if (value === undefined) throw new Error(`${label}.${name} is required.`);
  return value;
}

export function optional(input: Descriptors, name: string, label: string): unknown {
  const descriptor = input[name];
  if (descriptor === undefined) return undefined;
  if (!("value" in descriptor) || !descriptor.enumerable) {
    throw new Error(`${label}.${name} must be an enumerable data field.`);
  }
  return descriptor.value;
}

export function items(input: unknown, label: string): unknown[] {
  if (typeof input !== "object" || input === null || types.isProxy(input) || !Array.isArray(input)
      || Object.getPrototypeOf(input) !== Array.prototype) throw new Error(`${label} must be a plain array.`);
  const descriptors = Object.getOwnPropertyDescriptors(input);
  const length = Object.getOwnPropertyDescriptor(input, "length");
  if (length === undefined || !("value" in length) || !Number.isSafeInteger(length.value)
      || (length.value as number) > 10_000) throw new Error(`${label} is not a bounded array.`);
  const size = length.value as number;
  const allowed = new Set(["length", ...Array.from({ length: size }, (_unused, index) => String(index))]);
  if (Reflect.ownKeys(descriptors).some((key) => typeof key !== "string" || !allowed.has(key))) {
    throw new Error(`${label} contains custom fields.`);
  }
  return Array.from({ length: size }, (_unused, index) => {
    const descriptor = descriptors[String(index)];
    if (descriptor === undefined || !("value" in descriptor) || !descriptor.enumerable) {
      throw new Error(`${label}[${index}] is a hole or accessor.`);
    }
    return descriptor.value;
  });
}

export function exactJson<T>(input: unknown, label: string, allowed: readonly string[]): T {
  record(input, label, allowed);
  return jsonSnapshot(input, label) as T;
}

export function absolutePath(input: unknown, label: string): string {
  if (typeof input !== "string" || input.length === 0) throw new Error(`${label} must be a path.`);
  return path.resolve(input);
}
