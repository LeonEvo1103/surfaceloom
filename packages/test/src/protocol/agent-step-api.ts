import { performance } from "node:perf_hooks";
import type { McpToolCallResult } from "./contracts.js";
import {
  AgentStepExecutionError,
  createTrustedAgentStepError,
  type AgentStepDriver,
  type AgentStepDriverResult,
  type AgentStepExecutionInput,
  type AgentStepToolCallRecord,
  type ApiToolLoopDriverOptions,
} from "./agent-step-contracts.js";
import {
  assertSafeMachineId,
  isPlainObject,
  normalizeVerdict,
  parseStrictJsonObject,
  safeSerializeJson,
} from "./agent-step-normalize.js";

interface ValidatedToolCall {
  readonly id: string;
  readonly toolName: string;
  readonly rawArguments: string;
  readonly parsedArgs: Record<string, unknown>;
}

interface RegisteredTool {
  readonly description?: string;
  readonly parameters: Record<string, unknown>;
  readonly isMcp: boolean;
  execute(args: Record<string, unknown>, meta: { readonly signal: AbortSignal; readonly step: number }): Promise<unknown>;
}

function sanitizeMcpResultForLlm(result: McpToolCallResult): Record<string, unknown> {
  return {
    content: result.content,
    ...(result.structuredContent !== undefined ? { structuredContent: result.structuredContent } : {}),
    ...(result.isError !== undefined ? { isError: result.isError } : {}),
  };
}

function remainingBudgetMs(input: AgentStepExecutionInput): number {
  return Math.max(1, Math.floor(input.deadlineMonotonicMs - performance.now()));
}

function throwIfAbortedOrExpired(input: AgentStepExecutionInput): void {
  if (input.signal.aborted || performance.now() >= input.deadlineMonotonicMs) {
    throw createTrustedAgentStepError("timeout", "API tool-loop driver timed out or was aborted.");
  }
}

/**
 * Bounded OpenAI-compatible API tool-loop driver.
 * Wires direct JS/TS UI tools (Playwright / AX / UIA / Rune) and/or live MCP tools
 * with strict pre-execution batch validation, fail-closed tool failure handling, and zero secret leakage.
 */
