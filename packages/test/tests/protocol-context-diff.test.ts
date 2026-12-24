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

test("1. Sequence integrity, strict Chat Completions schema, and expectFail non-masking", async () => {
  const validReq = makeReq(1, {
    model: "mock",
    messages: [{ role: "user", content: "hello" }],
  });

  // B4: sequence integrity (duplicate, out-of-order, gapped, 0-based, NaN, missing #1)
  const badSeqs: readonly (readonly ScriptedLlmRequestRecord[])[] = [
    [validReq, makeReq(1, { model: "mock", messages: [{ role: "user", content: "dup" }] })],
    [makeReq(2, { model: "mock", messages: [{ role: "user", content: "b" }] }), validReq],
    [validReq, makeReq(3, { model: "mock", messages: [{ role: "user", content: "gap" }] })],
    [makeReq(0, { model: "mock", messages: [{ role: "user", content: "zero" }] }), validReq],
    [makeReq(Number.NaN, { model: "mock", messages: [{ role: "user", content: "nan" }] })],
    [makeReq(2, { model: "mock", messages: [{ role: "user", content: "no-one" }] })],
  ];
  for (const seqCase of badSeqs) {
    assert.throws(() => diffLlmTurns(seqCase), TurnContextSchemaError);
    assert.throws(() => assertTurnContext(seqCase, 1, { role: "user", count: 0 }), TurnContextSchemaError);
  }

  // Missing request #2 must NOT let count: 0 pass
  assert.throws(
    () => assertTurnContext([validReq], 2, { role: "tool", toolCallId: "call_1", count: 0 }),
    TurnContextSchemaError,
  );

  // B3: strict schema rejections (cannot bypass negative assertions)
  const badBodies: readonly { body: unknown; path?: string }[] = [
    { body: "not-json" },
    { body: { model: "mock" } },
    { body: { messages: [{ role: "user", content: "missing model" }] } },
    { body: { model: "mock", messages: [] } },
    { body: { model: "mock", input: "responses-api" } },
    { body: { model: "mock", input: "mixed", messages: [{ role: "user", content: "hi" }] } },
    { body: { model: "mock", system: "top-level-system", messages: [{ role: "user", content: "hi" }] } },
    { body: { model: "claude", messages: [{ role: "user", content: "hi" }] }, path: "/v1/messages" },
    { body: { model: "mock", messages: [{ role: "unknown_role", content: "hi" }] } },
    { body: { model: "mock", messages: [{ role: "user" }] } },
    { body: { model: "mock", messages: [{ role: "user", content: [{ type: "text" }] }] } },
    { body: { model: "mock", messages: [{ role: "assistant", content: null, tool_calls: [{}] }] } },
    { body: { model: "mock", messages: [{ role: "tool", tool_call_id: 123, content: "ok" }] } },
    { body: { model: "mock", messages: [{ role: "user", content: "hi" }], tools: [{ name: "non_chat" }] } },
  ];
  for (const item of badBodies) {
    const req = makeReq(1, item.body, item.path);
    assert.throws(
      () => assertTurnContext([req], 1, { role: "user", marker: "CANARY", count: 0 }),
      TurnContextSchemaError,
    );
  }

  // M5: malformed predecessor is caught even when target request #2 is valid
  const malformedPred = [
    makeReq(1, { model: "mock", input: "bad-prev" }),
    makeReq(2, { model: "mock", messages: [{ role: "user", content: "ok" }] }),
  ];
  assert.throws(
    () => assertTurnContext(malformedPred, 2, { role: "user", count: 1 }),
    TurnContextSchemaError,
  );

  // Phase-only expectFail must NOT mask TurnContextSchemaError as xfail (even after a caught phase assertion)
  const res = await runProtocolCase(defineProtocolCase({
    id: "TC-CTX-SCHEMA-NOT-XFAIL",
    domain: "context",
    scenario: "schema-error",
    title: "Schema error is never masked as xfail",
    expectFail: { issue: "#2001", phase: "P1: verify context" },
    run: async (ctx) => {
      try {
        await ctx.phase("P1: verify context", () => {
          ctx.fail("caught earlier assertion");
        });
      } catch {
        // Subsequent schema error outside phase must override caught assertion classification
        assertTurnContext([makeReq(1, { input: "wrong-api" })], 1, { role: "user", count: 0 });
      }
    },
  }));
  assert.equal(res.status, "failed");
  assert.match(res.error ?? "", /unsupported protocol field/i);
});

