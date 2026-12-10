# SurfaceLoom `@surfaceloom/*@0.2.0-alpha.1` API Cheatsheet

## Package Import Map (Exact Exports)

- **`@surfaceloom/core`**
  - `defineCaseSpec(spec: CaseSpec): Readonly<CaseSpec>`
  - `defineFixture({ id, dependencies?, setup })`
  - Types: `CaseSpec`, `CaseClause`, `CaseSuite`, `SideEffectLevel`, `TestPlatform`, `DesktopPlatform`, `TraceValue`
- **`@surfaceloom/test`**
  - Case authoring & execution: `defineCaseV3`, `runCaseV3`, `RunCaseV3Error`, `defineEffect`, `defineExecutionPlan`
  - Agent assertions: `bindAgentRun`, `expectAgent`, `assertObservation`, `waitForObservation`, `assertObservationBounded`, `waitForObservationBounded`, `captureBoundedDiagnostic`
  - Desktop GUI serialization gates (**exported here, NOT from `@surfaceloom/native`**):
    - `acquireInteractiveSessionLease`, `releaseInteractiveSessionLease`
    - `acquireWindowsExecutionGuiGate`, `observeWindowsExecutionGuiGateQuarantine`, `recoverWindowsExecutionGuiGateQuarantine`
  - Types: `AgentObservationProvider`, `Observation`, `ObservationCompleteness`, `ObservationReadContext`, `ObservationReader`, `CompletenessRequirement`, `DomLocator`, `BrowserAction`, `AxLocator`, `AxAction`, `UiaLocator`, `UiaAction`, `ExecutionEffectPolicy`, `RunCaseV3Options`
- **`@surfaceloom/browser-playwright/v3`**
  - `createPlaywrightBrowserRunOptions(input)` — builds `RunCaseV3Options` for one owned Playwright browser surface (`defaultSurfaceId = "page"`). Requires explicit `effects` and `policy`.
  - `createPlaywrightBrowserSurfaceBackend({ hostId, executablePath?, channel?, arguments? })`
  - `playwrightBrowserSurfaceCapabilities` (`["browser.navigate", "browser.dom.inspect", "browser.dom.invoke"]`)
- **`@surfaceloom/native/macos`** & **`@surfaceloom/native/macos/v3`**
  - `/macos`: `MacOSNativeController`
  - `/macos/v3`: `createMacOSNativeSurfaceBackend` (requires `surfaceloom-macos-host` binary built from a SurfaceLoom repository clone via `./scripts/run-swift-tests.sh` and an interactive TCC Accessibility grant)
- **`@surfaceloom/native/windows`** & **`@surfaceloom/native/windows/v3`**
  - `/windows`: `WindowsNativeController`
  - `/windows/v3`: `createWindowsNativeSurfaceBackend` (requires `SurfaceLoom.WindowsHost`; note Windows TypeScript-to-UIA live conformance `SL-P3-060` is still pending)
- **`@surfaceloom/service`** & **`@surfaceloom/service/mcp`**
  - `@surfaceloom/service`: `AgentTestService`, `SurfaceLoomV3Executor`, `CommandExecutor`, `LocalGitWorkspaceProvider`
  - `@surfaceloom/service/mcp`: `createSurfaceLoomMcpServer`, `createSurfaceLoomMcpHandler`, `createSurfaceLoomMcpHttpServer`, `serveSurfaceLoomMcpStdio`
- **`@surfaceloom/llm-judge`**
  - `judge`, `createOpenAIResponsesJudgeProvider`, `createAnthropicJudgeProvider`, `createJudgeRouter`, `FakeJudgeProvider`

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
- `{ kind: "role", key: "main.heading", value: "heading" }` (**Warning:** `value` is the ARIA role name only, without an accessible `name` filter—do not pass button text like `"Deny"` as `value`!)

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
