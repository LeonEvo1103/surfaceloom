import type { Readable, Writable } from "node:stream";

import {
  serveStdio, StdioServerTransport, type StdioServerHandle,
} from "@modelcontextprotocol/server/stdio";

import type { AgentTestService } from "../agent-service.js";
import { createSurfaceLoomMcpServer } from "./server.js";

const defaultMaxStdioBufferBytes = 4 * 1024 * 1024;
const maxAllowedStdioBufferBytes = 16 * 1024 * 1024;

export interface SurfaceLoomMcpStdioServer {
  close(): Promise<void>;
}

export interface ServeMcpStdioOptions {
  readonly stdin?: Readable;
  readonly stdout?: Writable;
  readonly maxBufferSize?: number;
  readonly onerror?: (error: Error) => void;
}

export function serveSurfaceLoomMcpStdio(
  service: AgentTestService,
  options: ServeMcpStdioOptions = {},
): SurfaceLoomMcpStdioServer {
  const maxBufferSize = options.maxBufferSize ?? defaultMaxStdioBufferBytes;
  if (!Number.isSafeInteger(maxBufferSize) || maxBufferSize <= 0
      || maxBufferSize > maxAllowedStdioBufferBytes) {
    throw new TypeError(`maxBufferSize must be 1..${maxAllowedStdioBufferBytes}.`);
  }
  const transport = new StdioServerTransport(
    options.stdin ?? process.stdin,
    options.stdout ?? process.stdout,
    { maxBufferSize },
  );
  const handle: StdioServerHandle = serveStdio(
    () => createSurfaceLoomMcpServer(service),
    {
      transport,
      ...(options.onerror === undefined ? {} : { onerror: options.onerror }),
    },
  );
  let closing: Promise<void> | undefined;
  return Object.freeze({
    close: () => {
      closing ??= handle.close();
      return closing;
    },
  });
}
