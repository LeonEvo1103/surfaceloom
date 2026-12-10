import type { MacOSNativeController } from "../controller.js";
import type { MacOSHostCleanupReceipt, MacOSSurfaceSetupContext } from "./contracts.js";

export function registerMacOSHostCleanup(context: MacOSSurfaceSetupContext, surfaceId: string,
  hostId: string, controller: MacOSNativeController): void {
  let cleanup: Promise<MacOSHostCleanupReceipt> | null = null;
  context.registerResource({ id: `native.${surfaceId}.host.${hostId}`, ownership: "owned", cleanup: () => {
    cleanup ??= close(controller);
    return cleanup;
  } });
}

async function close(controller: MacOSNativeController): Promise<MacOSHostCleanupReceipt> {
  try {
    const receipt = await controller.close();
    return receipt.status === "exited" || receipt.status === "notSpawned"
      ? Object.freeze({ status: "released" as const })
      : Object.freeze({ status: "unconfirmed" as const, reason: receipt.reason });
  } catch (error) {
    return Object.freeze({ status: "unconfirmed" as const,
      reason: `macOS host cleanup failed: ${error instanceof Error ? error.message : "unknown error"}` });
  }
}
