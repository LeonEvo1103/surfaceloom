import assert from "node:assert/strict";
import test from "node:test";
import {
  assertTurnContext,
  createHttpSseDriver,
  createScriptedLlmProvider,
  defineProtocolCase,
  diffLlmTurns,
  formatTurnContextDiff,
  ProtocolAssertionError,
  runProtocolCase,
  TurnContextSchemaError,
  type ScriptedLlmRequestRecord,
} from "../src/protocol/index.js";

function makeReq(
  sequence: number,
  body: unknown,
  path = "/v1/chat/completions",
): ScriptedLlmRequestRecord {
  return Object.freeze({
    sequence,
    receivedAtMs: 1_700_000_000_000 + sequence * 100,
    receivedAtMonotonicMs: 100 + sequence * 100,
    method: "POST",
    path,
    headers: { "content-type": "application/json" },
    body,
  });
}

test("1. Missing request, malformed body, and unknown protocols fail hard and cannot pass negative assertions or xfail", async () => {
  const validReq = makeReq(1, {
    model: "mock",
    messages: [{ role: "user", content: "hello" }],
  });

  // Missing request #2 must NOT let count: 0 pass
  assert.throws(
    () => assertTurnContext([validReq], 2, { role: "tool", toolCallId: "call_1", count: 0 }),
    TurnContextSchemaError,
  );

  // Malformed body (non-object / missing messages) must fail hard
  assert.throws(
    () => assertTurnContext([makeReq(1, "not-json")], 1, { role: "system", marker: "SECRET", count: 0 }),
    TurnContextSchemaError,
  );
  assert.throws(
    () => assertTurnContext([makeReq(1, { model: "mock" })], 1, { role: "system", marker: "SECRET", count: 0 }),
    TurnContextSchemaError,
  );

  // Unsupported OpenAI Responses API ("input") and Anthropic Messages API must be rejected explicitly
  assert.throws(
    () => assertTurnContext([makeReq(1, { model: "mock", input: "hi" })], 1, { role: "user", count: 0 }),
    TurnContextSchemaError,
  );
  assert.throws(
    () => assertTurnContext(
      [makeReq(1, { model: "claude", system: "be helpful", messages: [{ role: "user", content: "hi" }] }, "/v1/messages")],
      1,
      { role: "system", count: 0 },
    ),
    TurnContextSchemaError,
  );

  // Phase-only expectFail must NOT mask TurnContextSchemaError as xfail
  const res = await runProtocolCase(defineProtocolCase({
    id: "TC-CTX-SCHEMA-NOT-XFAIL",
    domain: "context",
    scenario: "schema-error",
    title: "Schema error is never masked as xfail",
    expectFail: { issue: "#2001", phase: "P1: verify context" },
    run: async (ctx) => {
      await ctx.phase("P1: verify context", () => {
        assertTurnContext([makeReq(1, { input: "wrong-api" })], 1, { role: "user", count: 0 });
      });
    },
  }));
  assert.equal(res.status, "failed");
  assert.match(res.error ?? "", /unsupported protocol shape/i);
});

test("2. Duplicate system marker injection is caught both across messages and inside one message", () => {
  const okReqs = [
    makeReq(1, {
      model: "mock",
      messages: [
        { role: "system", content: "Rules: POLICY_CANARY_V1" },
        { role: "user", content: "hi" },
      ],
    }),
  ];
  assertTurnContext(okReqs, 1, { role: "system", marker: "POLICY_CANARY_V1", count: 1, label: "policy-canary" });

  // Case A: duplicate system message injected on Request #2
  const dupMsgReqs = [
    ...okReqs,
    makeReq(2, {
      model: "mock",
      messages: [
        { role: "system", content: "Rules: POLICY_CANARY_V1" },
        { role: "system", content: "Injected again: POLICY_CANARY_V1" },
        { role: "user", content: "hi" },
      ],
    }),
  ];
  assert.throws(
    () => assertTurnContext(dupMsgReqs, 2, { role: "system", marker: "POLICY_CANARY_V1", count: 1, label: "policy-canary" }),
    (err: unknown) => {
      assert.ok(err instanceof ProtocolAssertionError);
      assert.match(err.message, /expected count=1, observed 2/);
      assert.match(err.message, /system\s+changed \(\+1\)/);
      return true;
    },
  );

  // Case B: duplicated twice inside a single system message
  const dupInlineReqs = [
    makeReq(1, {
      model: "mock",
      messages: [
        { role: "system", content: "POLICY_CANARY_V1\n...\nPOLICY_CANARY_V1" },
        { role: "user", content: "hi" },
      ],
    }),
  ];
  assert.throws(
    () => assertTurnContext(dupInlineReqs, 1, { role: "system", marker: "POLICY_CANARY_V1", count: 1 }),
    /expected count=1, observed 2/,
  );
});

