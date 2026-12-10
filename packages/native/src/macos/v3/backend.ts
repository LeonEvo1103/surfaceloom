import {
  acquireNativeApplication, type CaseContext, type NativeBindingCallOptions,
  type NativeHostHandshake, type NativeSessionBinding, nativeSessionOperationContracts,
  type NativeSurfaceRequirement, type SurfaceOwnership,
} from "@surfaceloom/test";

import type { MacOSAxLocator, MacOSControllerOptions, MacOSDesktopCapability } from "../contracts.js";
import { MacOSNativeController } from "../controller.js";
import { MacOSNativeError } from "../error.js";
import { strictLocator } from "../validation.js";
import { MacOSV3BindingPort, type MacOSBindingTarget } from "./binding-port.js";
import type {
  MacOSNativeAction, MacOSNativeSurfaceBackendPort, MacOSNativeSurfaceSessionPort,
  MacOSSurfaceBackendCall, MacOSSurfaceSetupContext,
} from "./contracts.js";
import { MacOSV3Deadline } from "./deadline.js";
import { registerMacOSHostCleanup } from "./host-cleanup.js";

export interface MacOSNativeSurfaceBackendOptions extends MacOSControllerOptions {
  /** Stable requirement target id to explicit launch/attach configuration. */
  readonly targets: Readonly<Record<string, MacOSBindingTarget>>;
  readonly cleanupSettleTimeoutMs?: number;
  readonly reconciliationTimeoutMs?: number;
}

export function createMacOSNativeSurfaceBackend(
  options: MacOSNativeSurfaceBackendOptions,
): MacOSNativeSurfaceBackendPort {
  assertTargetsSupported(options.targets);
  const declared = Object.freeze([...(options.environmentCapabilities ?? defaultCapabilities)]);
  return Object.freeze({
    hostId: options.hostId,
    platform: "macos" as const,
    backend: "ax" as const,
    capabilities: declared,
    prepare<O extends SurfaceOwnership>(requirement: NativeSurfaceRequirement<"macos", O>,
      context: MacOSSurfaceSetupContext) {
      const deadline = new MacOSV3Deadline(context, requirement.timeoutMs);
      const target = bindingTarget(requirement, options.targets);
      const controller = new MacOSNativeController({ hostId: options.hostId, process: options.process,
        ...(options.environmentCapabilities === undefined ? {} : {
          environmentCapabilities: options.environmentCapabilities,
        }) });
      registerMacOSHostCleanup(context, requirement.surfaceId, options.hostId, controller);
      return Object.freeze({ acquire: (call: MacOSSurfaceBackendCall) =>
        acquire(controller, target, requirement, context, call, deadline, options) });
    },
  });
}

async function acquire<O extends SurfaceOwnership>(controller: MacOSNativeController,
  target: MacOSBindingTarget, requirement: NativeSurfaceRequirement<"macos", O>,
  context: MacOSSurfaceSetupContext, call: MacOSSurfaceBackendCall,
  deadline: MacOSV3Deadline,
  options: MacOSNativeSurfaceBackendOptions): Promise<MacOSNativeSurfaceSessionPort<O>> {
  const connected = await controller.connect(deadline.remaining());
  const bindingPort = new MacOSV3BindingPort(controller, target, () => submission(call, deadline));
  const caseContext = bindingContext(context);
  const handshake: NativeHostHandshake = Object.freeze({
    hostInstanceId: connected.host.hostInstanceId,
    hostChildIdentity: connected.childIdentity,
    platform: "macos",
    backend: connected.host.backend,
    methods: Object.freeze(connected.host.methods.filter((method) => method.name !== "host.handshake")
      .map((method) => Object.freeze({
        name: method.name,
        intent: method.intent,
        scopeKinds: Object.freeze(method.scopeKinds.filter((scope): scope is "host" | "session" | "handle" =>
          scope !== "bootstrap")),
      }))),
  });
  const binding = await acquireNativeApplication({
    context: caseContext,
    handshake,
    environmentPlatform: "macos",
    environmentCapabilities: connected.effectiveCapabilities,
    port: bindingPort,
    ownsHost: false,
    registerHostResource: false,
    resourceNamespace: `native.${requirement.surfaceId}.session`,
    ...(options.cleanupSettleTimeoutMs === undefined ? {} : {
      cleanupSettleTimeoutMs: options.cleanupSettleTimeoutMs,
    }),
    ...(options.reconciliationTimeoutMs === undefined ? {} : {
      reconciliationTimeoutMs: options.reconciliationTimeoutMs,
    }),
  }, target.kind, { timeoutMs: deadline.remaining(), signal: call.signal });
  return new MacOSV3SurfaceSession(binding as NativeSessionBinding<O>, bindingPort);
}

