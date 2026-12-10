import type {
  AxAction, EffectDescriptor, NativeSurfaceRequirement, ResourceCleanupReceipt,
  ResourceRegistration, SurfaceOwnership,
} from "@surfaceloom/test";

import type { MacOSDesktopCapability } from "../contracts.js";

export interface MacOSSurfaceBackendCall {
  readonly signal: AbortSignal;
  beforeSubmit(): { readonly signal: AbortSignal; readonly timeoutMs: number };
}

export interface MacOSSurfaceSetupContext {
  readonly signal: AbortSignal;
  readonly deadlineAt: number;
  remainingMs(): number;
  dispatch<T>(effect: EffectDescriptor,
    action: (authorized: Readonly<EffectDescriptor>) => T | Promise<T>): Promise<T>;
  registerResource(resource: ResourceRegistration): void;
  readonly evidence: { submit(event: Readonly<{ kind: "acquired" | "operation" | "cleanup";
    surfaceId: string; outcome: "succeeded" | "failed" | "unknown"; operation?: string }>): void };
}

export type MacOSNativeAction<O extends SurfaceOwnership> = AxAction
  | (O extends "owned" ? { readonly kind: "quit" } | { readonly kind: "terminate" } : never);

export interface MacOSNativeSurfaceSessionPort<O extends SurfaceOwnership> {
  readonly ownership: O;
  readonly platform: "macos";
  readonly backend: "ax";
  readonly capabilities: readonly MacOSDesktopCapability[];
  invoke(action: MacOSNativeAction<O>, context: MacOSSurfaceSetupContext,
    call: MacOSSurfaceBackendCall): Promise<unknown>;
}

export interface MacOSPreparedNativeAcquisition<O extends SurfaceOwnership> {
  acquire(call: MacOSSurfaceBackendCall): Promise<MacOSNativeSurfaceSessionPort<O>>;
}

/** Structurally implements @surfaceloom/test's native v3 backend port without a runtime import. */
export interface MacOSNativeSurfaceBackendPort {
  readonly hostId: string;
  readonly platform: "macos";
  readonly backend: "ax";
  readonly capabilities: readonly MacOSDesktopCapability[];
  prepare<O extends SurfaceOwnership>(requirement: NativeSurfaceRequirement<"macos", O>,
    context: MacOSSurfaceSetupContext): MacOSPreparedNativeAcquisition<O>;
}

export type MacOSHostCleanupReceipt = ResourceCleanupReceipt;