test("3. Stale tool result from a cancelled turn leaking into Request #3 is caught with structured diff", () => {
  const requests = [
    makeReq(1, {
      model: "mock",
      messages: [
        { role: "system", content: "You are an assistant." },
        { role: "user", content: "Delete prod DB" },
      ],
      tools: [{ type: "function", function: { name: "delete_db" } }],
    }),
    makeReq(2, {
      model: "mock",
      messages: [
        { role: "system", content: "You are an assistant." },
        { role: "user", content: "Delete prod DB" },
        {
          role: "assistant",
          content: null,
          tool_calls: [{ id: "call_cancelled_42", type: "function", function: { name: "delete_db", arguments: "{}" } }],
        },
      ],
      tools: [{ type: "function", function: { name: "delete_db" } }],
    }),
    makeReq(3, {
      model: "mock",
      messages: [
        { role: "system", content: "You are an assistant." },
        { role: "user", content: "Delete prod DB" },
        {
          role: "assistant",
          content: null,
          tool_calls: [{ id: "call_cancelled_42", type: "function", function: { name: "delete_db", arguments: "{}" } }],
        },
        { role: "tool", tool_call_id: "call_cancelled_42", content: "deleted_ok" },
        { role: "user", content: "Actually just list tables" },
      ],
      tools: [{ type: "function", function: { name: "delete_db" } }],
    }),
  ];

  // Request #2 has no tool result yet -> passes count: 0
  assertTurnContext(requests, 2, { role: "tool", toolCallId: "call_cancelled_42", count: 0 });

  // Request #3 leaked the cancelled tool result -> fails with clear Request #2 -> #3 structural diff
  assert.throws(
    () => assertTurnContext(requests, 3, { role: "tool", toolCallId: "call_cancelled_42", count: 0 }),
    (err: unknown) => {
      assert.ok(err instanceof ProtocolAssertionError);
      assert.match(err.message, /Request #3/);
      assert.match(err.message, /toolCallId=call_cancelled_42/);
      assert.match(err.message, /expected count=0, observed 1/);
      assert.match(err.message, /Request #2 -> #3/);
      assert.match(err.message, /\+tool/);
      return true;
    },
  );
});

test("4. HTTP 429 retries and context compaction preserve 1-based request sequence without false attribution", async () => {
  const result = await runProtocolCase(defineProtocolCase({
    id: "TC-CTX-RETRY-COMPACT",
    domain: "context",
    scenario: "retry-and-compaction",
    title: "Explicit 1-based request sequences across 429 retry and compaction",
    run: async (ctx) => {
      const provider = await createScriptedLlmProvider({
        context: ctx,
        turns: [
          { fault: { httpStatus: 429, errorBody: { error: "rate_limited" } } },
          { text: "ok after retry" },
          { text: "ok after compaction" },
        ],
      });
      const driver = createHttpSseDriver({ baseUrl: provider.baseUrl, context: ctx });

      const baseMessages = [
        { role: "system", content: "POLICY_KEEP_ME" },
        { role: "user", content: "turn 1" },
        { role: "assistant", content: "reply 1" },
        { role: "user", content: "turn 2" },
      ];

      // Request #1 -> 429 retry, Request #2 -> identical retry succeeds
      await driver.requestJson("POST", "/v1/chat/completions", { model: "mock", messages: baseMessages });
      await driver.requestJson("POST", "/v1/chat/completions", { model: "mock", messages: baseMessages });
      // Request #3 -> compacted history (dropped older turns, kept system invariant)
      await driver.requestJson("POST", "/v1/chat/completions", {
        model: "mock",
        messages: [
          { role: "system", content: "POLICY_KEEP_ME" },
          { role: "user", content: "[summary] turn 1 + turn 2" },
        ],
        // Non-semantic caching/sampling metadata must not create noise
        temperature: 0.2,
      });

      const reqs = provider.requests();
      const diffs = diffLlmTurns(reqs);
      assert.equal(diffs.length, 2);

      // Request #1 -> #2 is an identical retry: +0 -0, not compacted
      assert.equal(diffs[0]!.fromSequence, 1);
      assert.equal(diffs[0]!.toSequence, 2);
      assert.equal(diffs[0]!.messages.added, 0);
      assert.equal(diffs[0]!.messages.removed, 0);
      assert.equal(diffs[0]!.messages.compacted, false);

      // Request #2 -> #3 is compacted: prefix=1 (system preserved), removed=3, added=1
      assert.equal(diffs[1]!.fromSequence, 2);
      assert.equal(diffs[1]!.toSequence, 3);
      assert.equal(diffs[1]!.systemStatus, "unchanged");
      assert.equal(diffs[1]!.messages.compacted, true);
      assert.equal(diffs[1]!.messages.prefixShared, 1);
      assert.equal(diffs[1]!.messages.removed, 3);
      assert.equal(diffs[1]!.messages.added, 1);
      assert.match(formatTurnContextDiff(diffs[1]!), /compacted/);

      // Policy invariant still holds after compaction on Request #3
      assertTurnContext(reqs, 3, { role: "system", marker: "POLICY_KEEP_ME", count: 1 });
    },
  }));
  assert.equal(result.status, "passed");
});

test("5. Sensitive fixture content never leaks into failure errors or serialized ProtocolCaseResult", async () => {
  const secretToken = "sk-live-super-secret-token-99999";
  const privatePii = "PRIVATE_SSN_123_45_6789";

  const res = await runProtocolCase(defineProtocolCase({
    id: "TC-CTX-ZERO-LEAK",
    domain: "context",
    scenario: "redaction",
    title: "Failure serialization contains zero secret substrings",
    run: async (ctx) => {
      const reqs = [
        makeReq(1, {
          model: "mock",
          messages: [
            { role: "system", content: `Internal config: ${secretToken}` },
            { role: "user", content: "hello" },
          ],
        }),
        makeReq(2, {
          model: "mock",
          messages: [
            { role: "system", content: `Internal config: ${secretToken}` },
            { role: "user", content: `Leaked PII: ${privatePii}` },
          ],
        }),
      ];

      await ctx.phase("P1: assert no PII leak in request #2", () => {
        assertTurnContext(reqs, 2, { role: "user", marker: privatePii, count: 0 });
      });
    },
  }));

  assert.equal(res.status, "failed");
  const serialized = JSON.stringify(res);
  assert.equal(serialized.includes(secretToken), false, "Secret token leaked into serialized ProtocolCaseResult");
  assert.equal(serialized.includes(privatePii), false, "Private PII leaked into serialized ProtocolCaseResult");
  assert.match(res.error ?? "", /marker=<redacted>/);
});
