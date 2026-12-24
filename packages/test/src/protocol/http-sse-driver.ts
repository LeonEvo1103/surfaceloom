import http from "node:http";
import type { ProtocolCaseContext, SseEvent, SseReadResult } from "./contracts.js";

export interface HttpSseDriverOptions {
  readonly baseUrl: string;
  readonly defaultHeaders?: Record<string, string>;
  readonly context?: Pick<ProtocolCaseContext, "signal" | "recordWireEvent">;
}

export interface HttpJsonResponse<T = unknown> {
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly body: T;
  readonly rawText: string;
  readonly durationMs: number;
}

export interface SseStreamRequestOptions {
  readonly method?: "GET" | "POST";
  readonly headers?: Record<string, string>;
  readonly body?: unknown;
  /** Abort the client stream immediately after receiving N events (tests server-side cancellation). */
  readonly abortAfterEvents?: number;
  /** Destroy the raw TCP socket after receiving N bytes (tests abrupt disconnect handling). */
  readonly dropSocketAfterBytes?: number;
  readonly signal?: AbortSignal;
}

export interface HttpSseDriver {
  readonly baseUrl: string;
  requestJson<T = unknown>(
    method: string,
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
  ): Promise<HttpJsonResponse<T>>;
  streamSse(path: string, options?: SseStreamRequestOptions): Promise<SseReadResult>;
  /** Fire N concurrent calls (e.g. duplicate approval clicks) and return all settled outcomes. */
  concurrent<T>(tasks: readonly (() => Promise<T>)[]): Promise<readonly PromiseSettledResult<T>[]>;
}

/**
 * Incremental WHATWG-compliant SSE frame splitter handling LF (\n\n), CRLF (\r\n\r\n),
 * and CR (\r\r) event boundaries without dropping events split across chunk boundaries.
 */
export function createSseParser(onEvent: (event: SseEvent) => void): {
  push: (chunk: string) => void;
  flush: () => void;
} {
  let buffer = "";
  let pendingCr = false;

  const emitBlock = (block: string) => {
    const lines = block.split("\n");
    let eventName: string | undefined;
    let id: string | undefined;
    const dataLines: string[] = [];
    for (const line of lines) {
      if (!line || line.startsWith(":")) continue;
      const colon = line.indexOf(":");
      const field = colon === -1 ? line : line.slice(0, colon);
      let value = colon === -1 ? "" : line.slice(colon + 1);
      if (value.startsWith(" ")) value = value.slice(1);
      if (field === "event") eventName = value;
      else if (field === "id") id = value;
      else if (field === "data") dataLines.push(value);
    }
    if (dataLines.length > 0) {
      onEvent(Object.freeze({
        ...(eventName !== undefined ? { event: eventName } : {}),
        ...(id !== undefined ? { id } : {}),
        data: dataLines.join("\n"),
        receivedAtMs: Date.now(),
      }));
    }
  };

  const drain = () => {
    let sep = buffer.indexOf("\n\n");
    while (sep !== -1) {
      const block = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      if (block.trim().length > 0) emitBlock(block);
      sep = buffer.indexOf("\n\n");
    }
  };

  return {
    push(chunk: string) {
      if (!chunk) return;
      let normalized = "";
      let i = 0;
      if (pendingCr) {
        pendingCr = false;
        if (chunk[0] === "\n") i = 1;
      }
      for (; i < chunk.length; i++) {
        const ch = chunk[i]!;
        if (ch === "\r") {
          normalized += "\n";
          if (i + 1 < chunk.length) {
            if (chunk[i + 1] === "\n") i += 1;
          } else {
            pendingCr = true;
          }
        } else {
          normalized += ch;
        }
      }
      buffer += normalized;
      drain();
    },
    flush() {
      pendingCr = false;
      if (buffer.trim().length > 0) emitBlock(buffer);
      buffer = "";
    },
  };
}

function normalizeHeaders(headers: http.IncomingHttpHeaders): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (typeof v === "string") out[k.toLowerCase()] = v;
    else if (Array.isArray(v)) out[k.toLowerCase()] = v.join(", ");
  }
  return out;
}

