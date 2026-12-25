import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type {
  McpToolCallResult,
  McpToolDescriptor,
  McpWireEntry,
  ProtocolCaseContext,
} from "./contracts.js";
import { createSseParser } from "./http-sse-driver.js";

export interface McpDriver {
  initialize(clientInfo?: { name: string; version: string }): Promise<Record<string, unknown>>;
  listTools(options?: { timeoutMs?: number; signal?: AbortSignal }): Promise<readonly McpToolDescriptor[]>;
  callTool(
    name: string,
    args?: Record<string, unknown>,
    options?: { timeoutMs?: number; signal?: AbortSignal },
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
  /** Controls whether wireEvents include full JSON-RPC payloads or metadata only (default: "full"). */
  readonly tracePayload?: "full" | "metadata-only";
}

export interface McpStdioDriverOptions {
  readonly command: string;
  readonly args?: readonly string[];
  readonly cwd?: string;
  readonly env?: Record<string, string | undefined>;
  readonly context?: Pick<ProtocolCaseContext, "registerResource" | "recordWireEvent">;
  readonly resourceId?: string;
  /** Controls whether wireEvents include full JSON-RPC payloads or metadata only (default: "full"). */
  readonly tracePayload?: "full" | "metadata-only";
}

function summarizeMcpPayload(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return Object.freeze({ kind: "raw" });
  }
  const obj = payload as Record<string, unknown>;
  const result = obj.result && typeof obj.result === "object" && !Array.isArray(obj.result)
    ? (obj.result as Record<string, unknown>)
    : undefined;
  return Object.freeze({
    ...(typeof obj.id === "number" || typeof obj.id === "string" ? { id: obj.id } : {}),
    ...(typeof obj.method === "string" ? { method: obj.method } : {}),
    ...("error" in obj && obj.error ? { hasError: true } : {}),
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

/** Headless MCP JSON-RPC 2.0 client over Streamable HTTP (supports both JSON and SSE responses). */
export function createMcpHttpDriver(options: McpHttpDriverOptions): McpDriver {
  let nextId = 1;
  let sessionId: string | undefined;
  const wire: McpWireEntry[] = [];

  const record = (direction: McpWireEntry["direction"], payload: unknown) => {
    const entry = Object.freeze({ direction, atMs: Date.now(), payload });
    wire.push(entry);
    const wirePayload = options.tracePayload === "metadata-only" ? summarizeMcpPayload(payload) : payload;
    options.context?.recordWireEvent({ kind: "mcp-http", direction, atMs: entry.atMs, payload: wirePayload });
  };

  async function sendRpc(
    payload: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown> | undefined> {
    record("client->server", payload);
    const res = await fetch(options.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(sessionId ? { "mcp-session-id": sessionId } : {}),
        ...(options.headers ?? {}),
      },
      body: JSON.stringify(payload),
      ...(signal ? { signal } : {}),
    });
    const nextSession = res.headers.get("mcp-session-id");
    if (nextSession) sessionId = nextSession;

    if (res.status === 202 || res.status === 204) return undefined;
    const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
    const rawText = await res.text();
    if (!res.ok) {
      throw new Error(`MCP HTTP ${res.status}: ${rawText.slice(0, 300)}`);
    }

    if (contentType.includes("text/event-stream")) {
      let lastResponse: Record<string, unknown> | undefined;
      const parser = createSseParser((ev) => {
        try {
          const parsed = JSON.parse(ev.data) as Record<string, unknown>;
          record("server->client", parsed);
          if ("id" in parsed) lastResponse = parsed;
        } catch {
          record("server->client", ev.data);
        }
      });
      parser.push(rawText);
      parser.flush();
      return lastResponse;
    }

    const parsed = rawText.trim() ? (JSON.parse(rawText) as Record<string, unknown>) : undefined;
    if (parsed) record("server->client", parsed);
    return parsed;
  }

  async function rpcCall(
    method: string,
    params: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const id = nextId++;
    const response = await sendRpc({ jsonrpc: "2.0", id, method, params }, signal);
    if (!response) throw new Error(`MCP method "${method}" returned empty response.`);
    if ("error" in response && response.error) {
      throw new Error(`MCP error on "${method}": ${JSON.stringify(response.error)}`);
    }
    return (response.result as Record<string, unknown>) ?? {};
  }

  const driver: McpDriver = {
    async initialize(clientInfo = { name: "surfaceloom-protocol", version: "0.2.0" }) {
      const result = await rpcCall("initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo,
      });
      await sendRpc({ jsonrpc: "2.0", method: "notifications/initialized" });
      return result;
    },
    async listTools(listOptions = {}) {
      const res = await rpcCall("tools/list", {}, listOptions.signal);
      const tools = Array.isArray(res.tools) ? (res.tools as McpToolDescriptor[]) : [];
      return Object.freeze(tools);
    },
    async callTool(name, args = {}, callOptions = {}) {
      const result = await rpcCall("tools/call", { name, arguments: args }, callOptions.signal);
      return toToolCallResult(result);
    },
    async cancelRequest(requestId, reason = "Client cancelled") {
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

/** Headless MCP JSON-RPC 2.0 client over stdio subprocess with automatic ResourceScope Cleanup Truth. */
export async function createMcpStdioDriver(options: McpStdioDriverOptions): Promise<McpDriver> {
  const child: ChildProcessWithoutNullStreams = spawn(options.command, [...(options.args ?? [])], {
    cwd: options.cwd,
    env: options.env ? { ...process.env, ...options.env } : process.env,
    stdio: ["pipe", "pipe", "pipe"],
  });

  let nextId = 1;
  let closed = false;
  const wire: McpWireEntry[] = [];
  const pending = new Map<number, {
    resolve: (v: Record<string, unknown>) => void;
    reject: (err: Error) => void;
  }>();

  const record = (direction: McpWireEntry["direction"], payload: unknown) => {
    const entry = Object.freeze({ direction, atMs: Date.now(), payload });
    wire.push(entry);
    const wirePayload = options.tracePayload === "metadata-only" ? summarizeMcpPayload(payload) : payload;
    options.context?.recordWireEvent({ kind: "mcp-stdio", direction, atMs: entry.atMs, payload: wirePayload });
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
          const msg = JSON.parse(line) as Record<string, unknown>;
          record("server->client", msg);
          if (typeof msg.id === "number" && pending.has(msg.id)) {
            const waiter = pending.get(msg.id)!;
            pending.delete(msg.id);
            waiter.resolve(msg);
          }
        } catch {
          record("server->client", line);
        }
      }
      nl = stdoutBuf.indexOf("\n");
    }
  });

