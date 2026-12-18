import type { IncomingHttpHeaders, ServerResponse } from "node:http";

export interface HttpLedgerRequest {
  readonly sequence: number;
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>;
  /** Aborted on client disconnect, Case cancellation or receiver shutdown. */
  readonly signal: AbortSignal;
}

export interface HttpLedgerResponse {
  /** Defaults to 200 for custom responses. */
  readonly status?: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string | Uint8Array;
}

export function requestHeaders(headers: IncomingHttpHeaders): HttpLedgerRequest["headers"] {
  return Object.freeze(Object.fromEntries(Object.entries(headers).map(([key, value]) =>
    [key, Array.isArray(value) ? Object.freeze([...value]) : value])));
}

export function sendResponse(response: ServerResponse, result: HttpLedgerResponse) {
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    throw new Error("Expected an HTTP ledger response.");
  }
  const { status = 200, headers = {}, body } = result;
  if (!Number.isInteger(status) || status < 200 || status > 599
      || (body !== undefined && typeof body !== "string" && !(body instanceof Uint8Array))
      || !headers || typeof headers !== "object" || Array.isArray(headers)) {
    throw new Error("Invalid HTTP ledger response.");
  }
  const fields = Object.entries(headers);
  if (fields.some(([, value]) => typeof value !== "string")) throw new Error("Invalid response header.");
  response.writeHead(status, Object.fromEntries(fields)).end(body);
}
