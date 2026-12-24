import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import {
  assertExactlyOnceEffect,
  assertOutcomeConsistency,
  assertZeroGhostEffects,
  createHttpSseDriver,
  createMcpHttpDriver,
  createMcpStdioDriver,
  createScriptedLlmProvider,
  createSseParser,
  defineDeclarativeProtocolCase,
  defineProtocolCase,
  ProtocolCatalog,
  runProtocolCase,
} from "../src/protocol/index.js";
import type { HttpDelivery } from "../src/http-receiver.js";

function fakeLedger(deliveries: HttpDelivery[]) {
  return { deliveries: () => Object.freeze([...deliveries]) };
}

test("SSE parser handles LF, CRLF, and CR boundaries split across single-byte chunks", () => {
  for (const eol of ["\n", "\r\n", "\r"] as const) {
    const seen: string[] = [];
    const parser = createSseParser((ev) => seen.push(ev.data));
    const wire = `data: {"n":1}${eol}${eol}event: delta${eol}data: {"n":2}${eol}${eol}`;
    for (const ch of wire) parser.push(ch);
    parser.flush();
    assert.deepEqual(seen, ['{"n":1}', '{"n":2}']);
  }
});

test("ScriptedLlmProvider drives OpenAI SSE tool calls, CRLF framing, 429 faults, and cleans up via ResourceScope", async () => {
  let leakedBaseUrl = "";
  const result = await runProtocolCase(defineProtocolCase({
    id: "TC-PROTO-LLM-001",
    domain: "provider",
    scenario: "scripted-sse",
    title: "Scripted OpenAI SSE tool call + CRLF + 429 fault injection",
    run: async (ctx) => {
      const provider = await createScriptedLlmProvider({
        context: ctx,
        turns: [
          {
            chunks: ["Checking ", "inventory..."],
            toolCalls: [{ name: "lookup_order", arguments: { id: "ord-42" } }],
            fault: { lineEnding: "\r\n" },
          },
          {
            fault: { httpStatus: 429, headers: { "retry-after": "2" }, errorBody: { error: "rate_limited" } },
          },
        ],
      });
      leakedBaseUrl = provider.baseUrl;
      const driver = createHttpSseDriver({ baseUrl: provider.baseUrl, context: ctx });

      await ctx.phase("P1: stream tool call over CRLF SSE", async () => {
        const sse = await driver.streamSse("/v1/chat/completions", {
          method: "POST",
          body: { model: "mock", stream: true, messages: [{ role: "user", content: "check ord-42" }] },
        });
        assert.equal(sse.status, 200);
        assert.equal(sse.events.length, 5); // 2 text + 1 tool_call + 1 finish + [DONE]
        assert.ok(sse.events.some((e) => e.data.includes("lookup_order")));
      });

      await ctx.phase("P2: observe injected HTTP 429 fault", async () => {
        const res = await driver.requestJson("POST", "/v1/chat/completions", { model: "mock", stream: false });
        assert.equal(res.status, 429);
        assert.equal(res.headers["retry-after"], "2");
        assert.equal(provider.remainingTurns(), 0);
        assert.equal(provider.requests().length, 2);
      });
    },
  }));

  assert.equal(result.status, "passed");
  assert.equal(result.cleanup.status, "passed");
  assert.equal(result.phases.length, 2);
  // Confirm ResourceScope actually closed the loopback server (Cleanup Truth).
  await assert.rejects(fetch(`${leakedBaseUrl}/v1/chat/completions`));
});

