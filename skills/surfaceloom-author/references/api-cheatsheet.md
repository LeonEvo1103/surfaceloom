# SurfaceLoom `@surfaceloom/*@0.2.0-alpha.3` API Cheatsheet

## Package Import Map (Exact Exports)

- **`@surfaceloom/core`**
  - `defineCaseSpec`, `defineFixture`
  - Types: `CaseSpec`, `CaseClause`, `CaseSuite`, `SideEffectLevel`, `TestPlatform`, `DesktopPlatform`, `TraceValue`
- **`@surfaceloom/test`**
  - Case authoring & execution: `defineCaseV3`, `runCaseV3`, `RunCaseV3Error`, `defineEffect`, `defineExecutionPlan`
  - Browser and chat helpers: `browserEffects`, `expectReply`
  - Agent assertions: `bindAgentRun`, `expectAgent`, `assertObservation`, `waitForObservation`, `assertObservationBounded`, `waitForObservationBounded`, `captureBoundedDiagnostic`
  - Desktop GUI serialization gates: `acquireInteractiveSessionLease`, `releaseInteractiveSessionLease`
  - Windows gates: `acquireWindowsExecutionGuiGate`, `observeWindowsExecutionGuiGateQuarantine`, `recoverWindowsExecutionGuiGateQuarantine`
  - Types: `ReplySnapshot`, `BoundedObservationReader`, `AgentObservationProvider`, `BrowserSurfaceAuthor`, `Observation`, `ObservationCompleteness`, `ObservationReadContext`, `ObservationReader`, `CompletenessRequirement`, `DomLocator`, `BrowserAction`, `AxLocator`, `AxAction`, `UiaLocator`, `UiaAction`, `ExecutionEffectPolicy`, `RunCaseV3Options`
- **`@surfaceloom/browser-playwright/v3`**
  - `createPlaywrightBrowserRunOptions`, `createPlaywrightBrowserSurfaceBackend`, `playwrightBrowserSurfaceCapabilities`
- **`@surfaceloom/native/macos`**
  - `MacOSNativeController`
- **`@surfaceloom/native/macos/v3`**
  - `createMacOSNativeSurfaceBackend`
- **`@surfaceloom/native/windows`**
  - `WindowsNativeController`
- **`@surfaceloom/native/windows/v3`**
  - `createWindowsNativeSurfaceBackend`
- **`@surfaceloom/service`**
  - `AgentTestService`, `SurfaceLoomV3Executor`, `CommandExecutor`, `LocalGitWorkspaceProvider`
- **`@surfaceloom/service/cli`**
  - `runSurfaceLoomMcpCli`, `createDefaultService`
- **`@surfaceloom/service/mcp`**
  - `createSurfaceLoomMcpServer`, `createSurfaceLoomMcpHandler`, `listenSurfaceLoomMcp`, `serveSurfaceLoomMcpStdio`
- **`@surfaceloom/llm-judge`**
  - `judge`, `createOpenAICompatibleJudgeProvider`, `createAnthropicJudgeProvider`, `createJudgeRouter`, `FakeJudgeProvider`

The browser run-options factory requires explicit `effects` and `policy` (default surface ID: `page`). Desktop GUI gates come from `@surfaceloom/test`. Native backends require locally built hosts: `surfaceloom-macos-host` (via `./scripts/run-swift-tests.sh`, with interactive TCC Accessibility permission) or `SurfaceLoom.WindowsHost`. Windows TypeScript-to-UIA live conformance `SL-P3-060` remains pending.

## v3 Browser Actions & `DomLocator` Trap

`context.surface("page")` (when `surface.kind === "browser"`) supports `page.perform(action)`:
- `{ kind: "navigate", url: "http://127.0.0.1:3000/chat" }`
- `{ kind: "waitVisible", locator }`
- `{ kind: "click", locator }` (requires **exactly 1** matched DOM node; `0` throws `targetNotFound`, `>1` throws `ambiguousTarget`)
- `{ kind: "fill", locator, value: "text" }` (requires **exactly 1** matched DOM node)
- `{ kind: "readText", locator }` → returns runtime `string` (typed as `Promise<unknown>` on `perform()`; narrow or wrap with `String(...)`)

Valid v3 `DomLocator` shapes:
- `{ kind: "testId", key: "approval.deny", value: "approval.deny" }` (**Preferred** — `page.getByTestId(value)`)
- `{ kind: "label", key: "email.input", value: "Recipient" }` (exact label match)
- `{ kind: "text", key: "deny.btn", value: "Deny" }` (exact text match)
- `{ kind: "css", key: "deny.css", value: "button[data-action='deny']" }`
- `{ kind: "role", key: "deny.btn", value: "button", name: "Deny", exact: true }` uses an ARIA role with optional accessible name and exact matching.

Set `browser.context` in the Playwright preset for `locale` and `viewport`. These settings stay outside the Case.

## Browser v3 Standard Effects & Policy Grants

Every `page.perform(...)` dispatches an effect checked by `ExecutionPolicyGate`. Include the effects your Case uses:

| Action | `resource` | `operation` | `boundary` | `recovery` | Grant needs `allowUnknownRecovery: true`? |
| --- | --- | --- | --- | --- | --- |
| Surface acquire/launch | `browser.session` | `execute` | `local` | `unknown` | Yes |
| `navigate` | `browser.navigate` | `write` | `external` | `unknown` | Yes |
| `click` | `browser.click` | `write` | `local` | `unknown` | Yes |
| `fill` | `browser.fill` | `write` | `local` | `unknown` | Yes |
| `waitVisible` | `browser.waitVisible` | `read` | `local` | `notNeeded` | No |
| `readText` | `browser.readText` | `read` | `local` | `notNeeded` | No |
