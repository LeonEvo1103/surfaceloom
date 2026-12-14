import { once } from "node:events";
import type { IncomingHttpHeaders, IncomingMessage } from "node:http";
import type { TraceValue } from "@surfaceloom/core";

export interface HttpLedgerOptions {
  readonly resource: string;
  readonly method?: string;
  readonly reply?: { readonly status: number; readonly json?: TraceValue };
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
  const { snippetBytes = 0, extractRunId, method = "POST", reply } = options;
  if (!Number.isSafeInteger(snippetBytes) || snippetBytes < 0 || snippetBytes > 4096) {
    throw new Error("snippetBytes must be between 0 and 4096.");
  }
  if (extractRunId !== undefined && typeof extractRunId !== "function") {
    throw new Error("HTTP ledger run identity extractor must be a function.");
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
    if (sequence > 256) { state.dropped++; return; }
    records.push(Object.freeze({ sequence, monotonicMs, wallMs, path, method,
      runId: typeof id === "string" ? id : null, bodyBytes,
      ...(snippetBytes ? { snippet: Buffer.concat(chunks).toString("utf8") } : {}),
      truncated: snippetBytes > 0 && bodyBytes > snippetBytes }));
  }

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
    try {
      await record(request);
      response.writeHead(status, json === undefined ? {} : { "Content-Type": "application/json" }).end(json);
    } catch {
      fail();
      response.writeHead(500).end();
    } finally {
      state.pending--;
    }
  });
  server.on("clientError", (_error, socket) => { fail(); socket.destroy(); });
  server.on("error", fail);
  let closing: Promise<void> | undefined;
  function close() {
    state.closing = true;
    return closing ??= new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  }

  signal.throwIfAborted();
  server.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    signal.throwIfAborted();
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("HTTP receiver failed to bind.");
    return { url: `http://127.0.0.1:${address.port}${path}`, state, close,
      records: () => records.slice().sort((a, b) => a.sequence - b.sequence) };
  } catch (error) {
    if (server.listening) await close();
    throw error;
  }
}