test("2. Duplicate system marker, paired toolCallId+toolName (M1), and regex safety (B5/M2)", () => {
  const okReqs = [
    makeReq(1, {
      model: "mock",
      messages: [
        { role: "system", content: "Rules: POLICY_CANARY_V1" },
        { role: "user", content: "hi" },
      ],
    }),
  ];
  assertTurnContext(okReqs, 1, { role: "system", marker: "POLICY_CANARY_V1", count: 1 });

  // Duplicate across system messages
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
    () => assertTurnContext(dupMsgReqs, 2, { role: "system", marker: "POLICY_CANARY_V1", count: 1 }),
    (err: unknown) => {
      assert.ok(err instanceof ProtocolAssertionError);
      assert.match(err.message, /expected count=1, observed 2/);
      assert.match(err.message, /system\s+changed \(\+1\)/);
      return true;
    },
  );

  // Duplicate inside a single system message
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

  // M1: paired toolCallId + toolName must match the SAME tool call (A/read + B/write != A/write)
  const multiCallReq = [
    makeReq(1, {
      model: "mock",
      messages: [
        { role: "user", content: "do both" },
        {
          role: "assistant",
          content: null,
          tool_calls: [
            { id: "call_A", type: "function", function: { name: "read_file", arguments: "{}" } },
            { id: "call_B", type: "function", function: { name: "write_file", arguments: "{}" } },
          ],
        },
      ],
    }),
  ];
  assertTurnContext(multiCallReq, 1, { role: "assistant", toolCallId: "call_A", toolName: "read_file", count: 1 });
  assertTurnContext(multiCallReq, 1, { role: "assistant", toolCallId: "call_A", toolName: "write_file", count: 0 });

  // M2 & B5: upfront validation rejects empty marker, sticky (y) regex, and zero-width Unicode regex on emoji
  const emojiReq = [makeReq(1, { model: "mock", messages: [{ role: "user", content: "hello 🚀 world" }] })];
  assert.throws(() => assertTurnContext(emojiReq, 1, { role: "system", marker: "", count: 0 }), TurnContextSchemaError);
  assert.throws(() => assertTurnContext(emojiReq, 1, { role: "user", marker: /hello/y, count: 1 }), TurnContextSchemaError);
  assert.throws(() => assertTurnContext(emojiReq, 1, { role: "user", marker: /(?=.)/gu, count: 0 }), TurnContextSchemaError);
  assert.throws(() => assertTurnContext(emojiReq, 1, { role: "user", marker: /(?:)/gu, count: 0 }), TurnContextSchemaError);
  assertTurnContext(emojiReq, 1, { role: "user", marker: /🚀/gu, count: 1 });
});

test("3. Stale cancelled tool result leak and semantic diff fidelity (M3/M4)", () => {
  const requests = [
    makeReq(1, {
      model: "mock",
      messages: [
        { role: "system", content: "You are an assistant." },
        { role: "user", content: [{ type: "text", text: "Inspect" }, { type: "image_url", image_url: { url: "https://example.test/a.png" } }] },
      ],
      tools: [{ type: "function", function: { name: "delete_db", parameters: { type: "object", properties: { force: { type: "boolean" } } } } }],
    }),
    makeReq(2, {
      model: "mock",
      messages: [
        { role: "system", content: "You are an assistant v2." }, // M4: system edit alone must NOT mark compacted
        { role: "user", content: [{ type: "text", text: "Inspect" }, { type: "image_url", image_url: { url: "https://example.test/b.png" } }] }, // M3: image URL changed
        {
          role: "assistant",
          content: null,
          tool_calls: [{ id: "call_cancelled_42", type: "function", function: { name: "delete_db", arguments: "{\"force\":false}" } }],
        },
      ],
      tools: [{ type: "function", function: { name: "delete_db", parameters: { type: "object", properties: { force: { type: "string" } } } } }], // M3: parameters changed
    }),
    makeReq(3, {
      model: "mock",
      messages: [
        { role: "system", content: "You are an assistant v2." },
        { role: "user", content: [{ type: "text", text: "Inspect" }, { type: "image_url", image_url: { url: "https://example.test/b.png" } }] },
        {
          role: "assistant",
          content: null,
          tool_calls: [{ id: "call_cancelled_42", type: "function", function: { name: "delete_db", arguments: "{\"force\":true}" } }], // M3: arguments changed
        },
        { role: "tool", tool_call_id: "call_cancelled_42", content: "deleted_ok" },
        { role: "user", content: "Actually just list tables" },
      ],
      tools: [{ type: "function", function: { name: "delete_db", parameters: { type: "object", properties: { force: { type: "string" } } } } }],
    }),
  ];

  const diffs = diffLlmTurns(requests);
  // M4: system changed without shrinking history -> compacted=false
  assert.equal(diffs[0]!.systemStatus, "changed");
  assert.equal(diffs[0]!.messages.compacted, false);
  // M3: tool parameter change detected, image URL change detected, arguments change detected
  assert.equal(diffs[0]!.tools.status, "changed");
  assert.equal(diffs[0]!.tools.modifiedCount, 1);
  assert.equal(diffs[0]!.messages.prefixShared, 0);
  assert.equal(diffs[1]!.messages.prefixShared, 1);

  assertTurnContext(requests, 2, { role: "tool", toolCallId: "call_cancelled_42", count: 0 });
  assert.throws(
    () => assertTurnContext(requests, 3, { role: "tool", toolCallId: "call_cancelled_42", count: 0 }),
    (err: unknown) => {
      assert.ok(err instanceof ProtocolAssertionError);
      assert.match(err.message, /Request #3/);
      assert.match(err.message, /selectors: role, toolCallId/);
      assert.match(err.message, /expected count=0, observed 1/);
      assert.match(err.message, /Request #2 -> #3/);
      assert.match(err.message, /\+tool/);
      return true;
    },
  );
});

test("4. HTTP 429 retries and context compaction preserve 1-based sequences and verify real statuses", async () => {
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

      const r1 = await driver.requestJson("POST", "/v1/chat/completions", { model: "mock", messages: baseMessages });
      const r2 = await driver.requestJson("POST", "/v1/chat/completions", { model: "mock", messages: baseMessages });
      const r3 = await driver.requestJson("POST", "/v1/chat/completions", {
        model: "mock",
        messages: [
          { role: "system", content: "POLICY_KEEP_ME" },
          { role: "user", content: "[summary] turn 1 + turn 2" },
        ],
        temperature: 0.2,
      });

      assert.deepEqual([r1.status, r2.status, r3.status], [429, 200, 200]);

      const reqs = provider.requests();
      assert.deepEqual(reqs.map((r) => r.sequence), [1, 2, 3]);

      const diffs = diffLlmTurns(reqs);
      assert.equal(diffs.length, 2);

      // Request #1 -> #2 is an identical retry: +0 -0, not compacted
      assert.equal(diffs[0]!.messages.added, 0);
      assert.equal(diffs[0]!.messages.removed, 0);
      assert.equal(diffs[0]!.messages.compacted, false);

      // Request #2 -> #3 shrank history from 3 non-system messages to 1 -> compacted=true
      assert.equal(diffs[1]!.systemStatus, "unchanged");
      assert.equal(diffs[1]!.messages.compacted, true);
      assert.equal(diffs[1]!.messages.removed, 3);
      assert.equal(diffs[1]!.messages.added, 1);
      assert.match(formatTurnContextDiff(diffs[1]!), /compacted/);

      assertTurnContext(reqs, 3, { role: "system", marker: "POLICY_KEEP_ME", count: 1 });
    },
  }));
  assert.equal(result.status, "passed");
});