class MacOSV3SurfaceSession<O extends SurfaceOwnership>
implements MacOSNativeSurfaceSessionPort<O> {
  readonly platform = "macos" as const;
  readonly backend = "ax" as const;
  readonly ownership: O;
  readonly capabilities: readonly MacOSDesktopCapability[];
  constructor(readonly binding: NativeSessionBinding<O>, readonly port: MacOSV3BindingPort) {
    this.ownership = binding.session.ownership;
    this.capabilities = binding.capabilities as readonly MacOSDesktopCapability[];
  }

  async invoke(action: MacOSNativeAction<O>, context: MacOSSurfaceSetupContext,
    call: MacOSSurfaceBackendCall): Promise<unknown> {
    const deadline = new MacOSV3Deadline(context);
    const options: NativeBindingCallOptions = { timeoutMs: deadline.remaining(), signal: call.signal };
    switch (action.kind) {
      case "find": return this.dispatch("find", { locator: surfaceLocator(action.locator) }, context, call,
        deadline, options);
      case "invoke": return this.dispatch("invoke", { locator: surfaceLocator(action.locator) }, context, call,
        deadline, options);
      case "setValue": return this.dispatch("setValue",
        { locator: surfaceLocator(action.locator), value: action.value }, context, call, deadline, options);
      case "quit": return this.dispatch("quit", {}, context, call, deadline, options);
      case "terminate": return this.dispatch("terminate", {}, context, call, deadline, options);
    }
  }

  private dispatch(operation: keyof typeof nativeSessionOperationContracts,
    payload: Readonly<Record<string, unknown>>, context: MacOSSurfaceSetupContext,
    call: MacOSSurfaceBackendCall, deadline: MacOSV3Deadline,
    options: NativeBindingCallOptions): Promise<unknown> {
    const contract = nativeSessionOperationContracts[operation];
    if (!this.capabilities.includes(contract.capability as MacOSDesktopCapability)) {
      return Promise.reject(new MacOSNativeError("capabilityMismatch",
        `macOS capability is unavailable: ${contract.capability}.`));
    }
    return context.dispatch(contract.effect, async () =>
      (await this.port.invokeSurface(this.binding.session, contract, payload, options,
        () => submission(call, deadline))).value);
  }
}

function submission(call: MacOSSurfaceBackendCall, deadline: MacOSV3Deadline): NativeBindingCallOptions {
  const outer = call.beforeSubmit();
  return Object.freeze({ signal: outer.signal, timeoutMs: Math.min(outer.timeoutMs, deadline.remaining()) });
}

function assertTargetsSupported(targets: Readonly<Record<string, MacOSBindingTarget>>): void {
  for (const target of Object.values(targets)) {
    if (target.kind === "launch" && target.options.workingDirectory !== undefined) {
      throw new MacOSNativeError("invalidConfiguration",
        "macOS Launch Services does not support workingDirectory on session.launch.");
    }
  }
}

function bindingTarget<O extends SurfaceOwnership>(requirement: NativeSurfaceRequirement<"macos", O>,
  targets: Readonly<Record<string, MacOSBindingTarget>>): MacOSBindingTarget {
  const target = targets[requirement.target];
  if (target === undefined) {
    throw new MacOSNativeError("invalidPayload", "macOS requirement target is not explicitly configured.");
  }
  if (target.kind !== requirement.acquisition) {
    throw new MacOSNativeError("invalidPayload", "macOS target acquisition does not match the requirement.");
  }
  return target;
}

function surfaceLocator(value: Readonly<{ identifier?: string; role?: string; title?: string }>): MacOSAxLocator {
  return strictLocator(Object.freeze({
    ...(value.identifier === undefined ? {} : { identifier: value.identifier }),
    ...(value.role === undefined ? {} : { role: value.role }),
    ...(value.title === undefined ? {} : { title: value.title }),
  }));
}

function bindingContext(context: MacOSSurfaceSetupContext): CaseContext {
  return {
    signal: context.signal,
    remainingMs: () => context.remainingMs(),
    throwIfCancelled: () => { if (context.signal.aborted) throw new MacOSNativeError("deadline", "Case cancelled."); },
    acknowledgeCancellation: () => false,
    fixture: () => { throw new MacOSNativeError("invalidPayload", "Fixtures are unavailable inside a surface adapter."); },
    step: async (_step, body) => body(),
    criterion: async (_id, check) => check(),
    registerResource: (resource) => context.registerResource(resource),
    dispatch: (effect, action) => context.dispatch(effect, action),
  } as CaseContext;
}

const defaultCapabilities = Object.freeze([
  "app.launch", "app.attach", "app.terminate", "ui.inspect", "ui.invoke", "ui.set-value",
] as const satisfies readonly MacOSDesktopCapability[]);
