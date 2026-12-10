import { NativeClientError, NativeRemoteError } from "../client/index.js";
import type { OperationReceipt } from "../contracts.js";
import { MacOSNativeError } from "./error.js";

export function normalizeMacOSError(error: unknown, message: string,
  operationId?: string): MacOSNativeError {
  if (error instanceof MacOSNativeError) return error;
  if (error instanceof NativeRemoteError) {
    return new MacOSNativeError("operationFailed", message, { cause: error,
      operationReceipt: error.operation, operationOutcome: error.operation?.outcome ?? null });
  }
  if (error instanceof NativeClientError) {
    const receipt: OperationReceipt | null = operationId === undefined || error.operationOutcome === null
      ? null : Object.freeze({ operationId, outcome: error.operationOutcome });
    return new MacOSNativeError(error.code === "deadline" ? "deadline" : "operationFailed", message,
      { cause: error, operationReceipt: receipt, operationOutcome: error.operationOutcome });
  }
  return new MacOSNativeError("operationFailed", message, { cause: error });
}
