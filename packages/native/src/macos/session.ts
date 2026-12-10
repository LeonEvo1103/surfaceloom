import { randomUUID } from "node:crypto";

import type { NativeClient, NativeInvocationResult } from "../client/index.js";
import type { JsonObject, NativeHandle, NativeSessionDescriptor, OperationReceipt } from "../contracts.js";
import { assertHandleScope } from "../schema.js";
import {
  macOSActionCodec, macOSElementCodec, macOSElementTupleCodec, macOSReleaseCodec, macOSTerminateCodec,
} from "./codecs.js";
import type {
  MacOSActionKind, MacOSActionReceipt, MacOSAxLocator, MacOSDesktopCapability, MacOSElement,
  MacOSElementSnapshot, MacOSEndProof, MacOSOperationOptions, MacOSReleaseProof, MacOSSessionSeed,
} from "./contracts.js";
import { MacOSDeadline } from "./deadline.js";
import { MacOSNativeError } from "./error.js";
import { normalizeMacOSError } from "./normalize-error.js";
import { locatorPayload, waitPayload } from "./payloads.js";
import { strictLocator, timeout, waitOptions } from "./validation.js";

export class MacOSDesktopSessionState {
  readonly descriptor: NativeSessionDescriptor;
  readonly capabilities: readonly MacOSDesktopCapability[];
  readonly configuredProcessId: number | null;
  readonly acquisitionReceipt: OperationReceipt;
  #rootSnapshot: MacOSElementSnapshot | null;
  #removed = false;
  #end: Promise<NativeInvocationResult<unknown>> | null = null;

  constructor(readonly client: NativeClient, seed: MacOSSessionSeed,
    capabilities: readonly MacOSDesktopCapability[], readonly now: () => number = () => performance.now()) {
    this.descriptor = seed.descriptor;
    this.#rootSnapshot = seed.root;
    this.configuredProcessId = seed.configuredProcessId;
    this.acquisitionReceipt = seed.acquisitionReceipt;
    this.capabilities = Object.freeze([...capabilities]);
  }