  child.once("exit", (code, signal) => {
    for (const [, waiter] of pending) {
      waiter.reject(new Error(`MCP stdio server exited prematurely (code=${code}, signal=${signal}).`));
    }
    pending.clear();
  });

  const sendLine = (msg: Record<string, unknown>) => {
    record("client->server", msg);
    child.stdin.write(`${JSON.stringify(msg)}\n`);
  };

  async function rpcCall(
    method: string,
    params: Record<string, unknown>,
    timeoutMs = 10_000,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const id = nextId++;
    const response = await new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`MCP stdio method "${method}" timed out after ${timeoutMs}ms.`));
      }, timeoutMs);
      timer.unref?.();

      const onAbort = () => {
        clearTimeout(timer);
        pending.delete(id);
        sendLine({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: id, reason: "Aborted" } });
        reject(new Error(`MCP stdio method "${method}" aborted.`));
      };
      signal?.addEventListener("abort", onAbort, { once: true });

      pending.set(id, {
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
      sendLine({ jsonrpc: "2.0", id, method, params });
    });

    if ("error" in response && response.error) {
      throw new Error(`MCP error on "${method}": ${JSON.stringify(response.error)}`);
    }
    return (response.result as Record<string, unknown>) ?? {};
  }

  const close = async () => {
    if (closed) return;
    closed = true;
    if (child.exitCode === null && child.signalCode === null) {
      child.stdin.end();
      child.kill("SIGTERM");
      await new Promise<void>((resolve) => {
        const force = setTimeout(() => {
          if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
          resolve();
        }, 2_000);
        force.unref?.();
        child.once("exit", () => {
          clearTimeout(force);
          resolve();
        });
      });
    }
  };

  if (options.context) {
    options.context.registerResource({
      id: options.resourceId ?? `protocol.mcp-stdio.${child.pid ?? "proc"}`,
      ownership: "owned",
      cleanup: async () => {
        await close();
        return { status: "released" };
      },
    });
  }

  const driver: McpDriver = {
    async initialize(clientInfo = { name: "surfaceloom-protocol", version: "0.2.0" }) {
      const result = await rpcCall("initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo,
      });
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
      sendLine({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId, reason } });
    },
    async sendRaw(msg) {
      if (typeof msg.id === "number") {
        return new Promise<Record<string, unknown>>((resolve, reject) => {
          pending.set(msg.id as number, { resolve, reject });
          sendLine(msg);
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
