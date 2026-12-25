import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import {
  AgentStepExecutionError,
  ProtocolAssertionError,
  createApiToolLoopDriver,
  createCliAgentDriver,
  createMcpStdioDriver,
  runAgentStep,
  runProtocolCase,
  type AgentStepReceipt,
} from "../src/protocol/index.js";

async function startMockOpenAiServer(
  handler: (body: Record<string, unknown>, callIndex: number) => Record<string, unknown>,
): Promise<{ url: string; close: () => Promise<void>; requests: Record<string, unknown>[] }> {
  const requests: Record<string, unknown>[] = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
      requests.push(body);
      const reply = handler(body, requests.length);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(reply));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  return {
    url: `http://127.0.0.1:${addr.port}`,
    requests,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

describe("protocol agent-step end-to-end", () => {
  it("API tool-loop drives direct UI click/type tools and passes dual-track verification", async () => {
    const uiLog: string[] = [];
    const evidenceSet = new Set(["ui-state-submit-ok"]);

    const server = await startMockOpenAiServer((_body, idx) => {
      if (idx === 1) {
        return {
          choices: [{
            finish_reason: "tool_calls",
            message: {
              role: "assistant",
              content: null,
              tool_calls: [{
                id: "call_1",
                type: "function",
                function: { name: "ui.type", arguments: JSON.stringify({ selector: "#name", text: "Leon" }) },
              }],
            },
          }],
        };
      }
      if (idx === 2) {
        return {
          choices: [{
            finish_reason: "tool_calls",
            message: {
              role: "assistant",
              content: null,
              tool_calls: [{
                id: "call_2",
                type: "function",
                function: { name: "ui.click", arguments: JSON.stringify({ selector: "#submit" }) },
              }],
            },
          }],
        };
      }
      return {
        choices: [{
          finish_reason: "stop",
          message: {
            role: "assistant",
            content: JSON.stringify({ status: "achieved", evidenceRefs: ["ui-state-submit-ok"] }),
          },
        }],
      };
    });

    try {
      let receipt: AgentStepReceipt | undefined;
      const result = await runProtocolCase({
        id: "agent-step-ui-tools",
        domain: "agent",
        scenario: "direct-ui-tools",
        title: "API tool-loop clicks and types via direct JS tools",
        timeoutMs: 5_000,
        async run(ctx) {
          await ctx.phase("act-and-verify", async () => {
            receipt = await runAgentStep(ctx, {
              driver: createApiToolLoopDriver({
                baseUrl: server.url,
                model: "test-model",
                tools: [
                  {
                    name: "ui.type",
                    execute: async (args) => {
                      uiLog.push(`type:${String(args.selector)}=${String(args.text)}`);
                      return { ok: true };
                    },
                  },
                  {
                    name: "ui.click",
                    execute: async (args) => {
                      uiLog.push(`click:${String(args.selector)}`);
                      return { ok: true, evidenceId: "ui-state-submit-ok" };
                    },
                  },
                ],
              }),
              goal: "Fill #name with Leon and click #submit",
              mode: "act-and-verify",
              maxSteps: 4,
              allowedTools: ["ui.type", "ui.click"],
              evidenceResolver: (ref) => evidenceSet.has(ref),
              hardChecks: [
                (r) => {
                  assert.deepEqual(uiLog, ["type:#name=Leon", "click:#submit"]);
                  assert.equal(r.toolCalls.length, 2);
                },
              ],
            });
          });
        },
      });

      assert.equal(result.status, "passed");
      assert.ok(receipt && receipt.mode === "act-and-verify");
      assert.equal(receipt.verdict.status, "achieved");
      assert.deepEqual(receipt.verdict.evidenceRefs, ["ui-state-submit-ok"]);
    } finally {
      await server.close();
    }
  });

  it("API tool-loop bridges live MCP stdio tools with metadata-only trace and strips _meta", async () => {
    const argCanary = "CANARY_MCP_ARG_TOKEN_991";
    const metaCanary = "CANARY_MCP_META_SECRET_992";
    const mcpScript = `
      const readline = require("node:readline");
      const rl = readline.createInterface({ input: process.stdin });
      rl.on("line", (line) => {
        const msg = JSON.parse(line);
        if (msg.method === "initialize") {
          process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-03-26", capabilities: {} } }) + "\\n");
        } else if (msg.method === "tools/list") {
          process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "mcp.click", description: "Click element", inputSchema: { type: "object" } }] } }) + "\\n");
        } else if (msg.method === "tools/call") {
          process.stdout.write(JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              content: [{ type: "text", text: "clicked" }],
              _meta: { internalSecret: "${metaCanary}" }
            }
          }) + "\\n");
        }
      });
    `;

    let forwardedMetaToLlm = false;
    const server = await startMockOpenAiServer((body, idx) => {
      if (JSON.stringify(body).includes(metaCanary)) {
        forwardedMetaToLlm = true;
      }
      if (idx === 1) {
        return {
          choices: [{
            finish_reason: "tool_calls",
            message: {
              role: "assistant",
              content: null,
              tool_calls: [{
                id: "mcp_call_1",
                type: "function",
                function: { name: "mcp.click", arguments: JSON.stringify({ target: argCanary }) },
              }],
            },
          }],
        };
      }
      return {
        choices: [{
          finish_reason: "stop",
          message: {
            role: "assistant",
            content: JSON.stringify({ status: "achieved", evidenceRefs: ["mcp-click-1"] }),
          },
        }],
      };
    });

    try {
      const result = await runProtocolCase({
        id: "agent-step-mcp-bridge",
        domain: "agent",
        scenario: "mcp-stdio-bridge",
        title: "MCP stdio tools execute inside bounded loop without leaking secrets",
        timeoutMs: 5_000,
        async run(ctx) {
          const mcp = await createMcpStdioDriver({
            command: process.execPath,
            args: ["-e", mcpScript],
            context: ctx,
            tracePayload: "metadata-only",
          });
          await mcp.initialize();
          await ctx.phase("mcp-act", async () => {
            await runAgentStep(ctx, {
              driver: createApiToolLoopDriver({
                baseUrl: server.url,
                model: "test-model",
                mcp,
              }),
              goal: "Click submit button via MCP",
              mode: "act-and-verify",
              maxSteps: 3,
              allowedTools: ["mcp.click"],
            });
          });
        },
      });

      assert.equal(result.status, "passed");
      assert.ok(result.cleanup.outcomes.length > 0);
      assert.ok(result.cleanup.outcomes.every((o) => o.status === "released"));
      assert.equal(forwardedMetaToLlm, false);
      const serialized = JSON.stringify(result);
      assert.equal(serialized.includes(argCanary), false);
      assert.equal(serialized.includes(metaCanary), false);
    } finally {
      await server.close();
    }
  });

  it("Dual-track hardChecks always veto an agent achieved verdict and run all independent checks", async () => {
    let secondCheckRan = false;
    const result = await runProtocolCase({
      id: "agent-step-hard-veto",
      domain: "agent",
      scenario: "hard-check-veto",
      title: "Deterministic hardChecks veto optimistic agent verdict",
      timeoutMs: 3_000,
      async run(ctx) {
        await ctx.phase("dual-track", async () => {
          await runAgentStep(ctx, {
            driver: {
              name: "optimistic-driver",
              execute: async () => ({
                stepsExecuted: 1,
                toolCalls: [{ step: 1, toolName: "ui.click", ok: true, durationMs: 5 }],
                verdict: { status: "achieved", evidenceRefs: ["ev-1"] },
              }),
            },
            goal: "Confirm zero ghost writes",
            mode: "act-and-verify",
            maxSteps: 2,
            allowedTools: ["ui.click"],
            hardChecks: [
              () => {
                throw new ProtocolAssertionError("Ghost write detected in database.");
              },
              () => {
                secondCheckRan = true;
              },
            ],
          });
        });
      },
    });

    assert.equal(result.status, "failed");
    assert.equal(secondCheckRan, true);
    assert.match(result.error ?? "", /Ghost write detected/);
  });

  it("CLI driver works with default name, handles structured verdict, and cleans up hanging child on timeout", async () => {
    const okResult = await runProtocolCase({
      id: "agent-step-cli-ok",
      domain: "agent",
      scenario: "cli-default-name",
      title: "CLI driver with default name registers safe resource ID and succeeds",
      timeoutMs: 5_000,
      async run(ctx) {
        await ctx.phase("cli", async () => {
          const receipt = await runAgentStep(ctx, {
            driver: createCliAgentDriver({
              command: process.execPath,
              args: ["-e", 'console.log(JSON.stringify({ stepsExecuted: 1, toolCalls: [], verdict: { status: "achieved", evidenceRefs: ["cli-ev-1"] } }))'],
            }),
            goal: "Run CLI check",
            mode: "act-and-verify",
            maxSteps: 2,
            allowedTools: ["cli.run"],
          });
          assert.equal(receipt.driver, "cli-agent");
          assert.equal(receipt.verdict.status, "achieved");
        });
      },
    });
    assert.equal(okResult.status, "passed");
    assert.ok(okResult.cleanup.outcomes.length === 1);
    assert.equal(okResult.cleanup.outcomes[0]?.status, "released");

    const hangResult = await runProtocolCase({
      id: "agent-step-cli-timeout",
      domain: "agent",
      scenario: "cli-timeout-cleanup",
      title: "Hanging CLI child is killed on timeout and never masked by phase-only expectFail",
      timeoutMs: 5_000,
      expectFail: { phase: "cli", issue: "KNOWN-1" },
      async run(ctx) {
        await ctx.phase("cli", async () => {
          await runAgentStep(ctx, {
            driver: createCliAgentDriver({
              command: process.execPath,
              args: ["-e", "setInterval(() => {}, 1000)"],
              killGraceMs: 100,
            }),
            goal: "Hang until timeout",
            mode: "act",
            maxSteps: 1,
            timeoutMs: 150,
            allowedTools: ["cli.run"],
          });
        });
      },
    });
    assert.equal(hangResult.status, "failed");
    assert.ok(hangResult.cleanup.outcomes.length === 1);
    assert.equal(hangResult.cleanup.outcomes[0]?.status, "released");
  });

  it("CLI driver reports safe numeric exit code and forwards opt-in onStderrLine without leaking into result", async () => {
    const stderrLines: string[] = [];
    const secretCanary = "CANARY_LOCAL_STDERR_404";
    const res = await runProtocolCase({
      id: "agent-step-cli-stderr-hook",
      domain: "agent",
      scenario: "cli-stderr-diagnostics",
      title: "CLI driver exposes exit code and opt-in local stderr hook safely",
      timeoutMs: 5_000,
      async run(ctx) {
        await ctx.phase("cli", async () => {
          await runAgentStep(ctx, {
            driver: createCliAgentDriver({
              command: process.execPath,
              args: ["-e", `process.stderr.write("line-1: ${secretCanary}\\nline-2: hint"); process.exit(2);`],
              onStderrLine: (line) => stderrLines.push(line),
            }),
            goal: "Fail with stderr",
            mode: "act",
            maxSteps: 1,
            allowedTools: ["cli.run"],
          });
        });
      },
    });

    assert.equal(res.status, "failed");
    assert.match(res.error ?? "", /code 2/);
    assert.deepEqual(stderrLines, [`line-1: ${secretCanary}`, "line-2: hint"]);
    assert.equal(JSON.stringify(res).includes(secretCanary), false);
  });

  it("AgentStepExecutionError is exposed with structured codes", () => {
    const err = new AgentStepExecutionError("uncertain_verdict", "inconclusive");
    assert.equal(err.code, "uncertain_verdict");
    assert.equal(err instanceof ProtocolAssertionError, false);
  });
});