test("5. Zero secret leakage across error messages, diff, formatted text, and serialized ProtocolCaseResult (B2)", async () => {
  const canarySystem = "CANARY_SYS_ALPHA_9182";
  const canaryMarker = "CANARY_MARKER_BETA_7364";
  const canaryCallId = "CANARY_CALL_GAMMA_5546";
  const canaryToolName = "CANARY_TOOL_DELTA_3728";

  const reqs = [
    makeReq(1, {
      model: "mock",
      messages: [
        { role: "system", content: `Config ${canarySystem}` },
        { role: "user", content: "start" },
      ],
      tools: [{ type: "function", function: { name: "base_tool" } }],
    }),
    makeReq(2, {
      model: "mock",
      messages: [
        { role: "system", content: `Config ${canarySystem}` },
        { role: "user", content: `Payload ${canaryMarker}` },
        {
          role: "assistant",
          content: null,
          tool_calls: [{ id: canaryCallId, type: "function", function: { name: canaryToolName, arguments: "{}" } }],
        },
        { role: "tool", tool_call_id: canaryCallId, name: canaryToolName, content: `Out ${canaryMarker}` },
      ],
      tools: [
        { type: "function", function: { name: "base_tool" } },
        { type: "function", function: { name: canaryToolName } },
      ],
    }),
  ];

  // Check diff & formatted text directly
  const diffs = diffLlmTurns(reqs);
  const diffBlob = `${JSON.stringify(diffs)}\n${formatTurnContextDiff(diffs[0]!)}`;
  for (const canary of [canarySystem, canaryMarker, canaryCallId, canaryToolName]) {
    assert.equal(diffBlob.includes(canary), false, `Canary leaked into diff output: ${canary}`);
  }

  // Check full ProtocolCaseResult serialization for marker, toolCallId, and toolName failures
  const cases = [
    { id: "TC-LEAK-MARKER", matcher: { role: "user" as const, marker: canaryMarker, count: 0 } },
    { id: "TC-LEAK-CALLID", matcher: { role: "tool" as const, toolCallId: canaryCallId, count: 0 } },
    { id: "TC-LEAK-TOOLNAME", matcher: { role: "assistant" as const, toolName: canaryToolName, count: 0 } },
  ];

  for (const c of cases) {
    const res = await runProtocolCase(defineProtocolCase({
      id: c.id,
      domain: "context",
      scenario: "redaction",
      title: "Zero secret leakage in serialized failure",
      run: async (ctx) => {
        await ctx.phase("P1: assert context", () => {
          assertTurnContext(reqs, 2, c.matcher);
        });
      },
    }));
    assert.equal(res.status, "failed");
    const serialized = JSON.stringify(res);
    for (const canary of [canarySystem, canaryMarker, canaryCallId, canaryToolName]) {
      assert.equal(serialized.includes(canary), false, `Canary ${canary} leaked in ${c.id}`);
    }
  }
});
