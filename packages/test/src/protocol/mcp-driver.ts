import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type {
  McpToolCallResult,
  McpToolDescriptor,
  McpWireEntry,
  ProtocolCaseContext,
} from "./contracts.js";
import { buildChildEnv, createChildLifecycle } from "./child-lifecycle.js";
import { createSseParser } from "./http-sse-driver.js";

export interface McpCallOptions {
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

export interface McpDriver {
  initialize(
    clientInfo?: { name: string; version: string },
    options?: McpCallOptions,
  ): Promise<Record<string, unknown>>;
  listTools(options?: McpCallOptions): Promise<readonly McpToolDescriptor[]>;
  callTool(
    name: string,
    args?: Record<string, unknown>,
    options?: McpCallOptions,
  ): Promise<McpToolCallResult>;
  cancelRequest(requestId: number, reason?: string): Promise<void>;
  sendRaw(message: Record<string, unknown>): Promise<Record<string, unknown> | undefined>;
  transcript(): readonly McpWireEntry[];
  close(): Promise<void>;
}

export interface McpHttpDriverOptions {
  readonly url: string;
  readonly headers?: Record<string, string>;
  readonly context?: Pick<ProtocolCaseContext, "registerResource" | "recordWireEvent">;
  /** Controls whether wireEvents and transcript retain full JSON-RPC payloads or metadata only (default: "full"). */
  readonly tracePayload?: "full" | "metadata-only";
}

export interface McpStdioDriverOptions {
  readonly command: string;
  readonly args?: readonly string[];
  readonly cwd?: string;
  readonly env?: Record<string, string | undefined>;
  /** When false, does not inherit process.env and requires an absolute command path (default: true). */
  readonly inheritEnv?: boolean;
  /** Grace period before SIGKILL on POSIX (ms, default: 2000). */
  readonly killGraceMs?: number;
  readonly context?: Pick<ProtocolCaseContext, "registerResource" | "recordWireEvent">;
  readonly resourceId?: string;
  /** Controls whether wireEvents and transcript retain full JSON-RPC payloads or metadata only (default: "full"). */
  readonly tracePayload?: "full" | "metadata-only";
}

const ALLOWED_METADATA_METHODS = new Set([
  "initialize",
  "notifications/initialized",
  "tools/list",
  "tools/call",
  "notifications/cancelled",
  "ping",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isJsonRpcResponse(msg: unknown, expectedId: number): msg is Record<string, unknown> {
  if (!isPlainObject(msg)) return false;
  if (msg.id !== expectedId) return false;
  if ("method" in msg) return false;
  return "result" in msg || "error" in msg;
}

function summarizeMcpPayload(payload: unknown): Record<string, unknown> {
  if (!isPlainObject(payload)) {
    return Object.freeze({ kind: "raw" });
  }
  const result = isPlainObject(payload.result) ? payload.result : undefined;
  const method = typeof payload.method === "string" && ALLOWED_METADATA_METHODS.has(payload.method)
    ? payload.method
    : undefined;
  return Object.freeze({
    ...(typeof payload.id === "number" && Number.isSafeInteger(payload.id) ? { id: payload.id } : {}),
    ...(method !== undefined ? { method } : {}),
    ...("error" in payload && payload.error ? { hasError: true } : {}),
    ...(result && typeof result.isError === "boolean" ? { isError: result.isError } : {}),
  });
}

function toToolCallResult(result: Record<string, unknown>): McpToolCallResult {
  const content = Array.isArray(result.content)
    ? (result.content as Record<string, unknown>[])
    : [];
  return Object.freeze({
    content: Object.freeze(content),
    ...(typeof result.isError === "boolean" ? { isError: result.isError } : {}),
    ...(result.structuredContent !== undefined ? { structuredContent: result.structuredContent } : {}),
    raw: result,
  });
}

function createBoundedSignal(options?: McpCallOptions): {
  readonly signal: AbortSignal | undefined;
  readonly didTimeout: () => boolean;
  readonly cleanup: () => void;
} {
  const parent = options?.signal;
  const timeoutMs = options?.timeoutMs;
  let timedOut = false;
  if (!parent && timeoutMs === undefined) {
    return { signal: undefined, didTimeout: () => false, cleanup: () => {} };
  }
  if (timeoutMs !== undefined && (!Number.isFinite(timeoutMs) || timeoutMs <= 0)) {
    timedOut = true;
    const expired = new AbortController();
    expired.abort(new Error("MCP call timeout budget exhausted."));
    return { signal: expired.signal, didTimeout: () => true, cleanup: () => {} };
  }
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const onParentAbort = () => controller.abort(new Error("MCP call aborted."));
  if (parent) {
    if (parent.aborted) {
      controller.abort(new Error("MCP call aborted."));
      return { signal: controller.signal, didTimeout: () => false, cleanup: () => {} };
    }
    parent.addEventListener("abort", onParentAbort, { once: true });
  }
  if (timeoutMs !== undefined) {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error(`MCP call timed out after ${timeoutMs}ms.`));
    }, timeoutMs);
  }
  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      if (timer !== undefined) clearTimeout(timer);
      parent?.removeEventListener("abort", onParentAbort);
    },
  };
}