  get ownership(): "owned" | "borrowed" { return this.descriptor.ownership; }
  get targetIdentity(): string {
    return this.#rootSnapshot === null ? `macos-session:${this.descriptor.sessionId}`
      : `macos-process:${this.#rootSnapshot.processId}`;
  }
  get rootHandle(): NativeHandle { return this.descriptor.root; }
  get removed(): boolean { return this.#removed; }

  async observeRoot(options: MacOSOperationOptions = {}): Promise<MacOSElementSnapshot> {
    if (this.#rootSnapshot !== null) return this.#rootSnapshot;
    const deadline = new MacOSDeadline(options.timeoutMs, options.signal, this.now);
    try {
      const result = await this.client.invoke({ name: "element.get", intent: "observe",
        scope: { kind: "handle", ...this.descriptor.root }, payload: {}, timeoutMs: deadline.remaining(),
        ...(options.signal === undefined ? {} : { signal: options.signal }),
        codec: macOSElementTupleCodec(this.descriptor, this.descriptor.root) });
      const snapshot = result.value.snapshot;
      if (this.configuredProcessId !== null && snapshot.processId !== this.configuredProcessId) {
        throw new MacOSNativeError("invalidResult", "Attached root process does not match the configured PID.",
          { operationReceipt: result.operation });
      }
      this.#rootSnapshot = snapshot;
      return snapshot;
    } catch (error) { throw normalizeMacOSError(error, "macOS root observation failed."); }
  }

  async find(locator: MacOSAxLocator, options: MacOSOperationOptions = {}):
  Promise<NativeInvocationResult<MacOSElement>> {
    this.requireActive();
    const checked = strictLocator(locator);
    const deadline = new MacOSDeadline(options.timeoutMs, options.signal, this.now);
    const budget = deadline.remaining();
    const wait = waitOptions(options.wait, budget);
    try {
      return await this.client.invoke({ name: "element.find", intent: "observe",
        scope: this.sessionScope(), payload: { locator: locatorPayload(checked), wait: waitPayload(wait) },
        timeoutMs: budget, ...(options.signal === undefined ? {} : { signal: options.signal }),
        codec: macOSElementCodec(this.descriptor, checked, this.descriptor.root.handleId) });
    } catch (error) { throw normalizeMacOSError(error, "macOS element lookup failed."); }
  }

  async get(handle: NativeHandle, options: MacOSOperationOptions = {}):
  Promise<NativeInvocationResult<MacOSElementSnapshot>> {
    this.requireActive();
    assertHandleScope(this.descriptor, handle);
    const deadline = new MacOSDeadline(options.timeoutMs, options.signal, this.now);
    try {
      const result = await this.client.invoke({ name: "element.get", intent: "observe",
        scope: { kind: "handle", ...handle }, payload: {}, timeoutMs: deadline.remaining(),
        ...(options.signal === undefined ? {} : { signal: options.signal }),
        codec: macOSElementTupleCodec(this.descriptor, handle) });
      return Object.freeze({ value: result.value.snapshot, operation: result.operation });
    } catch (error) { throw normalizeMacOSError(error, "macOS element observation failed."); }
  }

  invoke(locator: MacOSAxLocator, options: MacOSOperationOptions = {}):
  Promise<NativeInvocationResult<MacOSActionReceipt>> {
    return this.action("press", locator, undefined, options, (deadline) => ({
      timeoutMs: deadline.remaining(), ...(options.signal === undefined ? {} : { signal: options.signal }),
      ...(options.operationId === undefined ? {} : { operationId: options.operationId }),
    }));
  }

  focus(locator: MacOSAxLocator, options: MacOSOperationOptions = {}):
  Promise<NativeInvocationResult<MacOSActionReceipt>> {
    return this.action("focus", locator, undefined, options, (deadline) => ({
      timeoutMs: deadline.remaining(), ...(options.signal === undefined ? {} : { signal: options.signal }),
      ...(options.operationId === undefined ? {} : { operationId: options.operationId }),
    }));
  }

  setValue(locator: MacOSAxLocator, value: string,
    options: MacOSOperationOptions = {}): Promise<NativeInvocationResult<MacOSActionReceipt>> {
    if (typeof value !== "string" || value.includes("\0") || Buffer.byteLength(value, "utf8") > 65_536) {
      return Promise.reject(new MacOSNativeError("invalidPayload",
        "macOS setValue requires a NUL-free string within 65536 UTF-8 bytes."));
    }
    return this.action("setValue", locator, value, options, (deadline) => ({
      timeoutMs: deadline.remaining(), ...(options.signal === undefined ? {} : { signal: options.signal }),
      ...(options.operationId === undefined ? {} : { operationId: options.operationId }),
    }));
  }

  invokeAtSubmission(locator: MacOSAxLocator, options: MacOSOperationOptions,
    beforeSubmit: () => MacOSOperationOptions): Promise<NativeInvocationResult<MacOSActionReceipt>> {
    return this.action("press", locator, undefined, options, () => beforeSubmit());
  }

  setValueAtSubmission(locator: MacOSAxLocator, value: string, options: MacOSOperationOptions,
    beforeSubmit: () => MacOSOperationOptions): Promise<NativeInvocationResult<MacOSActionReceipt>> {
    if (typeof value !== "string" || value.includes("\0") || Buffer.byteLength(value, "utf8") > 65_536) {
      return Promise.reject(new MacOSNativeError("invalidPayload",
        "macOS setValue requires a NUL-free string within 65536 UTF-8 bytes."));
    }
    return this.action("setValue", locator, value, options, () => beforeSubmit());
  }

  quit(): Promise<NativeInvocationResult<unknown>> {
    return Promise.reject(new MacOSNativeError("capabilityMismatch",
      "macOS v1 host does not support session.close; invoke an explicit UI close control or terminate.",
      { operationOutcome: "notExecuted" }));
  }

  terminate(options: MacOSOperationOptions = {}): Promise<NativeInvocationResult<unknown>> {
    if (this.ownership !== "owned") {
      return Promise.reject(new MacOSNativeError("wrongOwnership",
        "Borrowed sessions have no destructive lifecycle action."));
    }
    if (this.#end !== null) return this.#end;
    const deadline = new MacOSDeadline(options.timeoutMs, options.signal, this.now);
    const operationId = options.operationId ?? `macos-terminate-${randomUUID()}`;
    this.#end = this.client.invoke({ name: "session.terminate", intent: "lifecycle", scope: this.sessionScope(),
      payload: {}, operationId, timeoutMs: deadline.remaining(),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      codec: macOSTerminateCodec({ sessionId: this.descriptor.sessionId,
        processId: this.#rootSnapshot?.processId ?? this.configuredProcessId }) }).then((result) => {
        requireExecuted(result.operation, "session.terminate");
        this.markRemoved();
        return result;
      }, (error: unknown) => {
        const normalized = normalizeMacOSError(error, "macOS session.terminate failed.", operationId);
        if (normalized.operationOutcome !== "unknown" && normalized.operationOutcome !== "executed") {
          this.#end = null;
        }
        throw normalized;
      });
    return this.#end;
  }

  async cleanupTarget(options: MacOSOperationOptions = {}): Promise<MacOSEndProof> {
    if (this.ownership !== "owned") throw new MacOSNativeError("wrongOwnership", "Borrowed targets are not ended.");
    if (!this.#removed) await this.terminate(options);
    return Object.freeze({ kind: "targetExit", hostInstanceId: this.descriptor.hostInstanceId,
      sessionId: this.descriptor.sessionId, handleId: this.descriptor.root.handleId,
      targetIdentity: this.targetIdentity });
  }

  async release(options: MacOSOperationOptions = {}): Promise<MacOSReleaseProof> {
    if (this.#removed) return this.releaseProof();
    if (this.ownership === "owned") {
      throw new MacOSNativeError("wrongOwnership", "A running owned target must end before release.");
    }
    const deadline = new MacOSDeadline(options.timeoutMs, options.signal, this.now);
    const operationId = options.operationId ?? `macos-release-${randomUUID()}`;
    try {
      const result = await this.client.invoke({ name: "session.release", intent: "lifecycle",
        scope: this.sessionScope(), payload: {}, timeoutMs: deadline.remaining(), operationId,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
        codec: macOSReleaseCodec(this.descriptor.sessionId) });
      requireExecuted(result.operation, "release");
      this.markRemoved();
      return this.releaseProof();
    } catch (error) { throw normalizeMacOSError(error, "macOS session release failed.", operationId); }
  }

  private async action(kind: MacOSActionKind, locator: MacOSAxLocator,
    value: string | undefined, options: MacOSOperationOptions,
    beforeSubmit: (deadline: MacOSDeadline) => MacOSOperationOptions):
  Promise<NativeInvocationResult<MacOSActionReceipt>> {
    const deadline = new MacOSDeadline(options.timeoutMs, options.signal, this.now);
    const found = await this.find(locator, { timeoutMs: deadline.remaining(),
      ...(options.wait === undefined ? {} : { wait: options.wait }),
      ...(options.signal === undefined ? {} : { signal: options.signal }) });
    const target = found.value;
    const payload: JsonObject = { action: kind, ...(value === undefined ? {} : { value }),
      expectedTarget: { locator: locatorPayload(target.locator), processId: target.snapshot.processId,
        rootElementId: target.rootHandleId } };
    let operationId = options.operationId;
    try {
      const submitted = beforeSubmit(deadline);
      operationId = submitted.operationId ?? operationId ?? `macos-action-${randomUUID()}`;
      const result = await this.client.invoke({ name: "element.action", intent: "mutate",
        scope: { kind: "handle", ...target.handle }, payload,
        operationId, timeoutMs: Math.min(deadline.remaining(), timeout(submitted.timeoutMs)),
        ...(submitted.signal === undefined ? {} : { signal: submitted.signal }),
        codec: macOSActionCodec(kind) });
      requireExecuted(result.operation, kind);
      return result;
    } catch (error) {
      throw normalizeMacOSError(error, `macOS ${kind} failed.`, operationIdFrom(error, operationId));
    }
  }

  private markRemoved(): void { this.#removed = true; this.client.forgetSession(this.descriptor.sessionId); }
  private releaseProof(): MacOSReleaseProof { return Object.freeze({ kind: "sessionRelease",
    hostInstanceId: this.descriptor.hostInstanceId, sessionId: this.descriptor.sessionId }); }
  private sessionScope(): { kind: "session"; hostInstanceId: string; sessionId: string } {
    return { kind: "session", hostInstanceId: this.descriptor.hostInstanceId,
      sessionId: this.descriptor.sessionId };
  }
  private requireActive(): void {
    if (this.#removed) throw new MacOSNativeError("staleHandle", "macOS session is no longer active.");
  }
}

function operationIdFrom(error: unknown, fallback: string | undefined): string | undefined {
  if (error instanceof MacOSNativeError && error.operationReceipt !== null) {
    return error.operationReceipt.operationId;
  }
  return fallback;
}

function requireExecuted(receipt: OperationReceipt | null, operation: string): void {
  if (receipt?.outcome !== "executed") throw new MacOSNativeError("invalidResult",
    `macOS ${operation} did not return an executed receipt.`, { operationReceipt: receipt });
}