test("Mid-stream abort catches ghost external side effects and passes when server respects disconnect", async () => {
  const startMockAgentServer = async (respectAbort: boolean, ledgerHits: HttpDelivery[]) => {
    const server: Server = createServer((req, res) => {
      let aborted = false;
      req.on("close", () => { aborted = true; });
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write('data: {"step":"started"}\n\n');
      setTimeout(() => {
        if (!respectAbort || !aborted) {
          ledgerHits.push({
            sequence: ledgerHits.length + 1,
            runId: "run-1",
            method: "POST",
            path: "/webhook",
            wallMs: Date.now(),
            monotonicMs: performance.now(),
            bodyBytes: 2,
            snippet: "{}",
            truncated: false,
          });
        }
        if (!res.destroyed) res.end();
      }, 40);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const port = (server.address() as AddressInfo).port;
    return {
      baseUrl: `http://127.0.0.1:${port}`,
      close: async () => {
        server.closeAllConnections?.();
        await new Promise<void>((r) => server.close(() => r()));
      },
    };
  };

  // Buggy server ignores abort -> ghost side effect MUST be caught!
  const buggyHits: HttpDelivery[] = [];
  const buggyResult = await runProtocolCase(defineProtocolCase({
    id: "TC-PROTO-ABORT-BUGGY",
    domain: "cancellation",
    scenario: "mid-stream-abort",
    title: "Detects ghost side effect after mid-stream abort",
    run: async (ctx) => {
      const srv = await startMockAgentServer(false, buggyHits);
      ctx.registerResource({ id: "buggy.agent", ownership: "owned", cleanup: async () => { await srv.close(); return { status: "released" }; } });
      const driver = createHttpSseDriver({ baseUrl: srv.baseUrl, context: ctx });
      const sse = await ctx.phase("P1: abort after first SSE event", () =>
        driver.streamSse("/run", { abortAfterEvents: 1 }),
      );
      assert.equal(sse.aborted, true);
      await ctx.phase("P2: assert zero ghost external effects", () =>
        assertZeroGhostEffects(fakeLedger(buggyHits), { afterMs: sse.abortedAtMs, settleMs: 90 }),
      );
    },
  }));
  assert.equal(buggyResult.status, "failed");
  assert.match(buggyResult.error ?? "", /ghost external side effect/i);
  assert.equal(buggyResult.cleanup.outcomes.every((o) => o.status === "released"), true);

  // Fixed server respects abort -> 0 ghost effects -> PASS!
  const cleanHits: HttpDelivery[] = [];
  const cleanResult = await runProtocolCase(defineProtocolCase({
    id: "TC-PROTO-ABORT-CLEAN",
    domain: "cancellation",
    scenario: "mid-stream-abort",
    title: "Passes when server honors mid-stream abort",
    run: async (ctx) => {
      const srv = await startMockAgentServer(true, cleanHits);
      ctx.registerResource({ id: "clean.agent", ownership: "owned", cleanup: async () => { await srv.close(); return { status: "released" }; } });
      const driver = createHttpSseDriver({ baseUrl: srv.baseUrl, context: ctx });
      const sse = await ctx.phase("P1: abort after first SSE event", () =>
        driver.streamSse("/run", { abortAfterEvents: 1 }),
      );
      await ctx.phase("P2: assert zero ghost external effects", () =>
        assertZeroGhostEffects(fakeLedger(cleanHits), { afterMs: sse.abortedAtMs, settleMs: 90 }),
      );
    },
  }));
  assert.equal(cleanResult.status, "passed");
  assert.equal(cleanResult.cleanup.status, "passed");
});

test("MCP Headless Drivers verify Streamable HTTP and real Stdio subprocess lifecycle + cleanup", async () => {
  const result = await runProtocolCase(defineProtocolCase({
    id: "TC-PROTO-MCP-001",
    domain: "mcp",
    scenario: "transports",
    title: "MCP Streamable HTTP + real Stdio subprocess E2E",
    run: async (ctx) => {
      // 1. Local Streamable HTTP MCP server
      const httpServer = createServer(async (req, res) => {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(Buffer.from(c));
        const rpc = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { id?: number; method: string; params?: Record<string, unknown> };
        if (rpc.method.startsWith("notifications/")) {
          res.writeHead(202).end();
          return;
        }
        if (rpc.method === "initialize") {
          res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "sess-1" });
          res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { protocolVersion: "2025-03-26", serverInfo: { name: "http-mcp" } } }));
        } else if (rpc.method === "tools/list") {
          res.writeHead(200, { "content-type": "text/event-stream" });
          res.end(`data: ${JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { tools: [{ name: "echo" }] } })}\n\n`);
        } else if (rpc.method === "tools/call") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { content: [{ type: "text", text: "ok-http" }], isError: false } }));
        }
      });
      await new Promise<void>((r) => httpServer.listen(0, "127.0.0.1", () => r()));
      ctx.registerResource({
        id: "mcp.http.server",
        ownership: "owned",
        cleanup: async () => {
          httpServer.closeAllConnections?.();
          await new Promise<void>((r) => httpServer.close(() => r()));
          return { status: "released" };
        },
      });
      const httpPort = (httpServer.address() as AddressInfo).port;

      await ctx.phase("P1: MCP Streamable HTTP (JSON + SSE)", async () => {
        const mcp = createMcpHttpDriver({ url: `http://127.0.0.1:${httpPort}/mcp`, context: ctx });
        await mcp.initialize();
        const tools = await mcp.listTools();
        assert.equal(tools[0]?.name, "echo");
        const call = await mcp.callTool("echo", { msg: "hi" });
        assert.equal(call.isError, false);
        assert.equal((call.content[0] as { text: string }).text, "ok-http");
      });

      // 2. Real Stdio MCP server subprocess
      const stdioScript = `
        let buf = "";
        process.stdin.setEncoding("utf8");
        process.stdin.on("data", (chunk) => {
          buf += chunk;
          let nl;
          while ((nl = buf.indexOf("\\n")) !== -1) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (!line) continue;
            const msg = JSON.parse(line);
            if (msg.method === "initialize") {
              process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-03-26" } }) + "\\n");
            } else if (msg.method === "tools/list") {
              process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "ping" }] } }) + "\\n");
            } else if (msg.method === "tools/call") {
              process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: "pong-stdio" }] } }) + "\\n");
            }
          }
        });
      `;

      await ctx.phase("P2: MCP Stdio real child process", async () => {
        const stdio = await createMcpStdioDriver({
          command: process.execPath,
          args: ["-e", stdioScript],
          context: ctx,
        });
        await stdio.initialize();
        const tools = await stdio.listTools();
        assert.equal(tools[0]?.name, "ping");
        const res = await stdio.callTool("ping");
        assert.equal((res.content[0] as { text: string }).text, "pong-stdio");
        assert.ok(stdio.transcript().length >= 5);
      });
    },
  }));

  assert.equal(result.status, "passed");
  assert.equal(result.cleanup.status, "passed");
});

