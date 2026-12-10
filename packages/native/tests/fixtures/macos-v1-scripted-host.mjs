import { spawn } from "node:child_process";
import { appendFileSync } from "node:fs";

const mode = process.argv[2] ?? "ok";
const marker = process.argv[3];
if (mode === "startup-marker" && marker !== undefined) appendFileSync(marker, "started\n");
if (mode === "inherited-stdio") {
  spawn(process.execPath, ["-e", "setTimeout(() => {}, 500)"], {
    stdio: ["ignore", process.stdout, process.stderr],
  }).unref();
}
const methods = [
  ["host.handshake", "observe", ["bootstrap"]],
  ["host.doctor", "observe", ["host"]],
  ["capabilities.get", "observe", ["host"]],
  ["session.launch", "lifecycle", ["host"]],
  ["session.attach", "lifecycle", ["host"]],
  ["session.release", "lifecycle", ["session"]],
  ["session.terminate", "lifecycle", ["session"]],
  ["element.find", "observe", ["session", "handle"]],
  ["element.get", "observe", ["handle"]],
  ["element.action", "mutate", ["handle"]],
].map(([name, intent, scopeKinds]) => ({ name, intent, scopeKinds }));
const hostInstanceId = "macos-scripted-host";
const sessionId = "macos-scripted-session";
const rootHandleId = "root-handle";
const elementHandleId = "field-handle";
let pending = "";
let active = true;

process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  pending += chunk;
  let newline;
  while ((newline = pending.indexOf("\n")) >= 0) {
    const line = pending.slice(0, newline).replace(/\r$/u, "");
    pending = pending.slice(newline + 1);
    if (line.length === 0) continue;
    const request = JSON.parse(line);
    if (request.type === "cancel") continue;
    handle(request);
  }
});

function handle(request) {
  const name = request.call.name;
  if (name === "host.handshake") {
    const descriptor = {
      hostInstanceId,
      platform: mode === "wrong-platform" ? "windows" : "macos",
      backend: "ax",
      methods: mode === "missing-action" ? methods.filter((item) => item.name !== "element.action") : methods,
      maxMessageBytes: 1048576,
    };
    return success(request, descriptor, null);
  }
  if (name === "capabilities.get") {
    return success(request, {
      protocolVersion: "1.0",
      platform: "macos",
      architecture: "arm64",
      host: {
        hostInstanceId: mode === "mismatched-host-id" ? "foreign-host" : hostInstanceId,
        processId: process.pid,
        executableName: "macos-scripted-host",
        bundleIdentifier: null,
      },
      accessibilityTrusted: true,
      capabilities: [
        "macos.session.ownedLaunch", "macos.session.borrowedAttach",
        "macos.ax.strictFind", "macos.ax.press", "macos.ax.setValue", "macos.ax.focus",
      ],
    }, null);
  }
  if (name === "session.launch" || name === "session.attach") {
    active = true;
    const respond = () => success(request, {
      hostInstanceId,
      sessionId,
      ownership: name === "session.launch" ? "owned" : "borrowed",
      surface: "application",
      root: { hostInstanceId, sessionId, handleId: rootHandleId },
    }, receipt(request));
    if (mode === "late-acquisition") return setTimeout(respond, 30);
    return respond();
  }
  if (!active) return failure(request, "session_not_found", "notFound", "Session is inactive.");
  if (name === "element.get") {
    return success(request, element(mode === "wrong-get-handle" ? "foreign-handle" : request.call.scope.handleId,
      request.call.scope.handleId === rootHandleId ? "AXApplication" : "AXTextField"), null);
  }
  if (name === "element.find") {
    const locator = request.call.payload.locator;
    if (!strictLocator(locator)) return failure(request, "invalid_request", "invalidRequest", "Locator is not strict.");
    if (mode === "ambiguous-find") {
      return failure(request, "element_ambiguous", "conflict", "Locator matched multiple AX elements.");
    }
    if (mode === "slow-find") {
      return setTimeout(() => success(request, element(elementHandleId, "AXTextField"), null), 30);
    }
    return success(request, element(elementHandleId, "AXTextField"), null);
  }
  if (name === "element.action") {
    if (marker !== undefined) appendFileSync(marker, "element.action\n");
    const expected = request.call.payload.expectedTarget;
    const action = request.call.payload.action;
    if (request.call.scope.handleId !== elementHandleId || expected?.rootElementId !== rootHandleId
        || expected?.processId !== 4242 || !strictLocator(expected?.locator)) {
      return failure(request, "action_target_changed", "conflict", "Expected target mismatch.");
    }
    if (mode === "unknown-action") {
      return failure(request, "deadline_exceeded", "deadline", "Scripted post-submit timeout.", "unknown");
    }
    const body = { action, completed: true };
    if (mode === "slow-action") return setTimeout(() => success(request, body, receipt(request)), 30);
    return success(request, body, receipt(request));
  }
  if (name === "session.terminate") {
    if (marker !== undefined) appendFileSync(marker, `${name}\n`);
    if (mode === "unknown-end") {
      return failure(request, "deadline_exceeded", "deadline", "Scripted end outcome is unknown.", "unknown");
    }
    active = false;
    return success(request, {
      sessionId: mode === "bad-end-proof" ? "wrong-session" : sessionId,
      processId: mode === "bad-end-pid" ? 9999 : 4242,
      stopped: mode !== "bad-end-stopped",
    }, receipt(request));
  }
  if (name === "session.release") {
    active = false;
    return success(request, { released: true, sessionId }, receipt(request));
  }
  return failure(request, "method_not_found", "unsupported", "Unknown scripted method.");
}

function element(handleId, role) {
  return {
    handle: { hostInstanceId, sessionId, handleId },
    snapshot: {
      identifier: role === "AXApplication" ? null : "fixture.name",
      role,
      title: role === "AXApplication" ? "Fixture App" : "Name",
      value: role === "AXTextField" ? "value" : null,
      enabled: true,
      focused: false,
      processId: mode === "wrong-pid" ? 9999 : 4242,
      supportedActions: role === "AXTextField" ? ["focus", "press", "setValue"] : [],
    },
  };
}

function strictLocator(locator) {
  if (locator === null || typeof locator !== "object" || locator.backend !== "ax") return false;
  return Boolean(locator.identifier || locator.role || locator.title);
}

function receipt(request, outcome = "executed") {
  return { operationId: request.call.operationId, outcome };
}
function envelope(request, body) {
  process.stdout.write(`${JSON.stringify({
    protocol: "surfaceloom.native",
    version: mode === "wrong-version" ? "9.9" : "1.0",
    type: "response",
    id: request.id,
    ...body,
  })}\n`);
}
function success(request, result, operation) { envelope(request, { ok: true, result, operation }); }
function failure(request, code, category, message, outcome = "notExecuted") {
  envelope(request, {
    ok: false,
    error: {
      code,
      category,
      message,
      retry: request.call.intent !== "observe" && outcome === "notExecuted" ? "safe" : "never",
    },
    operation: request.call.intent === "observe" ? null : receipt(request, outcome),
  });
}
