import type { HostDescriptor, NativeHandle, NativeSessionDescriptor, OperationReceipt } from "../index.js";
import type { NodeProcessTransportOptions, ProcessExitReceipt } from "../node-transport/index.js";

export type MacOSDesktopCapability = "app.launch" | "app.attach" | "app.terminate"
  | "ui.inspect" | "ui.invoke" | "ui.set-value";

export interface MacOSHostProcessOptions extends NodeProcessTransportOptions {
  readonly executable: string;
  readonly cwd: string;
}

export interface MacOSControllerOptions {
  /** Logical configuration identity. Distinct from per-process handshake identity. */
  readonly hostId: string;
  readonly process: MacOSHostProcessOptions;
  readonly environmentCapabilities?: readonly MacOSDesktopCapability[];
}

export interface MacOSWaitOptions {
  readonly timeoutMs: number;
  readonly pollIntervalMs: number;
}

/** Exact macOS v1 strict AX locator shape. At least one selector field must be non-empty. */
export interface MacOSAxLocator {
  readonly identifier?: string;
  readonly role?: string;
  readonly title?: string;
}

export interface MacOSElementSnapshot {
  readonly identifier: string | null;
  readonly role: string;
  readonly title: string | null;
  readonly value: string | null;
  readonly enabled: boolean | null;
  readonly focused: boolean | null;
  readonly processId: number;
  readonly supportedActions: readonly string[];
}

export interface MacOSElement {
  readonly handle: NativeHandle;
  readonly snapshot: MacOSElementSnapshot;
  readonly locator: MacOSAxLocator;
  readonly rootHandleId: string;
}

export type MacOSActionKind = "press" | "setValue" | "focus";

export interface MacOSActionReceipt {
  readonly action: MacOSActionKind;
  readonly completed: true;
}

export interface MacOSHostIdentity {
  readonly hostInstanceId: string;
  readonly processId: number;
  readonly executableName: string;
  readonly bundleIdentifier: string | null;
}

export interface MacOSHostCapabilities {
  readonly protocolVersion: "1.0";
  readonly platform: "macos";
  readonly architecture: string;
  readonly host: MacOSHostIdentity;
  readonly accessibilityTrusted: boolean;
  readonly capabilities: readonly string[];
}

export interface MacOSConnectedHost {
  readonly logicalHostId: string;
  readonly host: HostDescriptor;
  readonly capabilities: MacOSHostCapabilities;
  readonly effectiveCapabilities: readonly MacOSDesktopCapability[];
  readonly childIdentity: string;
}

export interface MacOSLaunchOptions {
  readonly appBundlePath: string;
  readonly arguments?: readonly string[];
  readonly workingDirectory?: string;
  readonly environment?: Readonly<Record<string, string>>;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

export interface MacOSAttachOptions {
  readonly processId: number;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

export interface MacOSOperationOptions {
  readonly timeoutMs?: number;
  readonly wait?: Partial<MacOSWaitOptions>;
  readonly signal?: AbortSignal;
  readonly operationId?: string;
}

export interface MacOSOperationResult<T> {
  readonly value: T;
  readonly operation: OperationReceipt | null;
}

export interface MacOSEndProof {
  readonly kind: "targetExit";
  readonly hostInstanceId: string;
  readonly sessionId: string;
  readonly handleId: string;
  readonly targetIdentity: string;
}

export interface MacOSReleaseProof {
  readonly kind: "sessionRelease";
  readonly hostInstanceId: string;
  readonly sessionId: string;
}

export interface MacOSHostExitProof {
  readonly kind: "hostChildExit";
  readonly hostInstanceId: string;
  readonly hostChildIdentity: string;
  readonly exit: ProcessExitReceipt;
}

export interface MacOSSessionSeed {
  readonly descriptor: NativeSessionDescriptor;
  readonly root: MacOSElementSnapshot | null;
  readonly configuredProcessId: number | null;
  readonly acquisitionReceipt: OperationReceipt;
}