/** Headless MCP JSON-RPC 2.0 client over Streamable HTTP (supports both JSON and incremental SSE responses). */
export function createMcpHttpDriver(options: McpHttpDriverOptions): McpDriver {
  let nextId = 1;
  let sessionId: string | undefined;
  const wire: McpWireEntry[] = [];
  const inFlightMethods = new Map<number, string>();
  const redact = options.tracePayload === "metadata-only";

  const record = (direction: McpWireEntry["direction"], payload: unknown) => {
    const storedPayload = redact ? summarizeMcpPayload(payload) : payload;
    const entry = Object.freeze({ direction, atMs: Date.now(), payload: storedPayload });
    wire.push(entry);
    options.context?.recordWireEvent({ kind: "mcp-http", direction, atMs: entry.atMs, payload: storedPayload });
  };

  async function sendRpc(
    payload: Record<string, unknown>,
    callOptions?: McpCallOptions,
    expectedId?: number,
  ): Promise<Record<string, unknown> | undefined> {
    if (callOptions?.signal?.aborted) {
      throw new Error("MCP HTTP request aborted.");
    }
    record("client->server", payload);
    const bounded = createBoundedSignal(callOptions);
    try {
      let res: Response;
      try {
        res = await fetch(options.url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            ...(sessionId ? { "mcp-session-id": sessionId } : {}),
            ...(options.headers ?? {}),
          },
          body: JSON.stringify(payload),
          ...(bounded.signal ? { signal: bounded.signal } : {}),
        });
      } catch (err) {
        if (bounded.didTimeout()) {
          throw new Error("MCP HTTP request timed out.");
        }
        if (bounded.signal?.aborted) {
          throw new Error("MCP HTTP request aborted.");
        }
        throw new Error(redact ? "MCP HTTP transport request failed." : (err instanceof Error ? err.message : String(err)));
      }

      const nextSession = res.headers.get("mcp-session-id");
      if (nextSession) sessionId = nextSession;

      if (res.status === 202 || res.status === 204) return undefined;
      const contentType = (res.headers.get("content-type") ?? "").toLowerCase();

      if (!res.ok) {
        let rawErrText = "";
        try {
          rawErrText = await res.text();
        } catch {
          // Ignore body read error on non-OK response.
        }
        throw new Error(redact ? `MCP HTTP ${res.status}.` : `MCP HTTP ${res.status}: ${rawErrText.slice(0, 300)}`);
      }

      if (contentType.includes("text/event-stream") && res.body) {
        let matchedResponse: Record<string, unknown> | undefined;
        const parser = createSseParser((ev) => {
          try {
            const parsed: unknown = JSON.parse(ev.data);
            record("server->client", parsed);
            if (expectedId !== undefined) {
              if (isJsonRpcResponse(parsed, expectedId)) {
                matchedResponse = parsed;
              }
            } else if (isPlainObject(parsed) && "id" in parsed) {
              matchedResponse = parsed;
            }
          } catch {
            record("server->client", ev.data);
          }
        });
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        try {
          while (!matchedResponse) {
            const { value, done } = await reader.read();
            if (done) break;
            parser.push(decoder.decode(value, { stream: true }));
          }
          parser.push(decoder.decode());
          parser.flush();
        } catch {
          if (bounded.didTimeout()) throw new Error("MCP HTTP SSE stream timed out.");
          if (bounded.signal?.aborted) throw new Error("MCP HTTP SSE stream aborted.");
          throw new Error("MCP HTTP SSE stream read failed.");
        } finally {
          await reader.cancel().catch(() => {});
        }
        return matchedResponse;
      }

      let rawText: string;
      try {
        rawText = await res.text();
      } catch {
        if (bounded.didTimeout()) throw new Error("MCP HTTP response read timed out.");
        throw new Error("MCP HTTP response read failed.");
      }

      if (!rawText.trim()) return undefined;

      let parsed: unknown;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        throw new Error("MCP HTTP response was not valid JSON.");
      }
      if (!isPlainObject(parsed)) {
        throw new Error("MCP HTTP response must be a JSON object.");
      }
      record("server->client", parsed);
      return parsed;
    } finally {
      bounded.cleanup();
    }
  }

  async function sendCancellationBestEffort(requestId: number, reason: string): Promise<void> {
    try {
      await sendRpc(
        { jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId, reason } },
        { timeoutMs: 1_000 },
      );
    } catch {
      // Best-effort cancellation notification.
    }
  }

  async function rpcCall(
    method: string,
    params: Record<string, unknown>,
    callOptions?: McpCallOptions,
  ): Promise<Record<string, unknown>> {
    const id = nextId++;
    inFlightMethods.set(id, method);
    try {
      let response: Record<string, unknown> | undefined;
      try {
        response = await sendRpc({ jsonrpc: "2.0", id, method, params }, callOptions, id);
      } catch (err) {
        if (method !== "initialize" && (callOptions?.signal?.aborted || (err instanceof Error && /timed out/i.test(err.message)))) {
          await sendCancellationBestEffort(id, "Timeout or abort");
        }
        throw err;
      }
      if (!response) throw new Error(`MCP method "${method}" returned empty response.`);
      if (!isJsonRpcResponse(response, id)) {
        throw new Error(`MCP method "${method}" returned mismatched or invalid JSON-RPC response.`);
      }
      if ("error" in response && response.error) {
        throw new Error(
          redact
            ? `MCP method "${method}" returned an error.`
            : `MCP error on "${method}": ${JSON.stringify(response.error)}`,
        );
      }
      return isPlainObject(response.result) ? response.result : {};
    } finally {
      inFlightMethods.delete(id);
    }
  }

  const driver: McpDriver = {
    async initialize(clientInfo = { name: "surfaceloom-protocol", version: "0.2.0" }, initOptions = {}) {
      const deadlineAt = initOptions.timeoutMs !== undefined ? Date.now() + initOptions.timeoutMs : undefined;
      const result = await rpcCall("initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo,
      }, initOptions);
      const remaining = deadlineAt !== undefined ? Math.max(1, deadlineAt - Date.now()) : undefined;
      await sendRpc(
        { jsonrpc: "2.0", method: "notifications/initialized" },
        {
          ...(initOptions.signal ? { signal: initOptions.signal } : {}),
          ...(remaining !== undefined ? { timeoutMs: remaining } : {}),
        },
      );
      return result;
    },
    async listTools(listOptions = {}) {
      const res = await rpcCall("tools/list", {}, listOptions);
      const tools = Array.isArray(res.tools) ? (res.tools as McpToolDescriptor[]) : [];
      return Object.freeze(tools);
    },
    async callTool(name, args = {}, callOptions = {}) {
      const result = await rpcCall("tools/call", { name, arguments: args }, callOptions);
      return toToolCallResult(result);
    },
    async cancelRequest(requestId, reason = "Client cancelled") {
      if (inFlightMethods.get(requestId) === "initialize") {
        throw new Error("MCP specification prohibits cancelling initialize requests.");
      }
      await sendRpc({
        jsonrpc: "2.0",
        method: "notifications/cancelled",
        params: { requestId, reason },
      });
    },
    sendRaw: (msg) => sendRpc(msg),
    transcript: () => Object.freeze([...wire]),
    close: async () => {},
  };
  return Object.freeze(driver);
}

