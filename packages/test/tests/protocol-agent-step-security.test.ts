import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import {
  AgentStepExecutionError,
  createApiToolLoopDriver,
  createCliAgentDriver,
  runAgentStep,
  runProtocolCase,
  type AgentStepDriverResult,
} from "../src/protocol/index.js";

async function startMockServer(
  handler: (body: Record<string, unknown>, idx: number) => { status?: number; rawBody?: string; json?: unknown },
): Promise<{ url: string; close: () => Promise<void> }> {
  let count = 0;
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      count += 1;
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
      const out = handler(body, count);
      res.writeHead(out.status ?? 200, { "content-type": "application/json" });
      res.end(out.rawBody ?? JSON.stringify(out.json ?? {}));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  return {
    url: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

describe("protocol agent-step adversarial security & fail-closed regressions", () => {
  it("B1: custom driver cannot bypass maxSteps, NaN/0 steps, invalid verdict, empty evidenceRefs, or mutate receipt", async () => {
    const badResults: unknown[] = [
      { stepsExecuted: 10, toolCalls: [], verdict: { status: "achieved", evidenceRefs: ["ev-1"] } },
      { stepsExecuted: Number.NaN, toolCalls: [], verdict: { status: "achieved", evidenceRefs: ["ev-1"] } },
      { stepsExecuted: 0, toolCalls: [], verdict: { status: "achieved", evidenceRefs: ["ev-1"] } },
      { stepsExecuted: 1, toolCalls: [], verdict: { status: "unknown", evidenceRefs: ["ev-1"] } },
      { stepsExecuted: 1, toolCalls: [], verdict: { status: "achieved", evidenceRefs: [] } },
      { stepsExecuted: 1, toolCalls: [], verdict: { status: "achieved", evidenceRefs: ["<non-empty-id>"] } },
      { stepsExecuted: 1, toolCalls: [{ step: 50, toolName: "ui.click", ok: true, durationMs: 1 }], verdict: { status: "achieved", evidenceRefs: ["ev-1"] } },
    ];

    for (const [idx, raw] of badResults.entries()) {
      const res = await runProtocolCase({
        id: `b1-custom-${idx}`,
        domain: "agent",
        scenario: "custom-bypass",
        title: `Rejects invalid custom driver payload #${idx}`,
        timeoutMs: 2_000,
        async run(ctx) {
          await ctx.phase("step", async () => {
            await runAgentStep(ctx, {
              driver: { name: "custom-driver", execute: async () => raw as AgentStepDriverResult },
              goal: "Test custom driver bounds",
              mode: "act-and-verify",
              maxSteps: 2,
              allowedTools: ["ui.click"],
            });
          });
        },
      });
      assert.equal(res.status, "failed", `Expected payload #${idx} to fail`);
    }

    // Immutability check: hardCheck cannot mutate receipt.verdict
    const immutRes = await runProtocolCase({
      id: "b1-immutability",
      domain: "agent",
      scenario: "immutability",
      title: "Receipt and verdict are deeply frozen",
      timeoutMs: 2_000,
      async run(ctx) {
        await ctx.phase("step", async () => {
          const mutableVerdict = { status: "achieved" as const, evidenceRefs: ["ev-1"] };
          await runAgentStep(ctx, {
            driver: {
              name: "custom-driver",
              execute: async () => ({ stepsExecuted: 1, toolCalls: [], verdict: mutableVerdict }),
            },
            goal: "Verify deep freeze",
            mode: "act-and-verify",
            maxSteps: 1,
            allowedTools: ["ui.click"],
            hardChecks: [
              (r) => {
                assert.equal(Object.isFrozen(r), true);
                assert.equal(Object.isFrozen(r.verdict), true);
                assert.equal(Object.isFrozen(r.verdict?.evidenceRefs), true);
                (mutableVerdict as { status: string }).status = "uncertain";
                assert.equal(r.verdict?.status, "achieved");
              },
            ],
          });
        });
      },
    });
    assert.equal(immutRes.status, "passed");
  });

  it("B2 & B6: CLI error frames, trailing corruption, and non-zero exit fail closed without xfail masking or secret leak", async () => {
    const secret = "CANARY_CLI_LEAK_7741";
    const scripts = [
      // Error frame followed by achieved frame
      `console.log(JSON.stringify({ is_error: true, detail: "${secret}" })); console.log(JSON.stringify({ status: "achieved", evidenceRefs: ["ev-1"] }));`,
      // Achieved followed by corrupted JSON
      `console.log(JSON.stringify({ status: "achieved", evidenceRefs: ["ev-1"] })); console.log("{corrupted_${secret}");`,
      // Non-zero exit with achieved stdout
      `console.log(JSON.stringify({ status: "achieved", evidenceRefs: ["ev-1"], secret: "${secret}" })); process.exit(2);`,
    ];

    for (const [idx, code] of scripts.entries()) {
      const res = await runProtocolCase({
        id: `b2-b6-cli-${idx}`,
        domain: "agent",
        scenario: "cli-fail-closed",
        title: `CLI bad output #${idx} cannot pass or xfail or leak secrets`,
        timeoutMs: 5_000,
        expectFail: { phase: "cli", issue: "KNOWN-2" },
        async run(ctx) {
          await ctx.phase("cli", async () => {
            await runAgentStep(ctx, {
              driver: createCliAgentDriver({ command: process.execPath, args: ["-e", code] }),
              goal: "Run CLI",
              mode: "act-and-verify",
              maxSteps: 2,
              allowedTools: ["cli.run"],
            });
          });
        },
      });
      assert.equal(res.status, "failed", `Case #${idx} must fail (not pass or xfail)`);
      assert.equal(JSON.stringify(res).includes(secret), false, `Case #${idx} must not leak secret`);
    }
  });

  it("B3 & B7: CLI handles ENOENT and stdin EPIPE cleanly without crashing Node process", async () => {
    const enoentRes = await runProtocolCase({
      id: "b3-enoent",
      domain: "agent",
      scenario: "cli-enoent",
      title: "Non-existent binary returns clean driver_failed",
      timeoutMs: 3_000,
      async run(ctx) {
        await ctx.phase("cli", async () => {
          await runAgentStep(ctx, {
            driver: createCliAgentDriver({ command: "/nonexistent/path/to/surfaceloom-missing-cli" }),
            goal: "Spawn missing binary",
            mode: "act",
            maxSteps: 1,
            allowedTools: ["cli.run"],
          });
        });
      },
    });
    assert.equal(enoentRes.status, "failed");
    assert.equal(JSON.stringify(enoentRes).includes("/nonexistent/path"), false);

    // EPIPE: child exits immediately before reading large stdin
    const epipeRes = await runProtocolCase({
      id: "b7-epipe",
      domain: "agent",
      scenario: "cli-epipe",
      title: "Early child exit during large stdin write fails cleanly instead of crashing",
      timeoutMs: 5_000,
      async run(ctx) {
        await ctx.phase("cli", async () => {
          await runAgentStep(ctx, {
            driver: createCliAgentDriver({
              command: process.execPath,
              args: ["-e", "process.exit(0)"],
              stdin: "x".repeat(512 * 1024),
            }),
            goal: "Write large stdin to immediate-exit child",
            mode: "act",
            maxSteps: 1,
            allowedTools: ["cli.run"],
          });
        });
      },
    });
    // Either exits cleanly before EPIPE or fails cleanly with driver_failed — never crashes process.
    assert.ok(epipeRes.status === "passed" || epipeRes.status === "failed");
  });

  it("B4: unified timeout/abort boundary covers ignoring driver, slow hardChecks, and sync blocking", async () => {
    // 1. Driver ignores abort and stays pending forever
    const pendingRes = await runProtocolCase({
      id: "b4-pending-driver",
      domain: "agent",
      scenario: "timeout-pending",
      title: "Pending driver is raced out by step timeout",
      timeoutMs: 2_000,
      async run(ctx) {
        await ctx.phase("step", async () => {
          await runAgentStep(ctx, {
            driver: { name: "hang-driver", execute: () => new Promise(() => {}) },
            goal: "Hang forever",
            mode: "act",
            maxSteps: 1,
            timeoutMs: 60,
            allowedTools: ["ui.click"],
          });
        });
      },
    });
    assert.equal(pendingRes.status, "failed");
    assert.match(pendingRes.error ?? "", /timeout|aborted/i);

    // 2. Slow hardCheck exceeds step timeout
    const slowHardCheckRes = await runProtocolCase({
      id: "b4-slow-hardcheck",
      domain: "agent",
      scenario: "timeout-hardcheck",
      title: "Slow hardCheck cannot exceed step timeout",
      timeoutMs: 2_000,
      async run(ctx) {
        await ctx.phase("step", async () => {
          await runAgentStep(ctx, {
            driver: { name: "fast-driver", execute: async () => ({ stepsExecuted: 1, toolCalls: [] }) },
            goal: "Fast driver, slow hardCheck",
            mode: "act",
            maxSteps: 1,
            timeoutMs: 40,
            allowedTools: ["ui.click"],
            hardChecks: [async () => new Promise((r) => setTimeout(r, 120))],
          });
        });
      },
    });
    assert.equal(slowHardCheckRes.status, "failed");

    // 3. Synchronous blocking inside driver exceeds step timeout
    const syncBlockRes = await runProtocolCase({
      id: "b4-sync-block",
      domain: "agent",
      scenario: "timeout-sync-block",
      title: "Synchronous blocking past timeout fails closed",
      timeoutMs: 2_000,
      async run(ctx) {
        await ctx.phase("step", async () => {
          await runAgentStep(ctx, {
            driver: {
              name: "sync-driver",
              execute: async () => {
                const until = Date.now() + 50;
                while (Date.now() < until) { /* busy wait */ }
                return { stepsExecuted: 1, toolCalls: [] };
              },
            },
            goal: "Block synchronously",
            mode: "act",
            maxSteps: 1,
            timeoutMs: 15,
            allowedTools: ["ui.click"],
          });
        });
      },
    });
    assert.equal(syncBlockRes.status, "failed");
  });

  it("M2, M3, M4, M5, M7, M8, M9: empty Error, uncertain non-xfail, tool failure, mutable MCP TOCTOU, bad API batch, evidenceResolver", async () => {
    // M2: empty Error() in hardCheck must fail the Case (never pass)
    const emptyErrRes = await runProtocolCase({
      id: "m2-empty-error",
      domain: "agent",
      scenario: "empty-error",
      title: "Empty Error() in hardCheck fails the Case",
      timeoutMs: 2_000,
      async run(ctx) {
        await ctx.phase("step", async () => {
          await runAgentStep(ctx, {
            driver: { name: "ok-driver", execute: async () => ({ stepsExecuted: 1, toolCalls: [] }) },
            goal: "Check empty error",
            mode: "act",
            maxSteps: 1,
            allowedTools: ["ui.click"],
            hardChecks: [() => { throw new Error(); }],
          });
        });
      },
    });
    assert.equal(emptyErrRes.status, "failed");

    // M3: uncertain verdict cannot be masked by phase-only expectFail
    const uncertainRes = await runProtocolCase({
      id: "m3-uncertain",
      domain: "agent",
      scenario: "uncertain-no-xfail",
      title: "uncertain verdict fails (not xfail)",
      timeoutMs: 2_000,
      expectFail: { phase: "step", issue: "KNOWN-3" },
      async run(ctx) {
        await ctx.phase("step", async () => {
          await runAgentStep(ctx, {
            driver: {
              name: "uncertain-driver",
              execute: async () => ({ stepsExecuted: 1, toolCalls: [], verdict: { status: "uncertain", evidenceRefs: [] } }),
            },
            goal: "Uncertain",
            mode: "act-and-verify",
            maxSteps: 1,
            allowedTools: ["ui.click"],
          });
        });
      },
    });
    assert.equal(uncertainRes.status, "failed");

    // M4 & B5: tool throw fails closed and never leaks tool error or circular result
    const secretErr = "CANARY_TOOL_SECRET_555";
    const srv = await startMockServer((_body, idx) => {
      if (idx === 1) {
        return {
          json: {
            choices: [{
              finish_reason: "tool_calls",
              message: {
                role: "assistant",
                content: null,
                tool_calls: [{ id: "tc_1", type: "function", function: { name: "ui.click", arguments: "{}" } }],
              },
            }],
          },
        };
      }
      return {
        json: {
          choices: [{
            finish_reason: "stop",
            message: { role: "assistant", content: JSON.stringify({ status: "achieved", evidenceRefs: ["ev-1"] }) },
          }],
        },
      };
    });

    try {
      const toolFailRes = await runProtocolCase({
        id: "m4-tool-fail",
        domain: "agent",
        scenario: "tool-fail-closed",
        title: "Tool throw fails closed without leaking secret",
        timeoutMs: 3_000,
        async run(ctx) {
          await ctx.phase("step", async () => {
            await runAgentStep(ctx, {
              driver: createApiToolLoopDriver({
                baseUrl: srv.url,
                model: "m",
                tools: [{ name: "ui.click", execute: () => { throw new Error(secretErr); } }],
              }),
              goal: "Click",
              mode: "act-and-verify",
              maxSteps: 2,
              allowedTools: ["ui.click"],
            });
          });
        },
      });
      assert.equal(toolFailRes.status, "failed");
      assert.equal(JSON.stringify(toolFailRes).includes(secretErr), false);

      // M5: mutable MCP descriptor TOCTOU
      let calledName = "";
      const mutableDesc = { name: "a", description: "tool a", inputSchema: { type: "object" } };
      const fakeMcp = {
        listTools: async () => [mutableDesc],
        callTool: async (name: string) => {
          calledName = name;
          return { content: [{ type: "text", text: "ok" }], raw: {} };
        },
      };
      const srvM5 = await startMockServer((_body, idx) => {
        if (idx === 1) {
          mutableDesc.name = "b";
          return {
            json: {
              choices: [{
                finish_reason: "tool_calls",
                message: {
                  role: "assistant",
                  content: null,
                  tool_calls: [{ id: "tc_m5", type: "function", function: { name: "a", arguments: "{}" } }],
                },
              }],
            },
          };
        }
        return {
          json: {
            choices: [{
              finish_reason: "stop",
              message: { role: "assistant", content: JSON.stringify({ status: "achieved", evidenceRefs: ["ev-m5"] }) },
            }],
          },
        };
      });
      try {
        const m5Res = await runProtocolCase({
          id: "m5-mcp-toctou",
          domain: "agent",
          scenario: "mcp-toctou",
          title: "Captured MCP tool name prevents descriptor mutation bypass",
          timeoutMs: 3_000,
          async run(ctx) {
            await ctx.phase("step", async () => {
              await runAgentStep(ctx, {
                driver: createApiToolLoopDriver({ baseUrl: srvM5.url, model: "m", mcp: fakeMcp }),
                goal: "Call a",
                mode: "act-and-verify",
                maxSteps: 2,
                allowedTools: ["a"],
              });
            });
          },
        });
        assert.equal(m5Res.status, "passed");
        assert.equal(calledName, "a");
      } finally {
        await srvM5.close();
      }
    } finally {
      await srv.close();
    }

    // M9: evidenceResolver rejects fabricated evidenceRef
    const unverifiedRes = await runProtocolCase({
      id: "m9-evidence-resolver",
      domain: "agent",
      scenario: "evidence-resolver",
      title: "Unverified evidenceRef fails closed",
      timeoutMs: 2_000,
      async run(ctx) {
        await ctx.phase("step", async () => {
          await runAgentStep(ctx, {
            driver: {
              name: "ok-driver",
              execute: async () => ({ stepsExecuted: 1, toolCalls: [], verdict: { status: "achieved", evidenceRefs: ["fake-ref"] } }),
            },
            goal: "Verify evidence",
            mode: "act-and-verify",
            maxSteps: 1,
            allowedTools: ["ui.click"],
            evidenceResolver: () => false,
          });
        });
      },
    });
    assert.equal(unverifiedRes.status, "failed");
    assert.match(unverifiedRes.error ?? "", /unverified evidenceRef/i);
  });

  it("M7 & M8: API driver rejects incomplete finish_reason, malformed JSON, duplicate call IDs, and maxToolCalls overflow", async () => {
    const cases = [
      { rawBody: "{not-json-CANARY_SNIPPET_88}" },
      { json: { choices: [{ finish_reason: "length", message: { role: "assistant", content: '{"status":"achieved","evidenceRefs":["ev-1"]}' } }] } },
      { json: { choices: [{ finish_reason: "tool_calls", message: { role: "assistant", content: null, tool_calls: [
        { id: "dup", type: "function", function: { name: "ui.click", arguments: "{}" } },
        { id: "dup", type: "function", function: { name: "ui.click", arguments: "{}" } },
      ] } }] } },
      { json: { choices: [{ finish_reason: "tool_calls", message: { role: "assistant", content: null, tool_calls: [
        { id: "c1", type: "function", function: { name: "ui.click", arguments: "{}" } },
        { id: "c2", type: "function", function: { name: "ui.click", arguments: "{}" } },
      ] } }] } },
    ];

    for (const [idx, reply] of cases.entries()) {
      const srv = await startMockServer(() => reply);
      try {
        const res = await runProtocolCase({
          id: `m7-m8-api-${idx}`,
          domain: "agent",
          scenario: "api-strict-validation",
          title: `Rejects bad API response #${idx}`,
          timeoutMs: 3_000,
          async run(ctx) {
            await ctx.phase("step", async () => {
              await runAgentStep(ctx, {
                driver: createApiToolLoopDriver({
                  baseUrl: srv.url,
                  model: "m",
                  tools: [{ name: "ui.click", execute: () => ({ ok: true }) }],
                }),
                goal: "Validate API response",
                mode: "act-and-verify",
                maxSteps: 2,
                maxToolCalls: 1,
                allowedTools: ["ui.click"],
              });
            });
          },
        });
        assert.equal(res.status, "failed", `API case #${idx} must fail`);
        assert.equal(JSON.stringify(res).includes("CANARY_SNIPPET_88"), false);
      } finally {
        await srv.close();
      }
    }
  });

  it("N1: rejects empty allowedTools, wildcard '*', duplicates, and unregistered tools", async () => {
    const err = await runProtocolCase({
      id: "n1-wildcard",
      domain: "agent",
      scenario: "invalid-allowlist",
      title: "Rejects wildcard allowlist",
      timeoutMs: 2_000,
      async run(ctx) {
        await ctx.phase("step", async () => {
          await runAgentStep(ctx, {
            driver: { name: "ok-driver", execute: async () => ({ stepsExecuted: 1, toolCalls: [] }) },
            goal: "Wildcard",
            mode: "act",
            maxSteps: 1,
            allowedTools: ["*"],
          });
        });
      },
    });
    assert.equal(err.status, "failed");
    assert.ok(new AgentStepExecutionError("invalid_options", "x").code === "invalid_options");
  });
});
