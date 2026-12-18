import { assertIdentifier } from "../definition.js";
import type { ServiceSurfaceAuthor, ServiceRunnerSurfaceV3, SurfaceSetupContext } from "./contracts.js";

/** A local, per-attempt cancellation scope. No network access or process is acquired here. */
export function createServiceSurface(surfaceId = "service"): ServiceRunnerSurfaceV3 {
  assertIdentifier(surfaceId);
  assertIdentifier(`surface.service.${surfaceId}`);
  return Object.freeze({ kind: "service", surfaceId });
}

export function acquireServiceSurface({ surfaceId }: ServiceRunnerSurfaceV3,
  context: SurfaceSetupContext): ServiceSurfaceAuthor {
  context.signal.throwIfAborted();
  const lifetime = new AbortController();
  const cancel = () => lifetime.abort();
  context.registerResource({ id: `surface.service.${surfaceId}`, ownership: "owned", cleanup: () => {
    context.signal.removeEventListener("abort", cancel);
    cancel();
    context.evidence.submit({ surfaceId, kind: "cleanup", outcome: "succeeded" });
    return { status: "released" };
  } });
  context.signal.addEventListener("abort", cancel, { once: true });
  context.evidence.submit({ surfaceId, kind: "acquired", outcome: "succeeded" });
  return Object.freeze({ kind: "service", surfaceId, capabilities: Object.freeze([]), signal: lifetime.signal });
}
