import type { NativeInvocationResult } from "../client/index.js";
import type { NativeHandle, NativeSessionDescriptor, OperationReceipt } from "../contracts.js";
import {
  BoundedDesktopSessionJournal, JournaledDesktopSessionOperationPort,
  type ApplicationDesktopSession, type AxLocator, type NativeLifecycleOptions,
} from "../desktop-session/index.js";
import type {
  MacOSActionReceipt, MacOSAxLocator, MacOSDesktopCapability, MacOSElement,
  MacOSElementSnapshot, MacOSOperationOptions,
} from "./contracts.js";
import { MacOSDesktopSessionState } from "./session.js";
import { strictLocator } from "./validation.js";

export interface MacOSCoreSession {
  readonly id: string;
  readonly platform: "macos";
  readonly descriptor: NativeSessionDescriptor;
  readonly capabilities: readonly MacOSDesktopCapability[];
  readonly configuredProcessId: number | null;
  readonly acquisitionReceipt: OperationReceipt;
  readonly targetIdentity: string;
  readonly rootHandle: NativeHandle;
  readonly removed: boolean;
  observeRoot(options?: MacOSOperationOptions): Promise<MacOSElementSnapshot>;
  find(locator: MacOSAxLocator, options?: MacOSOperationOptions): Promise<NativeInvocationResult<MacOSElement>>;
  get(handle: NativeHandle, options?: MacOSOperationOptions): Promise<NativeInvocationResult<MacOSElementSnapshot>>;
  invoke(locator: MacOSAxLocator, options?: MacOSOperationOptions): Promise<NativeInvocationResult<MacOSActionReceipt>>;
  focus(locator: MacOSAxLocator, options?: MacOSOperationOptions): Promise<NativeInvocationResult<MacOSActionReceipt>>;
  setValue(locator: MacOSAxLocator, value: string,
    options?: MacOSOperationOptions): Promise<NativeInvocationResult<MacOSActionReceipt>>;
  invokeAtSubmission(locator: MacOSAxLocator, options: MacOSOperationOptions,
    beforeSubmit: () => MacOSOperationOptions): Promise<NativeInvocationResult<MacOSActionReceipt>>;
  setValueAtSubmission(locator: MacOSAxLocator, value: string, options: MacOSOperationOptions,
    beforeSubmit: () => MacOSOperationOptions): Promise<NativeInvocationResult<MacOSActionReceipt>>;
}

export type MacOSDesktopSession<O extends "owned" | "borrowed"> =
  ApplicationDesktopSession<"macos", MacOSCoreSession> & { readonly ownership: O };

export function createMacOSDesktopSession<O extends "owned" | "borrowed">(
  state: MacOSDesktopSessionState,
): MacOSDesktopSession<O> {
  const identity = Object.freeze({ hostInstanceId: state.descriptor.hostInstanceId,
    sessionId: state.descriptor.sessionId, handleId: state.descriptor.root.handleId });
  const evidence = new BoundedDesktopSessionJournal();
  const journaled = new JournaledDesktopSessionOperationPort(state.client, identity, evidence);
  const operationPort = Object.freeze({ platform: "macos" as const, invoke: journaled.invoke.bind(journaled) });
  const common = {
    id: state.descriptor.sessionId,
    platform: "macos" as const,
    descriptor: state.descriptor,
    capabilities: state.capabilities,
    configuredProcessId: state.configuredProcessId,
    acquisitionReceipt: state.acquisitionReceipt,
    rootHandle: state.rootHandle,
    observeRoot: state.observeRoot.bind(state),
    find: state.find.bind(state),
    get: state.get.bind(state),
    invoke: state.invoke.bind(state),
    focus: state.focus.bind(state),
    setValue: state.setValue.bind(state),
    invokeAtSubmission: state.invokeAtSubmission.bind(state),
    setValueAtSubmission: state.setValueAtSubmission.bind(state),
    surface: "application" as const,
    backend: "ax" as const,
    nativeIdentity: identity,
    operationPort,
    evidence,
    nativeActions: Object.freeze({
      resolve: async (value: AxLocator) => (await state.find(publicLocator(value))).value.handle,
    }),
  };
  if (state.ownership === "borrowed") {
    return liveFacade({ ...common, ownership: "borrowed" as const,
      cleanupPort: Object.freeze({ release: (options?: NativeLifecycleOptions) => state.release(options) }),
    }, state) as unknown as MacOSDesktopSession<O>;
  }
  return liveFacade({ ...common, ownership: "owned" as const, lifecyclePort: Object.freeze({
    quit: () => nullResult(state.quit()),
    terminate: (options?: NativeLifecycleOptions) => nullResult(state.terminate(options)),
  }), cleanupPort: Object.freeze({
    targetExit: (options?: NativeLifecycleOptions) => state.cleanupTarget(options),
    release: (options?: NativeLifecycleOptions) => state.release(options),
  }) }, state) as unknown as MacOSDesktopSession<O>;
}

function liveFacade<T extends object>(value: T, state: MacOSDesktopSessionState): Readonly<T> {
  Object.defineProperties(value, {
    targetIdentity: { enumerable: true, get: () => state.targetIdentity },
    removed: { enumerable: true, get: () => state.removed },
  });
  return Object.freeze(value);
}

async function nullResult(pending: Promise<NativeInvocationResult<unknown>>): Promise<NativeInvocationResult<null>> {
  const result = await pending;
  return Object.freeze({ value: null, operation: result.operation });
}

function publicLocator(value: AxLocator): MacOSAxLocator {
  return strictLocator(Object.freeze({
    ...(value.identifier === undefined ? {} : { identifier: value.identifier }),
    ...(value.role === undefined ? {} : { role: value.role }),
    ...(value.title === undefined ? {} : { title: value.title }),
  }));
}