test("ProtocolCatalog supports domain/scenario filtering, clean SKIP, strict XFAIL, and XPASS failure", async () => {
  const catalog = new ProtocolCatalog()
    .register({
      id: "TC-SKIP-1",
      domain: "env",
      scenario: "prereq",
      title: "Skips cleanly when prerequisite missing",
      run: async (ctx) => {
        await ctx.phase("P1: check prereq", () => ctx.skip("sqlite3 CLI not installed"));
      },
    })
    .register({
      id: "TC-XFAIL-1",
      domain: "gating",
      scenario: "known-bug",
      title: "Reports XFAIL when matching phase fails",
      expectFail: { issue: "#999", phase: "P1: known bug", assertion: "boom" },
      run: async (ctx) => {
        await ctx.phase("P1: known bug", () => ctx.fail("expected boom"));
      },
    })
    .register({
      id: "TC-XPASS-1",
      domain: "gating",
      scenario: "known-bug",
      title: "Reports XPASS (failure) when expected failure is resolved",
      expectFail: { issue: "#998", phase: "P1: fixed" },
      run: async (ctx) => {
        await ctx.phase("P1: fixed", () => {});
      },
    });

  assert.equal(catalog.list({ domain: "gating" }).length, 2);
  const results = await catalog.runAll();
  assert.equal(results.find((r) => r.id === "TC-SKIP-1")?.status, "skipped");
  assert.equal(results.find((r) => r.id === "TC-XFAIL-1")?.status, "xfail");
  assert.equal(results.find((r) => r.id === "TC-XPASS-1")?.status, "xpass");
});

