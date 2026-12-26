import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import {
  AgentStepExecutionError,
  ProtocolAssertionError,
  createCliAgentDriver,
  createMcpHttpDriver,
  createMcpStdioDriver,
  runAgentStep,
  runProtocolCase,
} from "../src/protocol/index.js";

describe("PR A protocol execution hardening regressions", () => {
  it("hardChecks returning false (sync or async) fails closed while true/void passes", async () => {
    const syncFalse = await runProtocolCase({
      id: "hardcheck-sync-false",
      domain: "agent",
      scenario: "hardcheck-boolean",
      title: "Sync false hardCheck fails closed",
      timeoutMs: 2_000,
      async run(ctx) {
        await ctx.phase("step", async () => {
          await runAgentStep(ctx, {
            driver: { name: "ok-driver", execute: async () => ({ stepsExecuted: 1, toolCalls: [] }) },
            goal: "Check sync false",
            mode: "act",
            maxSteps: 1,
            allowedTools: ["ui.click"],
            hardChecks: [() => false],
          });
        });
      },
    });
    assert.equal(syncFalse.status, "failed");

    const asyncFalse = await runProtocolCase({
      id: "hardcheck-async-false",
      domain: "agent",
      scenario: "hardcheck-boolean",
      title: "Async false hardCheck fails closed",
      timeoutMs: 2_000,
      async run(ctx) {
        await ctx.phase("step", async () => {
          await runAgentStep(ctx, {
            driver: { name: "ok-driver", execute: async () => ({ stepsExecuted: 1, toolCalls: [] }) },
            goal: "Check async false",
            mode: "act",
            maxSteps: 1,
            allowedTools: ["ui.click"],
            hardChecks: [async () => false],
          });
        });
      },
    });
    assert.equal(asyncFalse.status, "failed");

    const boolTrue = await runProtocolCase({
      id: "hardcheck-true",
      domain: "agent",
      scenario: "hardcheck-boolean",
      title: "True and void hardChecks pass",
      timeoutMs: 2_000,
      async run(ctx) {
        await ctx.phase("step", async () => {
          await runAgentStep(ctx, {
            driver: { name: "ok-driver", execute: async () => ({ stepsExecuted: 1, toolCalls: [] }) },
            goal: "Check true + void",
            mode: "act",
            maxSteps: 1,
            allowedTools: ["ui.click"],
            hardChecks: [async () => true, () => {}],
          });
        });
      },
    });
    assert.equal(boolTrue.status, "passed");
  });

  it("CLI act mode rejects empty stdout, {}, progress-only frames, and JSON error frames even with parseOutput", async () => {
    const scripts = [
      "",
      'console.log("{}")',
      'console.log(JSON.stringify({ type: "progress", pct: 50 }))',
    ];
    for (const [idx, code] of scripts.entries()) {
      const res = await runProtocolCase({
        id: `cli-empty-act-${idx}`,
        domain: "agent",
        scenario: "cli-empty-act",
        title: `Rejects zero-signal CLI act output #${idx}`,
        timeoutMs: 4_000,
        async run(ctx) {
          await ctx.phase("cli", async () => {
            await runAgentStep(ctx, {
              driver: createCliAgentDriver({ command: process.execPath, args: ["-e", code] }),
              goal: "Run CLI act",
              mode: "act",
              maxSteps: 1,
              allowedTools: ["cli.run"],
            });
          });
        },
      });
      assert.equal(res.status, "failed", `CLI zero-signal case #${idx} must fail`);
    }

    // Custom parseOutput still rejects standard JSON error frame
    const customErrFrame = await runProtocolCase({
      id: "cli-custom-parser-err-frame",
      domain: "agent",
      scenario: "cli-custom-parser",
      title: "Custom parseOutput cannot bypass standard JSON error frames",
      timeoutMs: 4_000,
      async run(ctx) {
        await ctx.phase("cli", async () => {
          await runAgentStep(ctx, {
            driver: createCliAgentDriver({
              command: process.execPath,
              args: ["-e", 'console.log(JSON.stringify({ is_error: true, msg: "boom" }))'],
              parseOutput: () => ({ stepsExecuted: 1, toolCalls: [] }),
            }),
            goal: "Custom parser error frame",
            mode: "act",
            maxSteps: 1,
            allowedTools: ["cli.run"],
          });
        });
      },
    });
    assert.equal(customErrFrame.status, "failed");

    // Plain non-JSON text still works with custom parseOutput
    const plainTextOk = await runProtocolCase({
      id: "cli-custom-parser-plain",
      domain: "agent",
      scenario: "cli-custom-parser",
      title: "Custom parseOutput still parses plain non-JSON banners",
      timeoutMs: 4_000,
      async run(ctx) {
        await ctx.phase("cli", async () => {
          await runAgentStep(ctx, {
            driver: createCliAgentDriver({
              command: process.execPath,
              args: ["-e", 'console.log("evox v0.0.0-dev")'],
              parseOutput: (stdout) => {
                assert.ok(stdout.includes("evox v"));
                return { stepsExecuted: 1, toolCalls: [] };
              },
            }),
            goal: "Parse banner",
            mode: "act",
            maxSteps: 1,
            allowedTools: ["cli.run"],
          });
        });
      },
    });
    assert.equal(plainTextOk.status, "passed");
  });

  it("Custom driver AgentStepExecutionError message is sanitized to prevent secret leakage", async () => {
    const secret = "CANARY_CUSTOM_DRIVER_ERR_9182";
    const res = await runProtocolCase({
      id: "custom-driver-err-sanitize",
      domain: "agent",
      scenario: "error-sanitization",
      title: "Custom driver AgentStepExecutionError message is sanitized",
      timeoutMs: 2_000,
      async run(ctx) {
        await ctx.phase("step", async () => {
          await runAgentStep(ctx, {
            driver: {
              name: "custom-driver",
              execute: async () => {
                throw new AgentStepExecutionError("driver_failed", `leaked=${secret}`);
              },
            },
            goal: "Sanitize custom error",
            mode: "act",
            maxSteps: 1,
            allowedTools: ["ui.click"],
          });
        });
      },
    });
    assert.equal(res.status, "failed");
    assert.equal(JSON.stringify(res).includes(secret), false);
  });

  it("phase-runner rejects concurrent phases, missing await, and tainted cleanup while preserving normal xfail", async () => {
    // Concurrent phases
    const concurrent = await runProtocolCase({
      id: "phase-concurrent",
      domain: "protocol",
      scenario: "phase-guard",
      title: "Concurrent ctx.phase calls fail closed",
      timeoutMs: 2_000,
      async run(ctx) {
        await Promise.all([
          ctx.phase("one", async () => { await new Promise((r) => setTimeout(r, 30)); }),
          ctx.phase("two", async () => { await new Promise((r) => setTimeout(r, 30)); }),
        ]);
      },
    });
    assert.equal(concurrent.status, "failed");
    assert.match(concurrent.error ?? "", /Concurrent or nested phase/);

    // Concurrent phases swallowed by Promise.allSettled must STILL fail closed
    const swallowedConcurrent = await runProtocolCase({
      id: "phase-concurrent-settled",
      domain: "protocol",
      scenario: "phase-guard",
      title: "Promise.allSettled cannot swallow concurrent phase violation",
      timeoutMs: 2_000,
      async run(ctx) {
        await Promise.allSettled([
          ctx.phase("one", async () => { await new Promise((r) => setTimeout(r, 30)); }),
          ctx.phase("two", async () => { await new Promise((r) => setTimeout(r, 30)); }),
        ]);
      },
    });
    assert.equal(swallowedConcurrent.status, "failed");
    assert.match(swallowedConcurrent.error ?? "", /Concurrent or nested phase/);

    // Missing await (even without manual .catch() on caller side, runner prevents unhandled rejection)
    const unawaited = await runProtocolCase({
      id: "phase-missing-await",
      domain: "protocol",
      scenario: "phase-guard",
      title: "Unawaited ctx.phase fails closed without unhandled rejection",
      timeoutMs: 2_000,
      async run(ctx) {
        void ctx.phase("bg", async () => {
          await new Promise((r) => setTimeout(r, 80));
        });
      },
    });
    assert.equal(unawaited.status, "failed");
    assert.match(unawaited.error ?? "", /missing await/i);

    // Caught duplicate resource registration taints cleanup and fails the case
    const tainted = await runProtocolCase({
      id: "phase-tainted-cleanup",
      domain: "protocol",
      scenario: "cleanup-taint",
      title: "Tainted cleanup fails even when body catches duplicate registration",
      timeoutMs: 2_000,
      async run(ctx) {
        await ctx.phase("reg", () => {
          ctx.registerResource({ id: "dup.res", ownership: "owned", cleanup: () => ({ status: "released" }) });
          try {
            ctx.registerResource({ id: "dup.res", ownership: "owned", cleanup: () => ({ status: "released" }) });
          } catch {
            // Swallowed by user code
          }
        });
      },
    });
    assert.equal(tainted.status, "failed");
    assert.equal(tainted.cleanup.tainted, true);

    // Normal xfail without taint still passes as xfail
    const xfailOk = await runProtocolCase({
      id: "phase-normal-xfail",
      domain: "protocol",
      scenario: "xfail-intact",
      title: "Normal assertion failure remains xfail when cleanup is clean",
      timeoutMs: 2_000,
      expectFail: { phase: "check", issue: "KNOWN-XFAIL" },
      async run(ctx) {
        await ctx.phase("check", () => {
          throw new ProtocolAssertionError("expected business failure");
        });
      },
    });
    assert.equal(xfailOk.status, "xfail");
  });

  it("MCP HTTP enforces timeoutMs and redacts errors/transcript in metadata-only mode", async () => {
    const secret = "CANARY_MCP_HTTP_BODY_771";
    const srv = createServer((req: IncomingMessage, res: ServerResponse) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { method?: string; id?: number };
        if (body.method === "tools/list") {
          // Hang past timeoutMs
          setTimeout(() => {
            if (!res.writableEnded) {
              res.writeHead(200, { "content-type": "application/json" });
              res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { tools: [] } }));
            }
          }, 500);
          return;
        }
        res.writeHead(500, { "content-type": "text/plain" });
        res.end(`secret-backend-error: ${secret}`);
      });
    });
    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
    const addr = srv.address();
    assert.ok(addr && typeof addr === "object");

    try {
      const mcp = createMcpHttpDriver({
        url: `http://127.0.0.1:${addr.port}`,
        tracePayload: "metadata-only",
      });
      await assert.rejects(
        () => mcp.listTools({ timeoutMs: 40 }),
        /aborted|timed out/i,
      );
      let initErr = "";
      try {
        await mcp.initialize(undefined, { timeoutMs: 2_000 });
      } catch (err) {
        initErr = err instanceof Error ? err.message : String(err);
      }
      assert.match(initErr, /MCP HTTP 500/);
      assert.equal(initErr.includes(secret), false);
      assert.equal(JSON.stringify(mcp.transcript()).includes(secret), false);
    } finally {
      srv.closeAllConnections?.();
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });

  it("MCP stdio honors initialize abort without sending notifications/cancelled and enforces inheritEnv=false", async () => {
    // inheritEnv=false rejects relative command
    await assert.rejects(
      () => createMcpStdioDriver({ command: "node", inheritEnv: false }),
      /absolute command path/i,
    );

    // inheritEnv=false ACTUALLY isolates parent env var (verified by reading envPresent === false)
    process.env.SL_PARENT_SECRET_CHECK = "PARENT_LEAK_TOKEN";
    try {
      const envCheckScript = `
        const readline = require("node:readline");
        const rl = readline.createInterface({ input: process.stdin });
        rl.on("line", (line) => {
          const msg = JSON.parse(line);
          if (msg.method === "initialize") {
            process.stdout.write(JSON.stringify({
              jsonrpc: "2.0",
              id: msg.id,
              result: {
                envPresent: Boolean(process.env.SL_PARENT_SECRET_CHECK),
                safePresent: process.env.SAFE_ONLY === "1",
              }
            }) + "\\n");
          }
        });
      `;
      let observedInit: Record<string, unknown> = {};
      const envRes = await runProtocolCase({
        id: "mcp-stdio-env-isolation",
        domain: "protocol",
        scenario: "env-isolation",
        title: "MCP stdio inheritEnv=false isolates parent environment",
        timeoutMs: 5_000,
        async run(ctx) {
          const mcp = await createMcpStdioDriver({
            command: process.execPath,
            args: ["-e", envCheckScript],
            inheritEnv: false,
            env: { SAFE_ONLY: "1" },
            context: ctx,
            tracePayload: "metadata-only",
          });
          observedInit = await mcp.initialize(undefined, { timeoutMs: 2_000 });
        },
      });
      assert.equal(envRes.status, "passed");
      assert.equal(observedInit.envPresent, false);
      assert.equal(observedInit.safePresent, true);

      // Initialize abort does not send notifications/cancelled AND cancelRequest(1) refuses to cancel initialize
      const seenCancelledInit: string[] = [];
      const mcpScript = `
        const readline = require("node:readline");
        const rl = readline.createInterface({ input: process.stdin });
        rl.on("line", (line) => {
          const msg = JSON.parse(line);
          if (msg.method === "notifications/cancelled") {
            process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "debug/cancelled", params: msg.params }) + "\\n");
          } else if (msg.method === "initialize") {
            setTimeout(() => {
              process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: {} }) + "\\n");
            }, 300);
          }
        });
      `;
      const res = await runProtocolCase({
        id: "mcp-stdio-init-abort",
        domain: "protocol",
        scenario: "mcp-spec-cancel",
        title: "MCP stdio initialize abort does not send notifications/cancelled",
        timeoutMs: 5_000,
        async run(ctx) {
          const mcp = await createMcpStdioDriver({
            command: process.execPath,
            args: ["-e", mcpScript],
            inheritEnv: false,
            env: { SAFE_ONLY: "1" },
            context: ctx,
            tracePayload: "metadata-only",
          });
          const ac = new AbortController();
          const initPromise = mcp.initialize(undefined, { signal: ac.signal, timeoutMs: 2_000 });
          await assert.rejects(() => mcp.cancelRequest(1), /prohibits cancelling initialize/i);
          ac.abort();
          await assert.rejects(() => initPromise);
          for (const entry of mcp.transcript()) {
            if (JSON.stringify(entry.payload).includes("notifications/cancelled")) {
              seenCancelledInit.push("sent");
            }
          }
        },
      });
      assert.equal(res.status, "passed");
      assert.deepEqual(seenCancelledInit, []);
      assert.ok(res.cleanup.outcomes.every((o) => o.status === "released"));
    } finally {
      delete process.env.SL_PARENT_SECRET_CHECK;
    }
  });
});