export function createApiToolLoopDriver(options: ApiToolLoopDriverOptions): AgentStepDriver {
  if (typeof options.baseUrl !== "string" || !options.baseUrl.trim()) {
    throw createTrustedAgentStepError("invalid_options", "createApiToolLoopDriver requires a non-empty baseUrl.");
  }
  if (typeof options.model !== "string" || !options.model.trim()) {
    throw createTrustedAgentStepError("invalid_options", "createApiToolLoopDriver requires a non-empty model.");
  }
  const driverName = options.name !== undefined ? assertSafeMachineId(options.name, "driver name") : "api-tool-loop";
  const baseUrl = options.baseUrl.replace(/\/+$/, "");
  const endpointPath = options.endpointPath ?? "/v1/chat/completions";
  const localTools = [...(options.tools ?? [])];
  const mcpClient = options.mcp;

  const seenLocal = new Set<string>();
  for (const tool of localTools) {
    assertSafeMachineId(tool.name, "tool name");
    if (seenLocal.has(tool.name)) {
      throw createTrustedAgentStepError("invalid_options", "Duplicate local tool name registered.");
    }
    seenLocal.add(tool.name);
  }

  return Object.freeze({
    name: driverName,
    async execute(input: AgentStepExecutionInput): Promise<AgentStepDriverResult> {
      throwIfAbortedOrExpired(input);

      const allowedSet = new Set(input.allowedTools);
      const toolRegistry = new Map<string, RegisteredTool>();

      for (const tool of localTools) {
        if (!allowedSet.has(tool.name)) continue;
        const fixedTool = tool;
        toolRegistry.set(fixedTool.name, {
          ...(fixedTool.description !== undefined ? { description: fixedTool.description } : {}),
          parameters: fixedTool.parameters ?? { type: "object", properties: {} },
          isMcp: false,
          execute: async (args, meta) => fixedTool.execute(args, meta),
        });
      }

      if (mcpClient) {
        let mcpTools;
        try {
          mcpTools = await mcpClient.listTools({
            signal: input.signal,
            timeoutMs: remainingBudgetMs(input),
          });
        } catch {
          throwIfAbortedOrExpired(input);
          throw createTrustedAgentStepError("driver_failed", "MCP tool discovery failed.");
        }
        throwIfAbortedOrExpired(input);

        for (const desc of mcpTools) {
          const fixedName = typeof desc?.name === "string" ? desc.name : "";
          if (!fixedName || !allowedSet.has(fixedName)) continue;
          if (toolRegistry.has(fixedName)) {
            throw createTrustedAgentStepError("invalid_options", "Duplicate tool name across local and MCP tools.");
          }
          const fixedDescription = typeof desc.description === "string" ? desc.description : undefined;
          const fixedSchema = isPlainObject(desc.inputSchema)
            ? desc.inputSchema
            : { type: "object", properties: {} };
          toolRegistry.set(fixedName, {
            ...(fixedDescription !== undefined ? { description: fixedDescription } : {}),
            parameters: fixedSchema,
            isMcp: true,
            execute: async (args, meta) => mcpClient.callTool(fixedName, args, {
              signal: meta.signal,
              timeoutMs: remainingBudgetMs(input),
            }),
          });
        }
      }

      for (const requiredTool of allowedSet) {
        if (!toolRegistry.has(requiredTool)) {
          throw createTrustedAgentStepError("invalid_options", "allowedTools references an unregistered tool.");
        }
      }

      const openAiTools = [...toolRegistry.entries()].map(([name, def]) => ({
        type: "function",
        function: {
          name,
          ...(def.description !== undefined ? { description: def.description } : {}),
          parameters: def.parameters,
        },
      }));

      const verifyInstruction = input.mode === "act-and-verify"
        ? ' When finished, reply ONLY with a JSON object: {"status":"achieved"|"not_achieved"|"uncertain","evidenceRefs":["evidence-id"]}.'
        : "";
      const systemText = `${options.systemPrompt ?? "You are a bounded test-execution agent. Use only the provided tools to accomplish the goal."}${verifyInstruction}`;

      const messages: Record<string, unknown>[] = [
        { role: "system", content: systemText },
        { role: "user", content: input.goal },
      ];
      const toolCalls: AgentStepToolCallRecord[] = [];
      let stepsExecuted = 0;

      while (stepsExecuted < input.maxSteps) {
        throwIfAbortedOrExpired(input);
        stepsExecuted += 1;

        let res: Response;
        try {
          res = await fetch(`${baseUrl}${endpointPath}`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              ...(options.apiKey ? { authorization: `Bearer ${options.apiKey}` } : {}),
              ...(options.headers ?? {}),
            },
            body: safeSerializeJson({
              model: options.model,
              stream: false,
              messages,
              tools: openAiTools,
            }, "API request body"),
            signal: input.signal,
          });
        } catch (err) {
          if (err instanceof AgentStepExecutionError) throw err;
          throwIfAbortedOrExpired(input);
          throw createTrustedAgentStepError("driver_failed", "API tool-loop HTTP request failed.");
        }
        throwIfAbortedOrExpired(input);

        if (!res.ok) {
          throw createTrustedAgentStepError("driver_failed", `API tool-loop received HTTP ${res.status}.`);
        }

        let payload: unknown;
        try {
          payload = await res.json();
        } catch {
          throwIfAbortedOrExpired(input);
          throw createTrustedAgentStepError("driver_failed", "API tool-loop received malformed JSON response.");
        }

        if (!isPlainObject(payload) || !Array.isArray(payload.choices) || payload.choices.length === 0) {
          throw createTrustedAgentStepError("driver_failed", "API tool-loop response missing choices.");
        }
        const firstChoice = payload.choices[0];
        if (!isPlainObject(firstChoice)) {
          throw createTrustedAgentStepError("driver_failed", "API tool-loop choice entry is invalid.");
        }
        const finishReason = firstChoice.finish_reason;
        if (finishReason !== undefined && finishReason !== null && finishReason !== "stop" && finishReason !== "tool_calls") {
          throw createTrustedAgentStepError("driver_failed", "API tool-loop terminated with incomplete finish_reason.");
        }

        const assistantMsg = firstChoice.message;
        if (!isPlainObject(assistantMsg) || assistantMsg.role !== "assistant") {
          throw createTrustedAgentStepError("driver_failed", "API tool-loop response missing valid assistant message.");
        }

        const rawCalls = assistantMsg.tool_calls;
        if (rawCalls !== undefined && !Array.isArray(rawCalls)) {
          throw createTrustedAgentStepError("driver_failed", "API tool-loop tool_calls must be an array.");
        }

        if (!rawCalls || rawCalls.length === 0) {
          const text = typeof assistantMsg.content === "string" ? assistantMsg.content : "";
          if (input.mode === "act-and-verify") {
            const parsedVerdict = parseStrictJsonObject(text, "API tool-loop verdict");
            const verdict = normalizeVerdict(parsedVerdict);
            return Object.freeze({
              stepsExecuted,
              toolCalls: Object.freeze(toolCalls),
              verdict,
            });
          }
          if (!text.trim() && toolCalls.length === 0) {
            throw createTrustedAgentStepError("driver_failed", "API tool-loop returned an empty assistant response.");
          }
          return Object.freeze({
            stepsExecuted,
            toolCalls: Object.freeze(toolCalls),
          });
        }

        if (toolCalls.length + rawCalls.length > input.maxToolCalls) {
          throw createTrustedAgentStepError(
            "max_tool_calls_exceeded",
            `API tool-loop batch would exceed maxToolCalls=${input.maxToolCalls}.`,
          );
        }

        // Validate the entire tool-call batch before executing any tool.
        const validatedBatch: ValidatedToolCall[] = [];
        const batchIds = new Set<string>();
        for (const item of rawCalls) {
          if (!isPlainObject(item)) {
            throw createTrustedAgentStepError("driver_failed", "Malformed tool_call entry in assistant response.");
          }
          if (item.type !== undefined && item.type !== "function") {
            throw createTrustedAgentStepError("driver_failed", "Unsupported tool_call type in assistant response.");
          }
          const callId = typeof item.id === "string" ? item.id.trim() : "";
          if (!callId || batchIds.has(callId)) {
            throw createTrustedAgentStepError("driver_failed", "Tool call missing unique non-empty id.");
          }
          batchIds.add(callId);

          const fn = item.function;
          if (!isPlainObject(fn) || typeof fn.name !== "string") {
            throw createTrustedAgentStepError("driver_failed", "Tool call missing function descriptor.");
          }
          if (!allowedSet.has(fn.name) || !toolRegistry.has(fn.name)) {
            throw createTrustedAgentStepError("disallowed_tool", `Agent requested disallowed tool on step ${stepsExecuted}.`);
          }
          if (typeof fn.arguments !== "string" || !fn.arguments.trim()) {
            throw createTrustedAgentStepError("driver_failed", `Tool arguments on step ${stepsExecuted} must be a JSON object string.`);
          }
          let parsedArgs: unknown;
          try {
            parsedArgs = JSON.parse(fn.arguments);
          } catch {
            throw createTrustedAgentStepError("driver_failed", `Invalid JSON tool arguments on step ${stepsExecuted}.`);
          }
          if (!isPlainObject(parsedArgs)) {
            throw createTrustedAgentStepError("driver_failed", `Tool arguments on step ${stepsExecuted} must be a JSON object.`);
          }
          validatedBatch.push({ id: callId, toolName: fn.name, rawArguments: fn.arguments, parsedArgs });
        }

        messages.push({
          role: "assistant",
          content: typeof assistantMsg.content === "string" ? assistantMsg.content : null,
          tool_calls: validatedBatch.map((tc) => ({
            id: tc.id,
            type: "function",
            function: { name: tc.toolName, arguments: tc.rawArguments },
          })),
        });

        for (const tc of validatedBatch) {
          throwIfAbortedOrExpired(input);
          const def = toolRegistry.get(tc.toolName)!;
          const started = performance.now();
          let ok = true;
          let payloadForLlm: unknown;

          try {
            const rawResult = await def.execute(tc.parsedArgs, { signal: input.signal, step: stepsExecuted });
            throwIfAbortedOrExpired(input);
            if (def.isMcp && isPlainObject(rawResult)) {
              const mcpRes = rawResult as unknown as McpToolCallResult;
              if (mcpRes.isError === true) {
                ok = false;
                payloadForLlm = { error: "tool_execution_failed" };
              } else {
                payloadForLlm = sanitizeMcpResultForLlm(mcpRes);
              }
            } else {
              payloadForLlm = rawResult;
            }
          } catch (err) {
            if (err instanceof AgentStepExecutionError) throw err;
            throwIfAbortedOrExpired(input);
            ok = false;
            payloadForLlm = { error: "tool_execution_failed" };
          }

          toolCalls.push(Object.freeze({
            step: stepsExecuted,
            toolName: tc.toolName,
            ok,
            durationMs: Math.max(0, Math.round(performance.now() - started)),
          }));

          if (!ok && input.onToolFailure === "fail") {
            throw createTrustedAgentStepError(
              "tool_failed",
              `Tool execution failed on step ${stepsExecuted} under fail-closed policy.`,
            );
          }

          const content = typeof payloadForLlm === "string"
            ? payloadForLlm
            : safeSerializeJson(payloadForLlm, "Tool execution result");
          messages.push({
            role: "tool",
            tool_call_id: tc.id,
            name: tc.toolName,
            content,
          });
        }
      }

      throwIfAbortedOrExpired(input);
      throw createTrustedAgentStepError(
        "max_steps_exceeded",
        `API tool-loop driver exceeded maxSteps=${input.maxSteps} without completing.`,
      );
    },
  });
}
