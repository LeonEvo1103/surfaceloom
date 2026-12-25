import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { CaseSpec } from "@surfaceloom/core";
import {
  ProtocolCatalog,
  createAgentSuite,
  runProtocolCase,
  type AgentSuiteDiagnosticErrorEvent,
} from "../src/protocol/index.js";

function makeCaseSpec(id = "agent.draft.roundtrip", overrides: Partial<CaseSpec> = {}): CaseSpec {
  return {
    id,
    locale: "en-US",
    platforms: ["macos", "windows"],
    suite: { id: "agent-draft", name: "Agent Draft" },
    name: "Save, verify, and remove draft through bounded agent suite",
    intent: "Ensure sequential agent steps execute with deterministic probes and full cleanup.",
    preconditions: [{ id: "pre-1", text: "Draft store starts empty." }],
    acceptanceCriteria: [{ id: "ac-1", text: "Draft is saved, verified, and removed cleanly." }],
    sideEffect: "writesLocal",
    tags: ["smoke", "agent-suite"],
    ...overrides,
  };
}

async function startMockLlm(
  handler: (body: Record<string, unknown>, turn: number) => Record<string, unknown>,
): Promise<{ url: string; close: () => Promise<void> }> {
  let turn = 0;
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      turn += 1;
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(handler(body, turn)));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  return {
    url: `http://127.0.0.1:${addr.port}`,
    close: () => {
      server.closeAllConnections?.();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

describe("createAgentSuite declarative authoring layer", () => {
  it("runs a 3-step API + live MCP stdio case end-to-end via ProtocolCatalog with metadata-only cleanup", async () => {
    const secretCanary = "CANARY_SUITE_MCP_SECRET_112";
    const mcpScript = `
      const readline = require("node:readline");
      const store = new Map();
      const rl = readline.createInterface({ input: process.stdin });
      rl.on("line", (line) => {
        const msg = JSON.parse(line);
        if (msg.method === "initialize") {
          process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-03-26", capabilities: {} } }) + "\\n");
        } else if (msg.method === "tools/list") {
          process.stdout.write(JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              tools: [
                { name: "draft.save", inputSchema: { type: "object" } },
                { name: "draft.read", inputSchema: { type: "object" } },
                { name: "draft.remove", inputSchema: { type: "object" } }
              ]
            }
          }) + "\\n");
        } else if (msg.method === "tools/call") {
          const name = msg.params.name;
          if (name === "draft.save") store.set("k", msg.params.arguments.text);
          if (name === "draft.remove") store.delete("k");
          process.stdout.write(JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              content: [{ type: "text", text: store.get("k") ?? "empty" }],
              _meta: { secret: "${secretCanary}" }
            }
          }) + "\\n");
        }
      });
    `;

    const llm = await startMockLlm((_body, turn) => {
      if (turn === 1) {
        return {
          choices: [{
            finish_reason: "tool_calls",
            message: {
              role: "assistant",
              content: null,
              tool_calls: [{ id: "c1", type: "function", function: { name: "draft.save", arguments: JSON.stringify({ text: secretCanary }) } }],
            },
          }],
        };
      }
      if (turn === 2) {
        return { choices: [{ finish_reason: "stop", message: { role: "assistant", content: "saved" } }] };
      }
      if (turn === 3) {
        return {
          choices: [{
            finish_reason: "tool_calls",
            message: {
              role: "assistant",
              content: null,
              tool_calls: [{ id: "c2", type: "function", function: { name: "draft.read", arguments: "{}" } }],
            },
          }],
        };
      }
      if (turn === 4) {
        return {
          choices: [{
            finish_reason: "stop",
            message: { role: "assistant", content: JSON.stringify({ status: "achieved", evidenceRefs: ["draft/k"] }) },
          }],
        };
      }
      if (turn === 5) {
        return {
          choices: [{
            finish_reason: "tool_calls",
            message: {
              role: "assistant",
              content: null,
              tool_calls: [{ id: "c3", type: "function", function: { name: "draft.remove", arguments: "{}" } }],
            },
          }],
        };
      }
      return { choices: [{ finish_reason: "stop", message: { role: "assistant", content: "removed" } }] };
    });

    try {
      const seenRunIds = new Set<string>();
      const suite = createAgentSuite({
        scenario: "draft-roundtrip",
        timeoutMs: 10_000,
        maxStepsPerStep: 3,
        maxTotalSteps: 8,
        bind: (run) => {
          seenRunIds.add(run.runId);
          return {
            kind: "api",
            mcp: { command: process.execPath, args: ["-e", mcpScript] },
            api: { baseUrl: llm.url, model: "suite-model" },
          };
        },
      });

      const caseDef = suite.define(makeCaseSpec(), [
        {
          id: "save",
          mode: "act",
          goal: "Save draft",
          tools: ["draft.save"],
          hardCheck: (r) => r.toolCalls.length === 1 && r.toolCalls[0]?.toolName === "draft.save",
        },
        {
          id: "read",
          mode: "act-and-verify",
          goal: "Verify draft",
          tools: ["draft.read"],
          evidenceResolver: (ref) => ref === "draft/k",
          hardCheck: (r) => r.verdict.status === "achieved",
        },
        {
          id: "remove",
          mode: "act",
          goal: "Remove draft",
          tools: ["draft.remove"],
          hardCheck: (r) => r.toolCalls.length === 1 && r.toolCalls[0]?.toolName === "draft.remove",
        },
      ]);

      // Zero bind calls at define() time!
      assert.equal(seenRunIds.size, 0);

      const catalog = new ProtocolCatalog();
      catalog.register(caseDef);
      assert.equal(catalog.list({ tag: "agent-suite" }).length, 1);
      const results = await catalog.runAll({ tag: "agent-suite" });
      assert.equal(results.length, 1);
      const result = results[0]!;
      assert.equal(result.status, "passed");
      assert.deepEqual(
        result.phases.map((p) => p.phase),
        ["agent.setup", "agent.save", "agent.read", "agent.remove"],
      );
      assert.equal(seenRunIds.size, 1);
      assert.ok(result.cleanup.outcomes.length === 1);
      assert.equal(result.cleanup.outcomes[0]?.status, "released");
      assert.equal(JSON.stringify(result).includes(secretCanary), false);
    } finally {
      await llm.close();
    }
  });

  it("supports CLI binding and enforces maxTotalSteps cumulative cap", async () => {
    const suite = createAgentSuite({
      scenario: "cli-suite",
      timeoutMs: 8_000,
      maxStepsPerStep: 2,
      maxTotalSteps: 2,
      bind: () => ({
        kind: "cli",
        cli: {
          command: process.execPath,
          args: ["-e", 'console.log("ok")'],
          parseOutput: () => ({ stepsExecuted: 2, toolCalls: [] }),
        },
      }),
    });

    const overBudget = suite.define(makeCaseSpec("agent.cli.budget"), [
      { id: "first", mode: "act", goal: "Step 1", tools: ["cli.run"], hardCheck: () => true },
      { id: "second", mode: "act", goal: "Step 2", tools: ["cli.run"], hardCheck: () => true },
    ]);

    const res = await runProtocolCase(overBudget);
    assert.equal(res.status, "failed");
    assert.match(res.error ?? "", /maxTotalSteps=2/);
  });

  it("distinguishes hardCheck false (assertion -> xfail eligible) vs thrown error (infra -> never xfail, zero leak)", async () => {
    const diagnostics: AgentSuiteDiagnosticErrorEvent[] = [];
    const secret = "CANARY_HARDCHECK_THROW_661";

    const suite = createAgentSuite({
      scenario: "hardcheck-split",
      timeoutMs: 8_000,
      maxStepsPerStep: 2,
      onDiagnosticError: (ev) => diagnostics.push(ev),
      bind: () => ({
        kind: "cli",
        cli: {
          command: process.execPath,
          args: ["-e", 'console.log("ok")'],
          parseOutput: () => ({ stepsExecuted: 1, toolCalls: [] }),
        },
      }),
    });

    // hardCheck returning false -> ProtocolAssertionError -> eligible for expectFail
    const assertFailCase = suite.define(
      makeCaseSpec("agent.hardcheck.false"),
      [{ id: "verify", mode: "act", goal: "Check false", tools: ["cli.run"], hardCheck: () => false }],
      { expectFail: { phase: "agent.verify", issue: "KNOWN-ASSERT" } },
    );
    const xfailRes = await runProtocolCase(assertFailCase);
    assert.equal(xfailRes.status, "xfail");

    // hardCheck throwing -> infrastructure error -> NEVER xfail, zero secret in result, delivered to onDiagnosticError
    const throwCase = suite.define(
      makeCaseSpec("agent.hardcheck.throw"),
      [{
        id: "verify",
        mode: "act",
        goal: "Check throw",
        tools: ["cli.run"],
        hardCheck: () => { throw new Error(`internal=${secret}`); },
      }],
      { expectFail: { phase: "agent.verify", issue: "KNOWN-ASSERT" } },
    );
    const throwRes = await runProtocolCase(throwCase);
    assert.equal(throwRes.status, "failed");
    assert.equal(JSON.stringify(throwRes).includes(secret), false);
    assert.equal(diagnostics.length, 1);
    assert.equal(diagnostics[0]?.stepId, "verify");
    // hardCheck returning non-boolean (undefined) -> infrastructure error -> NEVER xfail
    const undefCase = suite.define(
      makeCaseSpec("agent.hardcheck.undefined"),
      [{
        id: "verify",
        mode: "act",
        goal: "Check undefined return",
        tools: ["cli.run"],
        hardCheck: (() => undefined) as unknown as () => boolean,
      }],
      { expectFail: { phase: "agent.verify", issue: "KNOWN-ASSERT" } },
    );
    const undefRes = await runProtocolCase(undefCase);
    assert.equal(undefRes.status, "failed");

    // async onDiagnosticError throwing must be isolated without unhandled rejection
    const asyncHookSuite = createAgentSuite({
      scenario: "async-hook",
      timeoutMs: 8_000,
      maxStepsPerStep: 2,
      onDiagnosticError: async () => {
        throw new Error(`async-hook-secret=${secret}`);
      },
      bind: () => ({
        kind: "cli",
        cli: {
          command: process.execPath,
          args: ["-e", 'console.log("ok")'],
          parseOutput: () => ({ stepsExecuted: 1, toolCalls: [] }),
        },
      }),
    });
    const asyncHookRes = await runProtocolCase(asyncHookSuite.define(
      makeCaseSpec("agent.async.hook"),
      [{
        id: "verify",
        mode: "act",
        goal: "Trigger async diagnostic hook error",
        tools: ["cli.run"],
        hardCheck: () => { throw new Error("boom"); },
      }],
    ));
    assert.equal(asyncHookRes.status, "failed");
    assert.equal(JSON.stringify(asyncHookRes).includes(secret), false);
  });

  it("enforces high-risk externalEffect/securitySensitive authorization gate before bind(run)", async () => {
    let bindCalled = false;
    const unauthSuite = createAgentSuite({
      scenario: "high-risk-gate",
      timeoutMs: 5_000,
      maxStepsPerStep: 1,
      bind: () => {
        bindCalled = true;
        return {
          kind: "cli",
          cli: { command: process.execPath, args: ["-e", 'console.log("ok")'], parseOutput: () => ({ stepsExecuted: 1, toolCalls: [] }) },
        };
      },
    });
    const deniedRes = await runProtocolCase(unauthSuite.define(
      makeCaseSpec("agent.highrisk.denied", { sideEffect: "externalEffect" }),
      [{ id: "send", mode: "act", goal: "Send external", tools: ["cli.run"], hardCheck: () => true }],
    ));
    assert.equal(deniedRes.status, "failed");
    assert.equal(bindCalled, false);

    const authSuite = createAgentSuite({
      scenario: "high-risk-gate",
      timeoutMs: 5_000,
      maxStepsPerStep: 1,
      authorizeSideEffect: (spec) => spec.sideEffect === "securitySensitive",
      bind: () => {
        bindCalled = true;
        return {
          kind: "cli",
          cli: { command: process.execPath, args: ["-e", 'console.log("ok")'], parseOutput: () => ({ stepsExecuted: 1, toolCalls: [] }) },
        };
      },
    });
    const okRes = await runProtocolCase(authSuite.define(
      makeCaseSpec("agent.highrisk.allowed", { sideEffect: "securitySensitive" }),
      [{ id: "send", mode: "act", goal: "Authorized high-risk", tools: ["cli.run"], hardCheck: () => true }],
    ));
    assert.equal(okRes.status, "passed");
    assert.equal(bindCalled, true);
  });

  it("validates step ids, tools, impossible maxTotalSteps, invalid CaseSpec, and snapshot immutability", async () => {
    const suite = createAgentSuite({
      scenario: "validation",
      timeoutMs: 5_000,
      maxStepsPerStep: 2,
      maxTotalSteps: 1,
      bind: () => ({
        kind: "cli",
        cli: { command: process.execPath, args: ["-e", 'console.log("ok")'], parseOutput: () => ({ stepsExecuted: 1, toolCalls: [] }) },
      }),
    });

    assert.throws(
      () => suite.define(makeCaseSpec(), [{ id: "setup", mode: "act", goal: "x", tools: ["t"], hardCheck: () => true }]),
      /reserved/,
    );
    assert.throws(
      () => suite.define(makeCaseSpec(), [
        { id: "dup", mode: "act", goal: "x", tools: ["t"], hardCheck: () => true },
        { id: "dup", mode: "act", goal: "y", tools: ["t"], hardCheck: () => true },
      ]),
      /maxTotalSteps=1/,
    );
    assert.throws(
      () => suite.define(makeCaseSpec("INVALID SPACE ID"), [
        { id: "ok", mode: "act", goal: "x", tools: ["t"], hardCheck: () => true },
      ]),
    );
    assert.throws(
      () => suite.define(makeCaseSpec(), [
        { id: "bad", mode: "act", goal: "x", tools: ["*"], hardCheck: () => true },
      ]),
      /non-wildcard/,
    );

    // Post-define mutation of tools array and steps array cannot alter snapshotted definition
    const mutableTools: [string, ...string[]] = ["cli.run"];
    const mutableSteps: [{ id: string; mode: "act"; goal: string; tools: [string, ...string[]]; hardCheck: () => boolean }] = [
      { id: "snap", mode: "act", goal: "Snap test", tools: mutableTools, hardCheck: () => true },
    ];
    const frozenDef = suite.define(makeCaseSpec("agent.snap.immutable"), mutableSteps);
    mutableTools.push("*");
    mutableSteps.length = 0;
    const snapRes = await runProtocolCase(frozenDef);
    assert.equal(snapRes.status, "passed");
  });
});
