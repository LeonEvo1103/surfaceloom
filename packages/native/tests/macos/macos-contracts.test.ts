import assert from "node:assert/strict";
import test from "node:test";

import { NativeClient } from "../../src/client/client.js";
import type { NativeCodecContext } from "../../src/client/codec.js";
import type { HostDescriptor, NativeWireMessage, WireRequest } from "../../src/contracts.js";
import { macOSActionCodec, macOSElementTupleCodec } from "../../src/macos/codecs.js";
import type { MacOSAxLocator } from "../../src/macos/contracts.js";
import { MacOSNativeError } from "../../src/macos/error.js";
import { MacOSDesktopSessionState } from "../../src/macos/session.js";
import { strictLocator } from "../../src/macos/validation.js";
import { validateWireMessage } from "../../src/schema.js";
import { FakeNativeTransport, ManualRuntime } from "../client/fake-transport.js";

const locator: MacOSAxLocator = { identifier: "fixture.field", role: "AXTextField" };

test("macOS locator codec rejects empty, multiline, extra-field, and hostile shapes", () => {
  assert.throws(() => strictLocator({}), /stable AX selector/u);
  assert.throws(() => strictLocator({ identifier: "" }), /non-empty single-line/u);
  assert.throws(() => strictLocator({ title: "line1\nline2" }), /single-line/u);
  assert.throws(() => strictLocator({ ...locator, extra: true } as never), /unknown fields/u);
  let traps = 0;
  const proxy = new Proxy(locator, { get: (target, key, receiver) => {
    traps += 1; return Reflect.get(target, key, receiver);
  } });
  assert.throws(() => strictLocator(proxy), /plain data/u);
  assert.equal(traps, 0);
});

test("macOS element and action codecs reject foreign handles and mismatched action receipts", () => {
  const codec = macOSElementTupleCodec({ hostInstanceId: "host", sessionId: "session" });
  const context: NativeCodecContext = { trackSession: (value) => value, trackHandle: (value) => value };
  assert.throws(() => codec.decode(element("foreign", "session") as never, context), /belong/u);
  const malformed = element("host", "session") as { snapshot: Record<string, unknown> };
  malformed.snapshot.extra = true;
  assert.throws(() => codec.decode(malformed as never, context), /unknown fields/u);
  const bound = macOSElementTupleCodec({ hostInstanceId: "host", sessionId: "session" },
    { hostInstanceId: "host", sessionId: "session", handleId: "requested" });
  assert.throws(() => bound.decode(element("host", "session") as never, context), /requested handle/u);
  assert.throws(() => macOSActionCodec("press").decode({ action: "setValue", completed: true }), /requested action/u);
});

test("an expired shared deadline after strict AX find sends zero action requests", async () => {
  const runtime = new ManualRuntime();
  let actions = 0;
  const transport = new FakeNativeTransport((message, current) => {
    if (message.type !== "request") return;
    if (message.call.name === "host.handshake") current.receive(success(message, host));
    else if (message.call.name === "element.find") {
      current.receive(success(message, element("host", "session")));
      runtime.nowValue = 10;
    } else if (message.call.name === "element.action") actions += 1;
  });
  const client = new NativeClient({ transport, runtime });
  await client.connect(100);
  const descriptor = client.trackSession({ hostInstanceId: "host", sessionId: "session", ownership: "owned",
    surface: "application", root: { hostInstanceId: "host", sessionId: "session", handleId: "root" } });
  const session = new MacOSDesktopSessionState(client, { descriptor, root: snapshot("AXApplication"),
    configuredProcessId: null, acquisitionReceipt: { operationId: "launch", outcome: "executed" } },
  ["ui.invoke"], runtime.now);
  await assert.rejects(session.invoke(locator, { timeoutMs: 5 }), (error: unknown) =>
    error instanceof MacOSNativeError && error.code === "deadline");
  assert.equal(actions, 0);
  await client.close();
});

const host: HostDescriptor = { hostInstanceId: "host", platform: "macos", backend: "ax",
  maxMessageBytes: 1_048_576, methods: [
    { name: "host.handshake", intent: "observe", scopeKinds: ["bootstrap"] },
    { name: "element.find", intent: "observe", scopeKinds: ["session", "handle"] },
    { name: "element.action", intent: "mutate", scopeKinds: ["handle"] },
  ] };

function success(request: WireRequest, result: unknown): NativeWireMessage {
  return validateWireMessage({ protocol: "surfaceloom.native", version: "1.0", type: "response",
    id: request.id, ok: true, result,
    operation: request.call.intent === "observe" ? null
      : { operationId: request.call.operationId, outcome: "executed" } });
}
function element(hostInstanceId: string, sessionId: string): unknown {
  return { handle: { hostInstanceId, sessionId, handleId: "field" }, snapshot: snapshot("AXTextField") };
}
function snapshot(role: string): MacOSElementSnapshotRecord {
  return { identifier: role === "AXApplication" ? null : "fixture.field", role, title: "Name",
    value: "value", enabled: true, focused: false, processId: 42, supportedActions: ["press", "setValue"] };
}
type MacOSElementSnapshotRecord = {
  identifier: string | null; role: string; title: string | null; value: string | null;
  enabled: boolean; focused: boolean; processId: number; supportedActions: string[];
};
