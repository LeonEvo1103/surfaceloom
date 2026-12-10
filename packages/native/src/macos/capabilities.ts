import type { HostDescriptor, NativeMethodDescriptor } from "../contracts.js";
import type { MacOSDesktopCapability, MacOSHostCapabilities } from "./contracts.js";

interface Requirement {
  readonly methods: readonly Readonly<{
    name: string;
    intent: NativeMethodDescriptor["intent"];
    scopes: readonly NativeMethodDescriptor["scopeKinds"][number][];
  }>[];
  readonly hostCapabilities: readonly string[];
}

const requirements: Readonly<Record<MacOSDesktopCapability, Requirement>> = Object.freeze({
  "app.launch": requirement([["session.launch", "lifecycle", ["host"]]], ["macos.session.ownedLaunch"]),
  "app.attach": requirement([["session.attach", "lifecycle", ["host"]]], ["macos.session.borrowedAttach"]),
  "app.terminate": requirement([["session.terminate", "lifecycle", ["session"]]], ["macos.session.ownedLaunch"]),
  "ui.inspect": requirement([
    ["element.find", "observe", ["session", "handle"]],
    ["element.get", "observe", ["handle"]],
  ], ["macos.ax.strictFind"]),
  "ui.invoke": requirement([
    ["element.find", "observe", ["session", "handle"]],
    ["element.get", "observe", ["handle"]],
    ["element.action", "mutate", ["handle"]],
  ], ["macos.ax.strictFind", "macos.ax.press"]),
  "ui.set-value": requirement([
    ["element.find", "observe", ["session", "handle"]],
    ["element.get", "observe", ["handle"]],
    ["element.action", "mutate", ["handle"]],
  ], ["macos.ax.strictFind", "macos.ax.setValue"]),
});

export function effectiveMacOSCapabilities(environment: readonly MacOSDesktopCapability[],
  host: HostDescriptor, capabilities: MacOSHostCapabilities): readonly MacOSDesktopCapability[] {
  const advertisedFeatures = new Set(capabilities.capabilities);
  return Object.freeze(environment.filter((capability) => {
    const required = requirements[capability];
    return required.methods.every((expected) => host.methods.some((method) =>
      method.name === expected.name
      && method.intent === expected.intent
      && expected.scopes.every((scope) => method.scopeKinds.includes(scope))))
      && required.hostCapabilities.every((feature) => advertisedFeatures.has(feature));
  }));
}

function requirement(methods: readonly (readonly [string, NativeMethodDescriptor["intent"],
  readonly NativeMethodDescriptor["scopeKinds"][number][]])[], hostCapabilities: readonly string[]): Requirement {
  return Object.freeze({
    methods: Object.freeze(methods.map(([name, intent, scopes]) =>
      Object.freeze({ name, intent, scopes: Object.freeze([...scopes]) }))),
    hostCapabilities: Object.freeze([...hostCapabilities]),
  });
}
