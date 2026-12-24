import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { ProtocolCaseContext, ScriptedLlmRequestRecord, ScriptedLlmTurn } from "./contracts.js";
import { ProtocolAssertionError } from "./phase-runner.js";

export interface ScriptedLlmProviderOptions {
  readonly turns: readonly ScriptedLlmTurn[];
  /** Register the loopback server with the case ResourceScope for automatic Cleanup Truth. */
  readonly context?: Pick<ProtocolCaseContext, "registerResource">;
  readonly resourceId?: string;
}

export interface ScriptedLlmProvider {
  readonly baseUrl: string;
  readonly requests: () => readonly ScriptedLlmRequestRecord[];
  readonly remainingTurns: () => number;
  readonly assertNoRequestsAfter: (timestampMs: number) => void;
  readonly close: () => Promise<void>;
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function deepFreeze<T>(value: T): T {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) return value;
  for (const item of Object.values(value as Record<string, unknown>)) {
    deepFreeze(item);
  }
  return Object.freeze(value);
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw.trim()) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function writeSseFrame(res: ServerResponse, payload: string, eol: string, event?: string): void {
  const prefix = event ? `event: ${event}${eol}` : "";
  res.write(`${prefix}data: ${payload}${eol}${eol}`);
}

async function respondOpenAi(
  res: ServerResponse,
  turn: ScriptedLlmTurn,
  stream: boolean,
): Promise<void> {
  const eol = turn.fault?.lineEnding ?? "\n";
  const toolCalls = (turn.toolCalls ?? []).map((tc, index) => ({
    id: tc.id ?? `call_${index + 1}`,
    type: "function",
    function: { name: tc.name, arguments: JSON.stringify(tc.arguments) },
  }));
  const finishReason = turn.finishReason ?? (toolCalls.length > 0 ? "tool_calls" : "stop");

  if (!stream) {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      id: "chatcmpl-scripted",
      object: "chat.completion",
      choices: [{
        index: 0,
        message: {
          role: "assistant",
          content: turn.text ?? null,
          ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
        },
        finish_reason: finishReason,
      }],
    }));
    return;
  }

  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  const textChunks = turn.chunks ?? (turn.text ? [turn.text] : []);
  let emitted = 0;
  const maybeDrop = () => {
    emitted += 1;
    if (turn.fault?.dropAfterChunks !== undefined && emitted >= turn.fault.dropAfterChunks) {
      res.socket?.destroy();
      return true;
    }
    return false;
  };

  for (const delta of textChunks) {
    if (turn.fault?.chunkDelayMs) await delay(turn.fault.chunkDelayMs);
    if (res.writableEnded || res.destroyed) return;
    writeSseFrame(res, JSON.stringify({
      id: "chatcmpl-scripted",
      object: "chat.completion.chunk",
      choices: [{ index: 0, delta: { content: delta }, finish_reason: null }],
    }), eol);
    if (maybeDrop()) return;
  }

  if (toolCalls.length > 0 && !res.destroyed) {
    if (turn.fault?.chunkDelayMs) await delay(turn.fault.chunkDelayMs);
    writeSseFrame(res, JSON.stringify({
      id: "chatcmpl-scripted",
      object: "chat.completion.chunk",
      choices: [{
        index: 0,
        delta: { tool_calls: toolCalls.map((tc, index) => ({ index, ...tc })) },
        finish_reason: null,
      }],
    }), eol);
    if (maybeDrop()) return;
  }

  if (turn.fault?.errorInSuccessFrame && !res.destroyed) {
    writeSseFrame(res, JSON.stringify({
      type: "result",
      subtype: "success",
      is_error: true,
      result: turn.fault.errorInSuccessFrame,
    }), eol);
  }

  if (!res.destroyed) {
    writeSseFrame(res, JSON.stringify({
      id: "chatcmpl-scripted",
      object: "chat.completion.chunk",
      choices: [{ index: 0, delta: {}, finish_reason: finishReason }],
    }), eol);
    writeSseFrame(res, "[DONE]", eol);
    res.end();
  }
}