test("Declarative scenario DSL and outcome/exactly-once consistency assertions catch silent failures", async () => {
  // 1. Outcome consistency catches Claude is_error:true and non-zero exitCode disguised as ok:true
  assert.throws(() => assertOutcomeConsistency({
    reportedOk: true,
    streamEvents: [{ data: JSON.stringify({ type: "result", subtype: "success", is_error: true }), receivedAtMs: Date.now() }],
  }), /is_error=true/);

  assert.throws(() => assertOutcomeConsistency({ reportedOk: true, exitCode: 1 }), /non-zero exitCode/);

  // 2. Exactly-once catches duplicate external effects
  const dupLedger = fakeLedger([
    { sequence: 1, runId: "r", method: "POST", path: "/pay", wallMs: 1, monotonicMs: 1, bodyBytes: 2, snippet: "{}", truncated: false },
    { sequence: 2, runId: "r", method: "POST", path: "/pay", wallMs: 2, monotonicMs: 2, bodyBytes: 2, snippet: "{}", truncated: false },
  ]);
  assert.throws(() => assertExactlyOnceEffect(dupLedger), /Expected exactly 1/);

  // 3. Declarative multi-turn scenario compiles and passes
  const hits: HttpDelivery[] = [];
  const def = defineDeclarativeProtocolCase({
    id: "TC-DECL-001",
    domain: "agent",
    scenario: "multi-turn",
    title: "Declarative two-turn scenario with side-effect delta",
    turns: [
      { name: "T1: create item", prompt: "create", expectTools: ["create_item"], expectReplyMatch: /created/i, expectExternalEffectDelta: 1 },
      { name: "T2: decline delete", prompt: "delete", action: "declineApproval", expectExternalEffectDelta: 0 },
    ],
  }, () => ({
    ledger: fakeLedger(hits),
    executeTurn: async (turn) => {
      if (turn.action === "declineApproval") return { replyText: "Cancelled.", observedTools: [] };
      hits.push({ sequence: 1, runId: "r", method: "POST", path: "/items", wallMs: Date.now(), monotonicMs: performance.now(), bodyBytes: 2, snippet: "{}", truncated: false });
      return { replyText: "Item created.", observedTools: ["create_item"] };
    },
  }));

  const res = await runProtocolCase(def);
  assert.equal(res.status, "passed");
  assert.equal(res.phases.length, 3); // setup + T1 + T2
});

