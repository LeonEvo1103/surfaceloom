import { randomUUID } from "node:crypto";
import { types } from "node:util";

import { NativeClient } from "../client/index.js";
import type { JsonObject, OperationReceipt } from "../contracts.js";
import { NodeChildProcessTransport, type ProcessExitReceipt } from "../node-transport/index.js";
import { effectiveMacOSCapabilities } from "./capabilities.js";
import { macOSHostCapabilitiesCodec, macOSSessionCodec } from "./codecs.js";
import type {
  MacOSAttachOptions, MacOSConnectedHost, MacOSControllerOptions, MacOSDesktopCapability,
  MacOSHostExitProof, MacOSLaunchOptions,
} from "./contracts.js";
import { MacOSDeadline } from "./deadline.js";
import { createMacOSDesktopSession, type MacOSDesktopSession } from "./desktop-session.js";
import { MacOSNativeError } from "./error.js";
import { MacOSLateAcquisitionMailbox } from "./late-acquisition.js";
import { normalizeMacOSError } from "./normalize-error.js";
import { jsonEnvironment, jsonStringArray } from "./payloads.js";
import { MacOSDesktopSessionState } from "./session.js";
import { absolutePath, capabilities, integer, stableId } from "./validation.js";

interface SnapshotOptions {
  readonly hostId: string;
  readonly process: MacOSControllerOptions["process"];
  readonly environmentCapabilities: readonly MacOSDesktopCapability[];
}

export class MacOSNativeController {
  readonly hostId: string;
  readonly declaredCapabilities: readonly MacOSDesktopCapability[];
  readonly #transport: NodeChildProcessTransport;
  readonly #client: NativeClient;
  readonly #late = new MacOSLateAcquisitionMailbox();
  readonly #sessions = new Map<string, MacOSDesktopSessionState>();
  #connected: MacOSConnectedHost | null = null;
  #recoverable: MacOSDesktopSessionState | null = null;
  #close: Promise<ProcessExitReceipt> | null = null;

  constructor(options: MacOSControllerOptions) {
    const snapshot = snapshotOptions(options);
    this.hostId = snapshot.hostId;
    this.declaredCapabilities = snapshot.environmentCapabilities;
    this.#transport = new NodeChildProcessTransport(snapshot.process);
    this.#client = new NativeClient({ transport: this.#transport, onLateResponse: this.#late.accept });
  }

