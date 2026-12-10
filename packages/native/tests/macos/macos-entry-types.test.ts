import assert from "node:assert/strict";
import test from "node:test";

import type { ApplicationDesktopSession } from "../../src/desktop-session/index.js";
import type { MacOSCoreSession, MacOSDesktopSession } from "../../src/macos/index.js";

type Owned = MacOSDesktopSession<"owned">;
type Borrowed = MacOSDesktopSession<"borrowed">;
type Expected = ApplicationDesktopSession<"macos", MacOSCoreSession>;

const ownedAssignable: Owned extends Expected ? true : false = true;
const borrowedAssignable: Borrowed extends Expected ? true : false = true;

if (false) {
  const borrowed = null as unknown as Borrowed;
  // @ts-expect-error Borrowed sessions do not expose destructive lifecycle authority.
  void borrowed.lifecyclePort;
  const owned = null as unknown as Owned;
  void owned.lifecyclePort.terminate;
}

test("public macOS session types conform to the shared application desktop contract", () => {
  assert.equal(ownedAssignable, true);
  assert.equal(borrowedAssignable, true);
});
