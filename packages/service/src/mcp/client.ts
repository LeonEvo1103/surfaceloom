import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { AgentTestService } from "../agent-service.js";
import { listenSurfaceLoomMcp } from "./http.js";
import { createSurfaceLoomMcpHandler } from "./server.js";

export type ToolCall = (name: string, args: Record<string, unknown>, signal: AbortSignal) => Promise<unknown>;

export class ToolRejected extends Error {}

export async function withLocalClient<T>(service: AgentTestService, signal: AbortSignal,
  action: (call: ToolCall) => Promise<T>): Promise<T> {
  const client = new Client({ name: "surfaceloom-verify", version: "1.0.0" });
  const server = await listenSurfaceLoomMcp(createSurfaceLoomMcpHandler(service));
  try {
    await client.connect(new StreamableHTTPClientTransport(server.url), { signal });
    return await action(async (name, args, active) => {
      active.throwIfAborted();
      const result = await client.callTool({ name, arguments: args }, { signal: active, timeout: 10_000 });
      if (result.isError) {
        const first = result.content[0];
        throw new ToolRejected(first?.type === "text" ? first.text : `${name} failed.`);
      }
      return result.structuredContent;
    });
  } finally {
    try { await client.close(); } finally { await server.close(); }
  }
}