let mcpStdioSeq = 0;

/** Headless MCP JSON-RPC 2.0 client over stdio subprocess with automatic ResourceScope Cleanup Truth. */
export async function createMcpStdioDriver(options: McpStdioDriverOptions): Promise<McpDriver> {
  const killGraceMs = options.killGraceMs ?? 2_000;
  const redact = options.tracePayload === "metadata-only";
  const env = buildChildEnv({
    command: options.command,
    ...(options.inheritEnv !== undefined ? { inheritEnv: options.inheritEnv } : {}),
    ...(options.env !== undefined ? { env: options.env } : {}),
  });
  const detached = process.platform !== "win32";

  const child: ChildProcessWithoutNullStreams = spawn(options.command, [...(options.args ?? [])], {
    cwd: options.cwd,
    env,
    stdio: ["pipe", "pipe", "pipe"],
    detached,
  });

  const lifecycle = createChildLifecycle(child, detached);
  child.stderr.resume();

  let nextId = 1;
  let closed = false;
  let stdinBroken = false;
  const wire: McpWireEntry[] = [];
  const pending = new Map<number, {
    readonly method: string;
    resolve: (v: Record<string, unknown>) => void;
    reject: (err: Error) => void;
  }>();

  const rejectAllPending = (reason: string) => {
    for (const [, waiter] of pending) {
      waiter.reject(new Error(reason));
    }
    pending.clear();
  };

  child.stdin.on("error", () => {
    stdinBroken = true;
    rejectAllPending("MCP stdio stdin pipe write failed.");
  });
  child.stdin.on("close", () => {
    stdinBroken = true;
    rejectAllPending("MCP stdio stdin closed prematurely.");
  });

  const record = (direction: McpWireEntry["direction"], payload: unknown) => {
    const storedPayload = redact ? summarizeMcpPayload(payload) : payload;
    const entry = Object.freeze({ direction, atMs: Date.now(), payload: storedPayload });
    wire.push(entry);
    options.context?.recordWireEvent({ kind: "mcp-stdio", direction, atMs: entry.atMs, payload: storedPayload });
  };

  let stdoutBuf = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    stdoutBuf += chunk;
    let nl = stdoutBuf.indexOf("\n");
    while (nl !== -1) {
      const line = stdoutBuf.slice(0, nl).trim();
      stdoutBuf = stdoutBuf.slice(nl + 1);
      if (line) {
        try {
          const msg: unknown = JSON.parse(line);
          record("server->client", msg);
          if (isPlainObject(msg) && typeof msg.id === "number" && pending.has(msg.id)) {
            // Only match genuine JSON-RPC responses (never server-initiated requests like ping).
            if (isJsonRpcResponse(msg, msg.id)) {
              const waiter = pending.get(msg.id)!;
              pending.delete(msg.id);
              waiter.resolve(msg);
            }
          }
        } catch {
          record("server->client", line);
        }
      }
      nl = stdoutBuf.indexOf("\n");
    }
  });

  void lifecycle.exited.then(({ code, signal }) => {
    closed = true;
    const reason = lifecycle.getSpawnError()
      ? "MCP stdio server failed to spawn."
      : `MCP stdio server exited prematurely (code=${code}, signal=${signal}).`;
    rejectAllPending(reason);
  });

  const sendLine = (msg: Record<string, unknown>, bestEffort = false): void => {
    if (closed || stdinBroken || child.stdin.destroyed || !child.stdin.writable) {
      if (bestEffort) return;
      throw new Error("MCP stdio stdin is closed or unavailable.");
    }
    record("client->server", msg);
    try {
      child.stdin.write(`${JSON.stringify(msg)}\n`, (err) => {
        if (err) {
          stdinBroken = true;
          rejectAllPending("MCP stdio stdin write failed.");
        }
      });
    } catch {
      stdinBroken = true;
      if (!bestEffort) {
        throw new Error("MCP stdio stdin write failed.");
      }
    }
  };

  async function rpcCall(
    method: string,
    params: Record<string, unknown>,
    timeoutMs = 10_000,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    if (signal?.aborted) {
      throw new Error(`MCP stdio method "${method}" aborted.`);
    }
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new Error(`MCP stdio method "${method}" timed out.`);
    }
    if (closed || stdinBroken || lifecycle.getSpawnError() || child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`MCP stdio server is not running for method "${method}".`);
    }

    const id = nextId++;
    const response = await new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        signal?.removeEventListener("abort", onAbort);
        if (method !== "initialize") {
          sendLine({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: id, reason: "Timeout" } }, true);
        }
        reject(new Error(`MCP stdio method "${method}" timed out after ${timeoutMs}ms.`));
      }, timeoutMs);

      const onAbort = () => {
        clearTimeout(timer);
        pending.delete(id);
        // Per MCP 2025-03-26 cancellation spec, initialize requests MUST NOT be cancelled.
        if (method !== "initialize") {
          sendLine({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: id, reason: "Aborted" } }, true);
        }
        reject(new Error(`MCP stdio method "${method}" aborted.`));
      };
      signal?.addEventListener("abort", onAbort, { once: true });

      pending.set(id, {
        method,
        resolve: (v) => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
          resolve(v);
        },
        reject: (err) => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
          reject(err);
        },
      });
      try {
        sendLine({ jsonrpc: "2.0", id, method, params });
      } catch (err) {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        pending.delete(id);
        reject(err instanceof Error ? err : new Error("MCP stdio write failed."));
      }
    });

    if ("error" in response && response.error) {
      throw new Error(
        redact
          ? `MCP method "${method}" returned an error.`
          : `MCP error on "${method}": ${JSON.stringify(response.error)}`,
      );
    }
    return isPlainObject(response.result) ? response.result : {};
  }

  const close = async () => {
    closed = true;
    rejectAllPending("MCP stdio driver closed.");
    const receipt = await lifecycle.terminate(killGraceMs);
    if (receipt.status !== "released") {
      throw new Error(receipt.reason);
    }
  };

  if (options.context) {
    mcpStdioSeq += 1;
    const resourceId = options.resourceId ?? `protocol.mcp-stdio.${child.pid ?? mcpStdioSeq}`;
    try {
      options.context.registerResource({
        id: resourceId,
        ownership: "owned",
        cleanup: () => {
          closed = true;
          rejectAllPending("MCP stdio driver closed during cleanup.");
          return lifecycle.terminate(killGraceMs);
        },
      });
    } catch (err) {
      closed = true;
      await lifecycle.terminate(Math.min(killGraceMs, 500));
      throw err;
    }
  }

  const driver: McpDriver = {
    async initialize(clientInfo = { name: "surfaceloom-protocol", version: "0.2.0" }, initOptions = {}) {
      const timeoutMs = initOptions.timeoutMs ?? 10_000;
      const deadlineAt = Date.now() + timeoutMs;
      const result = await rpcCall(
        "initialize",
        {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo,
        },
        timeoutMs,
        initOptions.signal,
      );
      if (initOptions.signal?.aborted || Date.now() >= deadlineAt) {
        throw new Error("MCP stdio initialize timed out or was aborted.");
      }
      sendLine({ jsonrpc: "2.0", method: "notifications/initialized" });
      return result;
    },
    async listTools(listOptions = {}) {
      const res = await rpcCall("tools/list", {}, listOptions.timeoutMs, listOptions.signal);
      return Object.freeze(Array.isArray(res.tools) ? (res.tools as McpToolDescriptor[]) : []);
    },
    async callTool(name, args = {}, callOptions = {}) {
      const result = await rpcCall("tools/call", { name, arguments: args }, callOptions.timeoutMs, callOptions.signal);
      return toToolCallResult(result);
    },
    async cancelRequest(requestId, reason = "Client cancelled") {
      if (pending.get(requestId)?.method === "initialize") {
        throw new Error("MCP specification prohibits cancelling initialize requests.");
      }
      sendLine({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId, reason } });
    },
    async sendRaw(msg) {
      if (closed || stdinBroken || lifecycle.getSpawnError() || child.exitCode !== null || child.signalCode !== null) {
        throw new Error("MCP stdio server is closed.");
      }
      if (typeof msg.id === "number") {
        const id = msg.id;
        const method = typeof msg.method === "string" ? msg.method : "raw";
        return new Promise<Record<string, unknown>>((resolve, reject) => {
          pending.set(id, { method, resolve, reject });
          try {
            sendLine(msg);
          } catch (err) {
            pending.delete(id);
            reject(err instanceof Error ? err : new Error("MCP stdio sendRaw write failed."));
          }
        });
      }
      sendLine(msg);
      return undefined;
    },
    transcript: () => Object.freeze([...wire]),
    close,
  };
  return Object.freeze(driver);
}