async function respondAnthropic(
  res: ServerResponse,
  turn: ScriptedLlmTurn,
  stream: boolean,
): Promise<void> {
  const eol = turn.fault?.lineEnding ?? "\n";
  const contentBlocks = [
    ...(turn.text ? [{ type: "text", text: turn.text }] : []),
    ...(turn.toolCalls ?? []).map((tc, index) => ({
      type: "tool_use",
      id: tc.id ?? `toolu_${index + 1}`,
      name: tc.name,
      input: tc.arguments,
    })),
  ];

  if (!stream) {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      id: "msg-scripted",
      type: "message",
      role: "assistant",
      content: contentBlocks,
      stop_reason: turn.finishReason ?? (turn.toolCalls?.length ? "tool_use" : "end_turn"),
    }));
    return;
  }

  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  writeSseFrame(res, JSON.stringify({ type: "message_start", message: { id: "msg-scripted" } }), eol, "message_start");
  const chunks = turn.chunks ?? (turn.text ? [turn.text] : []);
  let emitted = 0;
  for (const text of chunks) {
    if (turn.fault?.chunkDelayMs) await delay(turn.fault.chunkDelayMs);
    if (res.writableEnded || res.destroyed) return;
    writeSseFrame(res, JSON.stringify({
      type: "content_block_delta",
      index: 0,
      delta: { type: "text_delta", text },
    }), eol, "content_block_delta");
    emitted += 1;
    if (turn.fault?.dropAfterChunks !== undefined && emitted >= turn.fault.dropAfterChunks) {
      res.socket?.destroy();
      return;
    }
  }
  if (!res.destroyed) {
    writeSseFrame(res, JSON.stringify({ type: "message_stop" }), eol, "message_stop");
    res.end();
  }
}

export async function createScriptedLlmProvider(
  options: ScriptedLlmProviderOptions,
): Promise<ScriptedLlmProvider> {
  const queue = [...options.turns];
  const recorded: ScriptedLlmRequestRecord[] = [];
  let seq = 0;

  const server: Server = createServer(async (req, res) => {
    const receivedAtMs = Date.now();
    const receivedAtMonotonicMs = performance.now();
    const body = await readJsonBody(req);
    const frozenBody = deepFreeze(typeof body === "object" && body !== null ? structuredClone(body) : body);
    seq += 1;
    recorded.push(Object.freeze({
      sequence: seq,
      receivedAtMs,
      receivedAtMonotonicMs,
      method: req.method ?? "POST",
      path: req.url ?? "/",
      headers: Object.freeze({ ...req.headers }),
      body: frozenBody,
    }));

    const turn = queue.shift();
    if (!turn) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "ScriptedLlmProvider: no scripted turns remaining." }));
      return;
    }

    if (turn.fault?.delayMs) await delay(turn.fault.delayMs);
    if (res.destroyed) return;

    if (turn.fault?.httpStatus) {
      res.writeHead(turn.fault.httpStatus, {
        "content-type": "application/json",
        ...(turn.fault.headers ?? {}),
      });
      res.end(JSON.stringify(turn.fault.errorBody ?? { error: { message: `Injected HTTP ${turn.fault.httpStatus}` } }));
      return;
    }

    const isStream = Boolean(typeof body === "object" && body !== null && (body as { stream?: unknown }).stream === true);
    if ((req.url ?? "").includes("/messages")) {
      await respondAnthropic(res, turn, isStream);
    } else {
      await respondOpenAi(res, turn, isStream);
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });

  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  let closed = false;

  const close = async () => {
    if (closed) return;
    closed = true;
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };

  if (options.context) {
    options.context.registerResource({
      id: options.resourceId ?? `protocol.llm-provider.${port}`,
      ownership: "owned",
      cleanup: async () => {
        await close();
        return { status: "released" };
      },
    });
  }

  return Object.freeze({
    baseUrl,
    requests: () => Object.freeze([...recorded]),
    remainingTurns: () => queue.length,
    assertNoRequestsAfter(timestampMs: number) {
      if (!Number.isFinite(timestampMs)) {
        throw new ProtocolAssertionError("assertNoRequestsAfter requires a finite timestampMs.", {
          expected: "finite number",
          actual: timestampMs,
        });
      }
      const late = recorded.filter((r) => r.receivedAtMs >= timestampMs);
      if (late.length > 0) {
        throw new ProtocolAssertionError(
          `Expected 0 LLM requests at or after ${timestampMs}ms, but observed ${late.length} late/same-ms request(s) (first at ${late[0]!.receivedAtMs}ms).`,
          { expected: 0, actual: late.length, wireEvents: late },
        );
      }
    },
    close,
  });
}
