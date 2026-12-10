import type { NativeCodecContext, NativeResultCodec } from "../client/index.js";
import type { JsonValue, NativeHandle, NativeSessionDescriptor } from "../contracts.js";
import { assertHandleScope, validateNativeHandle, validateSessionDescriptor } from "../schema.js";
import type {
  MacOSActionKind, MacOSActionReceipt, MacOSAxLocator, MacOSElement, MacOSElementSnapshot,
  MacOSHostCapabilities, MacOSHostIdentity,
} from "./contracts.js";
import { MacOSNativeError } from "./error.js";
import {
  booleanValue, exactRecord, integer, nullableBoolean, nullableString, stringArray, stringValue,
} from "./validation.js";

export const macOSSessionCodec: NativeResultCodec<NativeSessionDescriptor> = Object.freeze({
  decode: (value: JsonValue, context: NativeCodecContext) => context.trackSession(validateSessionDescriptor(value)),
});

export const macOSHostCapabilitiesCodec: NativeResultCodec<MacOSHostCapabilities> = Object.freeze({
  decode(value: JsonValue): MacOSHostCapabilities {
    const input = exactRecord(value, "capabilities", [
      "protocolVersion", "platform", "architecture", "host", "accessibilityTrusted", "capabilities",
    ]);
    if (input.protocolVersion !== "1.0" || input.platform !== "macos") {
      throw new MacOSNativeError("invalidHandshake", "macOS capability identity does not match v1 AX.");
    }
    const architecture = stringValue(input.architecture, "capabilities.architecture", false);
    const host = decodeHostIdentity(input.host);
    const accessibilityTrusted = booleanValue(input.accessibilityTrusted, "capabilities.accessibilityTrusted");
    const capabilities = stringArray(input.capabilities, "capabilities.capabilities");
    return Object.freeze({
      protocolVersion: "1.0",
      platform: "macos",
      architecture,
      host,
      accessibilityTrusted,
      capabilities,
    });
  },
});

export function macOSElementCodec(session: Pick<NativeSessionDescriptor, "hostInstanceId" | "sessionId">,
  locator: MacOSAxLocator, rootHandleId: string): NativeResultCodec<MacOSElement> {
  return Object.freeze({
    decode(value: JsonValue, context: NativeCodecContext): MacOSElement {
      const { handle, snapshot } = decodeElementTuple(value, context.trackHandle, session);
      return Object.freeze({ handle, snapshot, locator, rootHandleId });
    },
  });
}

export interface MacOSElementTuple {
  readonly handle: NativeHandle;
  readonly snapshot: MacOSElementSnapshot;
}

export function macOSElementTupleCodec(
  session: Pick<NativeSessionDescriptor, "hostInstanceId" | "sessionId">,
  expectedHandle?: NativeHandle,
): NativeResultCodec<MacOSElementTuple> {
  return Object.freeze({
    decode: (value: JsonValue, context: NativeCodecContext) => {
      const result = decodeElementTuple(value, context.trackHandle, session);
      if (expectedHandle !== undefined && (result.handle.hostInstanceId !== expectedHandle.hostInstanceId
          || result.handle.sessionId !== expectedHandle.sessionId
          || result.handle.handleId !== expectedHandle.handleId)) {
        throw new MacOSNativeError("invalidResult", "Element result does not match the requested handle.");
      }
      return result;
    },
  });
}

export function macOSActionCodec(expectedAction: MacOSActionKind): NativeResultCodec<MacOSActionReceipt> {
  return Object.freeze({
    decode(value: JsonValue): MacOSActionReceipt {
      const input = exactRecord(value, "actionResult", ["action", "completed"]);
      if (input.action !== expectedAction || input.completed !== true) {
        throw new MacOSNativeError("invalidResult", "macOS action receipt does not match the requested action.");
      }
      return Object.freeze({ action: expectedAction, completed: true as const });
    },
  });
}

export function macOSTerminateCodec(expected: Readonly<{
  sessionId: string;
  processId: number | null;
}>): NativeResultCodec<Readonly<{ sessionId: string; processId: number; stopped: true }>> {
  return Object.freeze({
    decode(value: JsonValue) {
      const input = exactRecord(value, "terminate", ["sessionId", "processId", "stopped"]);
      const sessionId = stringValue(input.sessionId, "terminate.sessionId", false);
      const processId = integer(input.processId, "terminate.processId", 1);
      if (sessionId !== expected.sessionId || input.stopped !== true
          || (expected.processId !== null && processId !== expected.processId)) {
        throw new MacOSNativeError("invalidResult", "macOS termination proof does not match the active session.");
      }
      return Object.freeze({ sessionId, processId, stopped: true as const });
    },
  });
}

export function macOSReleaseCodec(expectedSessionId: string): NativeResultCodec<Readonly<{
  released: true; sessionId: string;
}>> {
  return Object.freeze({
    decode(value: JsonValue) {
      const input = exactRecord(value, "release", ["released", "sessionId"]);
      if (input.released !== true || input.sessionId !== expectedSessionId) {
        throw new MacOSNativeError("invalidResult", "Session release proof does not match the active session.");
      }
      return Object.freeze({ released: true as const, sessionId: expectedSessionId });
    },
  });
}

function decodeHostIdentity(value: unknown): MacOSHostIdentity {
  const input = exactRecord(value, "capabilities.host", [
    "hostInstanceId", "processId", "executableName", "bundleIdentifier",
  ]);
  return Object.freeze({
    hostInstanceId: stringValue(input.hostInstanceId, "capabilities.host.hostInstanceId", false),
    processId: integer(input.processId, "capabilities.host.processId", 1),
    executableName: stringValue(input.executableName, "capabilities.host.executableName", false),
    bundleIdentifier: nullableString(input.bundleIdentifier, "capabilities.host.bundleIdentifier"),
  });
}

function decodeSnapshot(value: unknown): MacOSElementSnapshot {
  const input = exactRecord(value, "snapshot", [
    "identifier", "role", "title", "value", "enabled", "focused", "processId", "supportedActions",
  ]);
  return Object.freeze({
    identifier: nullableString(input.identifier, "snapshot.identifier"),
    role: stringValue(input.role, "snapshot.role", false),
    title: nullableString(input.title, "snapshot.title"),
    value: nullableString(input.value, "snapshot.value"),
    enabled: nullableBoolean(input.enabled, "snapshot.enabled"),
    focused: nullableBoolean(input.focused, "snapshot.focused"),
    processId: integer(input.processId, "snapshot.processId", 1),
    supportedActions: stringArray(input.supportedActions, "snapshot.supportedActions"),
  });
}

function decodeElementTuple(value: unknown, track: (handle: NativeHandle) => NativeHandle,
  session: Pick<NativeSessionDescriptor, "hostInstanceId" | "sessionId">): MacOSElementTuple {
  const input = exactRecord(value, "element", ["handle", "snapshot"]);
  const handle = validateNativeHandle(input.handle);
  assertHandleScope(session, handle);
  const snapshot = decodeSnapshot(input.snapshot);
  track(handle);
  return Object.freeze({ handle, snapshot });
}