test("Negative regressions: protocol assertions and runner fail closed against false greens", async () => {
  // 1. Declarative expectExternalEffectDelta without adapter.ledger must FAIL (never silently pass)
  const missingLedgerRes = await runProtocolCase(defineDeclarativeProtocolCase({
    id: "TC-NEG-MISSING-LEDGER",
    domain: "agent",
    scenario: "missing-ledger",
    title: "Fails when expectExternalEffectDelta is declared without a ledger",
    turns: [{ name: "T1", prompt: "create", expectExternalEffectDelta: 1 }],
  }, () => ({
    executeTurn: async () => ({ replyText: "ok" }),
  })));
  assert.equal(missingLedgerRes.status, "failed");
  assert.match(missingLedgerRes.error ?? "", /adapter\.ledger was not provided/i);

  // 2. Declarative abortMidStream without abort boundary timestamp/sequence must FAIL
  const missingAbortRes = await runProtocolCase(defineDeclarativeProtocolCase({
    id: "TC-NEG-MISSING-ABORT-TS",
    domain: "cancellation",
    scenario: "missing-abort-boundary",
    title: "Fails when abortMidStream omits abort timestamp",
    turns: [{ name: "T1", prompt: "stream", action: "abortMidStream" }],
  }, () => ({
    ledger: fakeLedger([]),
    executeTurn: async () => ({ replyText: "partial" }),
  })));
  assert.equal(missingAbortRes.status, "failed");
  assert.match(missingAbortRes.error ?? "", /abort boundary/i);

  // 3. Same-millisecond cancellation and side effect must FAIL CLOSED (both wallMs and monotonicMs)
  const sameMs = 1_700_000_000_000;
  const sameMono = 1234.5;
  const sameMsLedger = fakeLedger([
    {
      sequence: 1,
      runId: "r",
      method: "POST",
      path: "/webhook",
      wallMs: sameMs,
      monotonicMs: sameMono,
      bodyBytes: 2,
      snippet: "{}",
      truncated: false,
    },
  ]);
  await assert.rejects(
    () => assertZeroGhostEffects(sameMsLedger, { afterMs: sameMs }),
    /ghost external side effect/i,
  );
  await assert.rejects(
    () => assertZeroGhostEffects(sameMsLedger, { afterMonotonicMs: sameMono }),
    /ghost external side effect/i,
  );
  // Exact afterSequence=1 proves delivery #1 preceded abort -> passes; afterSequence=0 -> fails
  await assertZeroGhostEffects(sameMsLedger, { afterSequence: 1 });
  await assert.rejects(
    () => assertZeroGhostEffects(sameMsLedger, { afterSequence: 0 }),
    /ghost external side effect/i,
  );
  // NaN boundary must fail closed rather than silently passing
  await assert.rejects(
    () => assertZeroGhostEffects(sameMsLedger, { afterMs: Number.NaN }),
    /finite number/i,
  );

  // 4. Case timeout must FAIL even when def.run ignores ctx.signal
  const timeoutRes = await runProtocolCase(defineProtocolCase({
    id: "TC-NEG-TIMEOUT-IGNORED",
    domain: "timeout",
    scenario: "ignore-signal",
    title: "Fails when run ignores AbortSignal and exceeds timeoutMs",
    timeoutMs: 15,
    run: async (ctx) => {
      await ctx.phase("P1: slow ignoring signal", async () => {
        await new Promise<void>((resolve) => setTimeout(resolve, 60));
      });
    },
  }));
  assert.equal(timeoutRes.status, "failed");
  assert.match(timeoutRes.error ?? "", /exceeded 15ms timeout/i);
  assert.equal(timeoutRes.phases[0]?.phase, "P1: slow ignoring signal");
  assert.equal(timeoutRes.phases[0]?.status, "failed");

  // 5. Phase-only expectFail must NOT mask non-assertion runtime errors or timeouts as xfail
  const runtimeErrWithExpectFail = await runProtocolCase(defineProtocolCase({
    id: "TC-NEG-XFAIL-RUNTIME-ERR",
    domain: "gating",
    scenario: "strict-xfail",
    title: "Does not classify TypeError as xfail",
    expectFail: { issue: "#1001", phase: "P1: known bug" },
    run: async (ctx) => {
      await ctx.phase("P1: known bug", () => {
        throw new TypeError("unexpected null dereference");
      });
    },
  }));
  assert.equal(runtimeErrWithExpectFail.status, "failed");
  assert.match(runtimeErrWithExpectFail.error ?? "", /unexpected null dereference/);

  const timeoutWithExpectFail = await runProtocolCase(defineProtocolCase({
    id: "TC-NEG-XFAIL-TIMEOUT",
    domain: "gating",
    scenario: "strict-xfail-timeout",
    title: "Does not classify timeout as xfail",
    timeoutMs: 15,
    expectFail: { issue: "#1002", phase: "P1: known bug" },
    run: async (ctx) => {
      await ctx.phase("P1: known bug", async () => {
        await new Promise<void>((resolve) => setTimeout(resolve, 60));
      });
    },
  }));
  assert.equal(timeoutWithExpectFail.status, "failed");
  assert.match(timeoutWithExpectFail.error ?? "", /exceeded 15ms timeout/i);
});