export function createHttpSseDriver(options: HttpSseDriverOptions): HttpSseDriver {
  const base = options.baseUrl.replace(/\/+$/, "");

  const resolveUrl = (path: string) =>
    path.startsWith("http://") || path.startsWith("https://")
      ? new URL(path)
      : new URL(`${base}${path.startsWith("/") ? path : `/${path}`}`);

  async function requestJson<T = unknown>(
    method: string,
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
  ): Promise<HttpJsonResponse<T>> {
    const startedAt = Date.now();
    const url = resolveUrl(path);
    const mergedHeaders: Record<string, string> = {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(options.defaultHeaders ?? {}),
      ...(headers ?? {}),
    };
    const res = await fetch(url, {
      method,
      headers: mergedHeaders,
      ...(body !== undefined ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
      ...(options.context?.signal ? { signal: options.context.signal } : {}),
    });
    const rawText = await res.text();
    let parsed: unknown = rawText;
    try {
      parsed = rawText.trim() ? JSON.parse(rawText) : undefined;
    } catch {
      parsed = rawText;
    }
    const respHeaders: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      respHeaders[k.toLowerCase()] = v;
    });
    const durationMs = Date.now() - startedAt;
    options.context?.recordWireEvent({ kind: "http", method, path: url.pathname, status: res.status, durationMs });
    return Object.freeze({ status: res.status, headers: respHeaders, body: parsed as T, rawText, durationMs });
  }

  async function streamSse(path: string, reqOptions: SseStreamRequestOptions = {}): Promise<SseReadResult> {
    const startedAt = Date.now();
    const url = resolveUrl(path);
    const events: SseEvent[] = [];
    const payload = reqOptions.body !== undefined
      ? (typeof reqOptions.body === "string" ? reqOptions.body : JSON.stringify(reqOptions.body))
      : undefined;

    return new Promise<SseReadResult>((resolve, reject) => {
      let aborted = false;
      let abortedAtMs: number | undefined;
      let abortedAtMonotonicMs: number | undefined;
      let droppedBySocket = false;
      let settled = false;
      let status = 0;
      let respHeaders: Record<string, string> = {};
      let bytesReceived = 0;

      const activeSignal = reqOptions.signal ?? options.context?.signal;
      let onSignalAbort: (() => void) | undefined;

      const finish = () => {
        if (settled) return;
        settled = true;
        if (activeSignal && onSignalAbort) {
          activeSignal.removeEventListener("abort", onSignalAbort);
        }
        options.context?.recordWireEvent({
          kind: "sse", path: url.pathname, status, eventCount: events.length, aborted, droppedBySocket,
        });
        resolve(Object.freeze({
          status, headers: respHeaders, events: Object.freeze([...events]),
          aborted,
          ...(abortedAtMs !== undefined ? { abortedAtMs } : {}),
          ...(abortedAtMonotonicMs !== undefined ? { abortedAtMonotonicMs } : {}),
          droppedBySocket, durationMs: Date.now() - startedAt,
        }));
      };

      const req = http.request({
        hostname: url.hostname,
        port: url.port || (url.protocol === "https:" ? 443 : 80),
        path: `${url.pathname}${url.search}`,
        method: reqOptions.method ?? (payload !== undefined ? "POST" : "GET"),
        headers: {
          accept: "text/event-stream",
          ...(payload !== undefined ? { "content-type": "application/json", "content-length": String(Buffer.byteLength(payload)) } : {}),
          ...(options.defaultHeaders ?? {}),
          ...(reqOptions.headers ?? {}),
        },
      }, (res) => {
        status = res.statusCode ?? 0;
        respHeaders = normalizeHeaders(res.headers);
        const parser = createSseParser((ev) => {
          if (aborted) return;
          events.push(ev);
          if (reqOptions.abortAfterEvents !== undefined && events.length >= reqOptions.abortAfterEvents) {
            aborted = true;
            abortedAtMs = Date.now();
            abortedAtMonotonicMs = performance.now();
            res.destroy();
            req.destroy();
            finish();
          }
        });

        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          if (settled || aborted) return;
          bytesReceived += Buffer.byteLength(chunk, "utf8");
          if (reqOptions.dropSocketAfterBytes !== undefined && bytesReceived >= reqOptions.dropSocketAfterBytes) {
            aborted = true;
            abortedAtMs = Date.now();
            abortedAtMonotonicMs = performance.now();
            droppedBySocket = true;
            res.socket?.destroy();
            req.destroy();
            finish();
            return;
          }
          parser.push(chunk);
        });
        res.on("end", () => {
          if (!aborted) parser.flush();
          finish();
        });
        res.on("close", () => {
          if (!settled) {
            if (!aborted) droppedBySocket = true;
            finish();
          }
        });
        res.on("error", () => {
          if (!settled) {
            droppedBySocket = true;
            finish();
          }
        });
      });

      onSignalAbort = () => {
        aborted = true;
        abortedAtMs = Date.now();
        abortedAtMonotonicMs = performance.now();
        req.destroy();
        finish();
      };
      if (activeSignal) {
        if (activeSignal.aborted) {
          onSignalAbort();
          return;
        }
        activeSignal.addEventListener("abort", onSignalAbort, { once: true });
      }

      req.on("error", (err) => {
        if (settled) return;
        if (aborted) finish();
        else {
          settled = true;
          if (activeSignal && onSignalAbort) {
            activeSignal.removeEventListener("abort", onSignalAbort);
          }
          reject(err);
        }
      });

      if (payload !== undefined) req.write(payload);
      req.end();
    });
  }

  return Object.freeze({
    baseUrl: base,
    requestJson,
    streamSse,
    concurrent: async <T>(tasks: readonly (() => Promise<T>)[]) =>
      Object.freeze(await Promise.allSettled(tasks.map((fn) => fn()))),
  });
}
