import { once } from "node:events";
import type { IncomingHttpHeaders, IncomingMessage } from "node:http";
import { setImmediate } from "node:timers/promises";
import type { TraceValue } from "@surfaceloom/core";

import { requestHeaders, sendResponse, type HttpLedgerRequest, type HttpLedgerResponse } from "./http-response.js";

export interface HttpLedgerOptions {
  readonly resource: string;
  readonly method?: string;
  readonly reply?: { readonly status: number; readonly json?: TraceValue };
  /** Runs after recording the request. Mutually exclusive with reply. */
  readonly respond?: (request: HttpLedgerRequest) => HttpLedgerResponse | Promise<HttpLedgerResponse>;
  /** Omit only when the unique endpoint itself establishes attribution. Never inferred. */
  readonly extractRunId?: (request: {
    readonly headers: Readonly<IncomingHttpHeaders>; readonly method: string; readonly path: string;
  }) => string | undefined;
  /** Off by default. A clipped opt-in sample makes the observation incomplete. */
  readonly snippetBytes?: number;
}

export interface HttpDelivery {
  readonly sequence: number;
  readonly monotonicMs: number;
  readonly wallMs: number;
  readonly path: string;
  readonly method: string;
  readonly runId: string | null;
  readonly bodyBytes: number;
  readonly snippet?: string;
  readonly truncated: boolean;
}

export async function startReceiver(path: string, options: HttpLedgerOptions, signal: AbortSignal) {
  const { snippetBytes = 0, extractRunId, method = "POST", reply, respond } = options;
  if (!Number.isSafeInteger(snippetBytes) || snippetBytes < 0 || snippetBytes > 4096) {
    throw new Error("snippetBytes must be between 0 and 4096.");
  }
  if (extractRunId !== undefined && typeof extractRunId !== "function") {
    throw new Error("HTTP ledger run identity extractor must be a function.");
  }
  if (respond !== undefined && (typeof respond !== "function" || reply !== undefined)) {
    throw new Error("HTTP ledger respond must be a function and cannot be combined with reply.");
  }
  const status = reply?.status ?? 204;
  if (!Number.isInteger(status) || status < 200 || status > 599 || !/^[A-Z]+$/u.test(method)) {
    throw new Error("Invalid HTTP ledger reply or method.");
  }
  const json = JSON.stringify(reply?.json);
  const records: HttpDelivery[] = [];
  const state = { pending: 0, received: 0, failed: false, unexpected: 0, dropped: 0, closing: false };
  const fail = () => { state.failed = true; };

  async function record(request: IncomingMessage) {
    const sequence = ++state.received;
    const monotonicMs = performance.now();
    const wallMs = Date.now();
    const id = extractRunId?.({ headers: request.headers, path, method });
    const chunks: Buffer[] = [];
    let bodyBytes = 0;
    for await (const chunk of request) {
      if (bodyBytes < snippetBytes) chunks.push(chunk.subarray(0, snippetBytes - bodyBytes));
      bodyBytes += chunk.length;
    }
    if (!request.complete) throw new Error("Incomplete request.");
    if (sequence > 256) { state.dropped++; return sequence; }
    records.push(Object.freeze({ sequence, monotonicMs, wallMs, path, method,
      runId: typeof id === "string" ? id : null, bodyBytes,
      ...(snippetBytes ? { snippet: Buffer.concat(chunks).toString("utf8") } : {}),
      truncated: snippetBytes > 0 && bodyBytes > snippetBytes }));
    return sequence;
  }

  const responding = new Set<() => void>();
  const abortResponses = () => { for (const stop of responding) stop(); };
  const { createServer } = await import("node:http");
  const server = createServer(async (request, response) => {
    request.on("error", fail);
    response.on("error", fail);
    if (request.url !== path || request.method !== method) {
      state.unexpected++;
      request.resume();
      response.writeHead(404).end();
      return;
    }
    state.pending++;
    let stop: (() => void) | undefined;
    try {
      const sequence = await record(request);
      if (!respond) {
        response.writeHead(status, json === undefined ? {} : { "Content-Type": "application/json" }).end(json);
        return;
      }
      if (state.closing || signal.aborted || response.destroyed) {
        response.destroy();
        return;
      }
      const task = new AbortController();
      stop = () => { task.abort(); response.destroy(); };
      responding.add(stop);
      // IncomingMessage closes after the body is read, even for a connected client.
      response.once("close", stop);
      const result = await respond(Object.freeze({ sequence, path, method,
        headers: requestHeaders(request.headers), signal: task.signal }));
      if (!task.signal.aborted && !response.destroyed) sendResponse(response, result);
    } catch {
      fail();
      if (!response.destroyed && !response.headersSent) response.writeHead(500).end();
      else response.destroy();
    } finally {
      if (stop) {
        response.off("close", stop);
        responding.delete(stop);
      }
      state.pending--;
    }
  });
  server.on("clientError", (_error, socket) => { fail(); socket.destroy(); });
  server.on("error", fail);
  let closing: Promise<void> | undefined;
  function close() {
    if (closing) return closing;
    state.closing = true;
    signal.removeEventListener("abort", abortResponses);
    closing = new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      server.closeAllConnections();
    }).then(async () => {
      // Let abort listeners settle their promise chains, without waiting forever for user code.
      if (responding.size) await setImmediate();
      if (responding.size) throw new Error("HTTP ledger response callback did not stop.");
    });
    abortResponses();
    return closing;
  }

  signal.throwIfAborted();
  server.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    signal.throwIfAborted();
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("HTTP receiver failed to bind.");
    if (respond) signal.addEventListener("abort", abortResponses, { once: true });
    return { url: `http://127.0.0.1:${address.port}${path}`, state, close,
      records: () => records.slice().sort((a, b) => a.sequence - b.sequence) };
  } catch (error) {
    if (server.listening) await close();
    throw error;
  }
}