  get connectedHost(): MacOSConnectedHost | null { return this.#connected; }

  async connect(timeoutMs = 5_000): Promise<MacOSConnectedHost> {
    if (this.#connected !== null) return this.#connected;
    const deadline = new MacOSDeadline(timeoutMs, undefined);
    try {
      const host = await this.#client.connect(deadline.remaining());
      if (host.platform !== "macos" || host.backend !== "ax") {
        throw new MacOSNativeError("invalidHandshake", "Native host is not the macOS AX v1 backend.");
      }
      const result = await this.#client.invoke({ name: "capabilities.get", intent: "observe",
        scope: { kind: "host", hostInstanceId: host.hostInstanceId }, payload: {},
        timeoutMs: deadline.remaining(), codec: macOSHostCapabilitiesCodec });
      if (result.value.host.hostInstanceId !== host.hostInstanceId) {
        throw new MacOSNativeError("invalidHandshake", "Host descriptor and capability hostInstanceId disagree.");
      }
      const lifecycle = this.#transport.snapshot();
      if (lifecycle.childInstanceId === null || lifecycle.pid === null) {
        throw new MacOSNativeError("invalidHandshake", "Native host child identity is unavailable.");
      }
      this.#connected = Object.freeze({
        logicalHostId: this.hostId,
        host,
        capabilities: result.value,
        effectiveCapabilities: effectiveMacOSCapabilities(this.declaredCapabilities, host, result.value),
        childIdentity: lifecycle.childInstanceId,
      });
      return this.#connected;
    } catch (error) {
      const primary = normalizeMacOSError(error, "macOS native host connection failed.");
      try { await this.close(); } catch (cleanup) {
        throw new AggregateError([primary, cleanup], "macOS host connection and cleanup failed.");
      }
      throw primary;
    }
  }

  launch(options: MacOSLaunchOptions): Promise<MacOSDesktopSession<"owned">> {
    if (options.workingDirectory !== undefined) {
      return Promise.reject(new MacOSNativeError("invalidConfiguration",
        "macOS Launch Services does not support workingDirectory on session.launch."));
    }
    let payload: JsonObject;
    try { payload = launchPayload(options); } catch (error) { return Promise.reject(error); }
    return this.acquire("launch", payload, null, options.timeoutMs, options.signal)
      .then((session) => createMacOSDesktopSession<"owned">(session));
  }

  attach(options: MacOSAttachOptions): Promise<MacOSDesktopSession<"borrowed">> {
    let processId: number;
    try { processId = integer(options.processId, "attach processId", 1); } catch (error) {
      return Promise.reject(error);
    }
    return this.acquire("attach", Object.freeze({ processId }), processId, options.timeoutMs, options.signal)
      .then((session) => createMacOSDesktopSession<"borrowed">(session));
  }

  async reconcileLate(kind: "launch", timeoutMs?: number): Promise<MacOSDesktopSession<"owned"> | null>;
  async reconcileLate(kind: "attach", timeoutMs?: number): Promise<MacOSDesktopSession<"borrowed"> | null>;
  async reconcileLate(kind: "launch" | "attach", timeoutMs = 250): Promise<MacOSDesktopSession<"owned"> |
  MacOSDesktopSession<"borrowed"> | null> {
    const expectedOwnership = kind === "launch" ? "owned" : "borrowed";
    if (this.#recoverable !== null && this.#recoverable.ownership === expectedOwnership) {
      const recovered = this.#recoverable;
      this.#recoverable = null;
      return kind === "launch"
        ? createMacOSDesktopSession<"owned">(recovered)
        : createMacOSDesktopSession<"borrowed">(recovered);
    }
    const acquired = await this.#late.wait(kind, timeoutMs);
    if (acquired === null) return null;
    const tracked = this.#client.trackSession(acquired.session);
    const state = this.remember(new MacOSDesktopSessionState(this.#client,
      { descriptor: tracked, root: null, configuredProcessId: null, acquisitionReceipt: acquired.receipt },
      this.requireConnected().effectiveCapabilities));
    return kind === "launch" ? createMacOSDesktopSession<"owned">(state)
      : createMacOSDesktopSession<"borrowed">(state);
  }

  async close(): Promise<ProcessExitReceipt> {
    if (this.#close !== null) return this.#close;
    this.#close = (async () => {
      await this.#client.close();
      return this.#transport.waitForExit();
    })();
    return this.#close;
  }

  async closeHostProof(): Promise<MacOSHostExitProof> {
    const connected = this.requireConnected();
    const exit = await this.close();
    if (exit.status !== "exited" || exit.childInstanceId !== connected.childIdentity) {
      throw new MacOSNativeError("cleanupUnconfirmed", "macOS host child exit is unconfirmed.");
    }
    return Object.freeze({ kind: "hostChildExit", hostInstanceId: connected.host.hostInstanceId,
      hostChildIdentity: connected.childIdentity, exit });
  }

  private async acquire(kind: "launch" | "attach", payload: JsonObject, configuredProcessId: number | null,
    timeoutMs: number | undefined, signal: AbortSignal | undefined): Promise<MacOSDesktopSessionState> {
    const connected = this.requireConnected();
    const deadline = new MacOSDeadline(timeoutMs, signal);
    let operation: OperationReceipt | null = null;
    let candidate: MacOSDesktopSessionState | null = null;
    const operationId = `macos-${kind}-${randomUUID()}`;
    try {
      const result = await this.#client.invoke({ name: `session.${kind}`, intent: "lifecycle",
        scope: { kind: "host", hostInstanceId: connected.host.hostInstanceId }, payload,
        operationId,
        timeoutMs: deadline.remaining(), ...(signal === undefined ? {} : { signal }), codec: macOSSessionCodec });
      operation = result.operation;
      requireExecuted(operation, kind);
      const expectedOwnership = kind === "launch" ? "owned" : "borrowed";
      if (result.value.ownership !== expectedOwnership || result.value.surface !== "application") {
        throw new MacOSNativeError("invalidResult", "macOS acquisition returned the wrong ownership or surface.",
          { operationReceipt: operation });
      }
      const session = this.remember(new MacOSDesktopSessionState(this.#client, {
        descriptor: result.value, root: null, configuredProcessId, acquisitionReceipt: operation,
      }, connected.effectiveCapabilities));
      candidate = session;
      this.#recoverable = session;
      await session.observeRoot({ timeoutMs: deadline.remaining(), ...(signal === undefined ? {} : { signal }) });
      if (this.#recoverable === session) this.#recoverable = null;
      return session;
    } catch (error) {
      const normalized = normalizeMacOSError(error, `macOS session ${kind} failed.`, operationId);
      if (candidate !== null || operation?.outcome === "executed") {
        throw new MacOSNativeError(normalized.code, normalized.message, { cause: normalized,
          operationReceipt: operation ?? normalized.operationReceipt, operationOutcome: "unknown" });
      }
      throw normalized;
    }
  }

  private remember(session: MacOSDesktopSessionState): MacOSDesktopSessionState {
    this.#sessions.set(session.descriptor.sessionId, session);
    return session;
  }
  private requireConnected(): MacOSConnectedHost {
    if (this.#connected === null) throw new MacOSNativeError("invalidHandshake", "macOS host is not connected.");
    return this.#connected;
  }
}

function snapshotOptions(options: MacOSControllerOptions): SnapshotOptions {
  if (typeof options !== "object" || options === null || types.isProxy(options)) {
    throw new MacOSNativeError("invalidConfiguration", "macOS controller options must be plain data.");
  }
  const descriptors = Object.getOwnPropertyDescriptors(options);
  if (Reflect.ownKeys(descriptors).some((key) => typeof key !== "string"
      || !["hostId", "process", "environmentCapabilities"].includes(key))) {
    throw new MacOSNativeError("invalidConfiguration", "macOS controller options contain unknown fields.");
  }
  const read = (key: string): unknown => {
    const descriptor = descriptors[key];
    if (descriptor === undefined || !("value" in descriptor) || !descriptor.enumerable) {
      throw new MacOSNativeError("invalidConfiguration", `macOS controller ${key} must be data.`);
    }
    return descriptor.value;
  };
  const process = read("process") as MacOSControllerOptions["process"];
  return Object.freeze({
    hostId: stableId(read("hostId"), "macOS logical hostId"),
    process,
    environmentCapabilities: capabilities(descriptors.environmentCapabilities === undefined
      ? undefined : read("environmentCapabilities") as readonly MacOSDesktopCapability[]),
  });
}

function launchPayload(options: MacOSLaunchOptions): JsonObject {
  return Object.freeze({
    executable: {
      path: absolutePath(options.appBundlePath, "launch appBundlePath"),
      arguments: jsonStringArray(options.arguments ?? []),
    },
    environment: jsonEnvironment(options.environment ?? {}),
  }) as JsonObject;
}

function requireExecuted(receipt: OperationReceipt | null, operation: string): asserts receipt is OperationReceipt {
  if (receipt?.outcome !== "executed") throw new MacOSNativeError("invalidResult",
    `macOS ${operation} did not return an executed receipt.`, { operationReceipt: receipt });
}
