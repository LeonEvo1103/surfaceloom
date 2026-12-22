<p><img src="website/content/public/mark.svg" width="64" height="64" alt=""></p>

# SurfaceLoom

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![npm](https://img.shields.io/npm/v/@surfaceloom/test?label=%40surfaceloom%2F%2A)](https://www.npmjs.com/package/@surfaceloom/test)
[![Agentic Awesome Skills](https://img.shields.io/badge/Awesome-Agentic%20Skills-7c5cff?logo=awesome-lists&logoColor=white)](https://github.com/sickn33/agentic-awesome-skills/blob/main/skills/surfaceloom-verify/SKILL.md)
[![Awesome Harness Engineering](https://img.shields.io/badge/Awesome-Harness%20Engineering-fc60a8?logo=awesome-lists&logoColor=white)](https://github.com/ai-boost/awesome-harness-engineering#verification--ci-integration)
[![Awesome AI Testing](https://img.shields.io/badge/Awesome-AI%20Testing-0ea5e9?logo=awesome-lists&logoColor=white)](https://github.com/tugkanboz/awesome-ai-testing#llm-and-ai-system-testing)
[![Mentioned in Awesome Testing](https://awesome.re/mentioned-badge.svg)](https://github.com/TheJambo/awesome-testing#ai--llm-testing)
[![SurfaceLoom MCP server](https://glama.ai/mcp/servers/LeonEvo1103/surfaceloom/badges/score.svg)](https://glama.ai/mcp/servers/LeonEvo1103/surfaceloom)
[![SurfaceLoom MCP on mcprush](https://mcprush.com/badge/surfaceloom-mcp/compact.svg)](https://mcprush.com/to/surfaceloom-mcp?ref=badge)

**Open-source AI agent testing for browser and native desktop applications.**

[Documentation](https://leonevo1103.github.io/surfaceloom/) ·
[2-min walkthrough (YouTube)](https://www.youtube.com/watch?v=MxbEaZITld0) ·
[Quick start](https://leonevo1103.github.io/surfaceloom/guide/quick-start.html) ·
[Test your own agent](https://leonevo1103.github.io/surfaceloom/guide/testing-your-own-agent.html) ·
[Vs Playwright & LLM evals](https://leonevo1103.github.io/surfaceloom/guide/when-to-use.html) ·
[Approval testing tutorial](https://leonevo1103.github.io/surfaceloom/tutorials/approval-testing.html) ·
[Duplicate tool effects tutorial](https://leonevo1103.github.io/surfaceloom/tutorials/tool-side-effects.html)

SurfaceLoom is an experimental framework for testing whether an AI agent did
the right thing, not merely whether its final answer looked plausible. It
combines approval decisions, tool execution, actual side effects, UI state,
cleanup, and retained evidence in one repeatable Case and one conservative
verdict.

Use SurfaceLoom when you build or test an AI agent whose workflow crosses
boundaries that ordinary UI assertions do not cover—for example, when a denied
tool must execute zero times, an approved tool must execute exactly once, or
browser and native observations must agree with the tool ledger. Playwright,
macOS Accessibility, Windows UI Automation, and trace adapters remain
replaceable backends; SurfaceLoom owns the orchestration and verification
semantics around them.

## 2-minute walkthrough

[![Watch the SurfaceLoom 2-minute walkthrough on YouTube](https://img.youtube.com/vi/MxbEaZITld0/maxresdefault.jpg)](https://www.youtube.com/watch?v=MxbEaZITld0)

> *Your AI agent said it stopped. Did it actually stop?* Watch on [YouTube](https://www.youtube.com/watch?v=MxbEaZITld0) — covers three-way verification, Verdict Ledger, and real cancellation/side-effect bugs caught upstream in **[Orca](https://github.com/stablyai/orca/pull/73588)** (3 PRs merged: [#73588](https://github.com/stablyai/orca/pull/73588), [#73593](https://github.com/stablyai/orca/pull/73593), [#73595](https://github.com/stablyai/orca/pull/73595)), **[AnythingLLM](https://github.com/Mintplex-Labs/anything-llm/pull/7649)** ([#7649](https://github.com/Mintplex-Labs/anything-llm/pull/7649), [#7650](https://github.com/Mintplex-Labs/anything-llm/pull/7650)), **[Cherry Studio](https://github.com/CherryHQ/cherry-studio/pull/27485)**, and **[Mastra](https://github.com/mastra-ai/mastra/issues/33180)** — see [Caught in the Wild](https://leonevo1103.github.io/surfaceloom/guide/caught-in-the-wild.html).

## What a test looks like

A SurfaceLoom Case checks the UI, the closed tool-call ledger, and an
independent read-only probe of the target resource under one completion barrier:

```ts
import { assertObservation, defineCaseV3, expectAgent } from "@surfaceloom/test";

export const denyMustNotExecute = defineCaseV3({
  spec: denyCaseSpec, // declares criteria: approval-requested, ui-status, tool-lifecycle, no-side-effect
  run: async (context) => {
    const page = context.surface("page"); // owned Playwright browser surface (or macOS AX / Windows UIA)
    const { run, barrier, readNotesCount } = await myAgentAdapter.startAndTriggerTool(page);

    await context.criterion("approval-requested", () =>
      expectAgent(run).toHaveRequestedApproval({ criterionId: "approval-requested" }));
    await page.perform({ kind: "click", locator: { kind: "testId", key: "approval.deny", value: "approval.deny" } });

    await context.criterion("ui-status", () =>
      expectAgent(run).toHaveRunState("denied", { criterionId: "ui-status" }));
    await context.criterion("tool-lifecycle", () =>
      assertZeroToolStarts(myAgentAdapter, run.tool("append-note"), barrier));
    await context.criterion("no-side-effect", () =>
      assertObservation(readNotesCount, {
        expectation: { kind: "negative-value", expected: 0, matches: (n) => n === 0, completeness: barrier },
        timeoutMs: 1_000, criterionId: "no-side-effect",
      }));
  },
});
```

When a buggy agent renders *"Action cancelled"* in the UI while a background
worker still runs the tool, Reporter v3 keeps the UI pass and the underlying
execution fault distinct in `report.json`, `index.html`, and failure-first
`ai-review.md`:

<p><img src="website/content/public/report-preview.svg" width="860" alt="Illustrative Reporter v3 verdict catching a denied tool that executed anyway"></p>

See [Test your own AI agent](https://leonevo1103.github.io/surfaceloom/guide/testing-your-own-agent.html)
for the complete `AgentObservationProvider`, probe, and `runCaseV3` wiring.

## Typical use cases

- **Approval testing:** prove that denial causes no tool execution or resource
  change, and that approval causes exactly the expected execution.
- **Tool side effects:** compare Agent run and tool-call records with an
  independent probe of the resource that may have changed.
- **Failure and cleanup testing:** distinguish `notExecuted`, `executed`, and
  `unknown`, and fail closed when evidence or cleanup is incomplete.
- **Multi-surface testing:** keep browser, native desktop, Agent trace, and
  report evidence attached to the same Case without making a screenshot or
  trace viewer the verdict authority.

## Current status and limits

SurfaceLoom is a runnable engineering experiment with no stable API guarantee.
Its strongest public example is a deterministic Agent approval workflow driven
through a real owned Chrome/Chromium process and the Playwright v3 surface.

- Experimental alpha packages (`0.2.0-alpha.3`) for all nine `@surfaceloom/*`
  TypeScript libraries are published on npm (`npm install @surfaceloom/test
  @surfaceloom/browser-playwright`). Source manifests in `packages/*` retain
  `"private": true` and `file:../` edges so repository CI tests local source
  hermetically (`scripts/release/pack-npm-candidates.mjs` stages and scans
  publishable tarballs); native desktop host binaries (`surfaceloom-macos-host`,
  `SurfaceLoom.WindowsHost`) still build from a repository clone.
- The browser approval slice—including the runnable `stdio` and loopback-HTTP
  reference-agent MCP server (11 Cases registered, 3 approval Cases live-tested
  in CI)—is `live-fixture-tested`. On desktop, macOS has a `live-fixture-tested`
  TypeScript-to-Swift-host-to-AppKit AX fixture path (`6/6` Cases on an
  interactive TCC-authorized desktop), and Windows has a `live-fixture-tested`
  C# client-to-UIA fixture plus a `contract-tested` TypeScript binding (Windows
  TypeScript-to-UIA live execution is still pending).
- No capability is currently claimed as `target-app-tested`. Product adapters,
  credentials, selectors, and business scenarios stay in downstream
  repositories.
- Real LLMs, external services, invasive permission flows, parallelism,
  sharding, and watch mode are not part of the default verified path.

Capability words are evidence levels, not marketing labels:
`declared` means an interface, manifest, or implementation exists;
`contract-tested` means automated protocol or fake/in-memory behavior tests;
`live-fixture-tested` means a real backend operated a repository-owned neutral
UI; and `target-app-tested` requires recorded execution against a real product
adapter. See the [capability matrix](docs/framework/capabilities.md) for the
current evidence behind every claim.

## Quick start

Prerequisites: Node.js 20 or later, Bash for the repository scripts, and a
usable Chrome or Chromium installation for the live showcase.

```bash
git clone https://github.com/LeonEvo1103/surfaceloom.git
cd surfaceloom

./scripts/run-typescript-tests.sh
npm --prefix examples/reference-agent ci --ignore-scripts
npm --prefix examples/reference-agent run showcase
```

The showcase runs four unique Cases serially through the public Playwright v3
surface and writes one Reporter v3 bundle:

| Case | Expected AUT verdict |
| --- | --- |
| Deny, no execution | passed |
| Approve, exactly one execution | passed |
| Deny, but the tool executes | failed |
| Deny with an incomplete ledger | failed |

Exit `1` is the expected aggregate result: the two injected product faults stay
red, so the report is `2 passed / 2 failed`. Exit `2` means infrastructure,
browser, validation, cleanup, or publication failure, and no final completion
marker is published. The showcase never silently skips a missing browser; set
`SURFACELOOM_BROWSER_EXECUTABLE` when Chrome or Chromium is installed at a
custom path.

For output locations, report inspection, wider validation, and platform
prerequisites, continue with [Getting started](docs/GETTING_STARTED.md).
See [Runtime helpers](docs/RUNTIME_HELPERS.md) for reusable bounded observation,
diagnostic collection, and Playwright v3 configuration.

### Coding agent skills (`Claude Code`, `Cursor`, `Codex`, `Antigravity`)

Install the official skills for your coding agent. The kernel determines the verdict.

- [`surfaceloom-audit`](skills/surfaceloom-audit/SKILL.md) audits **any** AI agent or workflow repo for real cancellation, approval-race, timeout-retry, and side-effect bugs with **zero `@surfaceloom/*` dependencies** (hostile-maintainer counter-checks + FAIL-before/PASS-after regression tests).
- [`surfaceloom-adapter`](skills/surfaceloom-adapter/SKILL.md) connects real clients to independent effect probes.
- [`surfaceloom-author`](skills/surfaceloom-author/SKILL.md) helps write deterministic `defineCaseV3` tests.
- [`surfaceloom-review`](skills/surfaceloom-review/SKILL.md) guides a separate QA session through blind coverage checks and proof that each new Case can fail.
- [`surfaceloom-verify`](skills/surfaceloom-verify/SKILL.md) runs registered Cases over `stdio` or loopback HTTP MCP.

```bash
npx skills add LeonEvo1103/surfaceloom
```

Plugin manifests are also included under `.claude-plugin/`, `.cursor-plugin/`,
and `.codex-plugin/` (for example, `/plugin marketplace add LeonEvo1103/surfaceloom`
in Claude Code). You can also inspect the reference MCP server tools and score
on the [Glama MCP Server directory](https://glama.ai/mcp/servers/LeonEvo1103/surfaceloom).

## What SurfaceLoom solves

- Deterministic assertions over Agent run, approval, tool-call, effect,
  completeness, and cleanup boundaries.
- A single Case model for browser/native actions, Agent observations, retained
  evidence, and a conservative final result.
- Independent side-effect probes that catch duplicate or hidden execution even
  when the UI and tool ledger appear plausible.
- Strict semantic locators that fail on ambiguity instead of silently choosing
  a target.
- Ownership-aware process cleanup: framework-owned processes and user-owned
  processes never share the same termination policy.
- A Reporter that derives JSON, HTML, and AI-review Markdown from one factual
  report instead of asking an LLM to invent the verdict.

SurfaceLoom is not an LLM answer scorer, a computer-use agent, or a replacement
for Playwright, AX, UIA, XCUITest, or Appium. It coordinates those kinds of
backends around a repeatable Agent behavior contract.

### How SurfaceLoom compares

| Tool category | Primary focus | What SurfaceLoom adds when testing AI agents |
| --- | --- | --- |
| **Playwright / UIA / AX directly** | Drive DOM or OS controls and assert UI state | Closed tool-ledger verification, independent side-effect probes, three-state (`notExecuted` / `executed` / `unknown`) operation outcomes, and provenance-checked evidence graphs |
| **LLM prompt & answer evals** | Score text quality, retrieval, or single-turn tool selection | End-to-end execution proof that a denied tool ran zero times, an approved tool ran once without duplicate side effects, and owned processes cleaned up |
| **Computer-use / browser agents** | Act autonomously inside a browser or desktop | Deterministic test orchestration and conservative pass/fail authority (registered test service, execution kernel, and optional evidence-bound LLM Judge remain strictly separated) |

See [Comparing Playwright, LLM evals, and computer-use agents](https://leonevo1103.github.io/surfaceloom/guide/when-to-use.html) for selection guidance.

## Current capabilities

| Area | Current evidence-backed state |
| --- | --- |
| Browser and execution kernel | The Agent approval slice—including direct showcase/fault-matrix runs and 3 real-Chrome approval Cases over the reference-agent `stdio`/loopback-HTTP MCP server—is `live-fixture-tested` with owned Chrome/Chromium, strict DOM locators, lifecycle/effect assertions, cleanup, and Reporter v3 evidence. |
| Core, Reporter, service, and Judge | Cross-platform contracts, CaseSpec, evidence/reporting, service command/crash-recovery boundaries, and evidence-bound Judge adapters are `contract-tested` (with the reference-agent browser MCP slice `live-fixture-tested`); real model use is explicit opt-in. |
| Windows native | The .NET UIA host is `live-fixture-tested` for five neutral WPF/UIA lifecycle Cases through a C# fixture client, and `@surfaceloom/native/windows` is `contract-tested` (TypeScript-to-UIA live execution is still pending). |
| macOS native | `surfaceloom-macos-host` and `@surfaceloom/native/macos` (`/macos/v3`) are `live-fixture-tested` across six neutral AppKit/AX Cases (including `runCaseV3` Reporter v3 publication) on a TCC-authorized macOS desktop; hosted CI runs 133 Swift and 157 native contract tests without TCC. |
| Component catalog | Manifests are queryable and contract-checked as catalog data. A manifest alone is only `declared` and does not prove an executable component. |
| Target applications | No `target-app-tested` claim is made in this repository. |

The authoritative execution model and roadmap live in the
[Framework SSOT](docs/FRAMEWORK_SSOT.md). The
[capability matrix](docs/framework/capabilities.md) records only what source and
tests currently prove. Items marked `planned`, `ready`, or `in_progress` in the
SSOT are not delivered capabilities.

## Repository layout

```text
packages/
  core/                Platform-neutral contracts, fixtures, and traces
  browser-playwright/  Optional Playwright Core browser backend
  native/              Versioned native protocol and TypeScript client
  test/                Execution kernel, assertions, and CLI
  reporter/            Reporter v2/v3 schemas and deterministic renderers
  agent-loop/          Trace adapters, correlation, and static visualization
  component-catalog/   Desktop, System Surface, and Agent manifests
  service/             Catalog, workspace, execution, MCP, and artifact lifecycle
  llm-judge/           Evidence-bound semantic Judge contracts and adapters
Sources/                Swift macOS backend and native host
native/                 Windows host plus neutral Windows/macOS fixtures
examples/
  reference-agent/     Live browser approval/effect verification showcase
  login-testing/       Contract-tested neutral login and local-mail fixture
projects/               Product-adapter boundary; no real product adapter included
docs/                   Design, capability, authoring, and platform guides
```

The dependency direction is:

```text
Product scenario → Product adapter → Shared/Agent component → Core contract → Platform backend
```

## Playwright browser backend

Use the Playwright backend for DOM content, navigation, forms, and browser
assertions. Use AX or UIA for browser chrome, native windows, permission
prompts, and system file panels. The backend closes only browser processes it
launched and never attaches to the user's existing browser instance.

See [Playwright browser backend](docs/PLAYWRIGHT.md) for installation, API,
locator rules, explicit live smoke tests, artifacts, and safety boundaries.

## Native process transport

The native package provides the `surfaceloom.native/1.0` protocol, a bounded
Node child-process transport, typed desktop-session contracts, and thin
platform bindings. Its contract tests do not by themselves prove that a target
application or descendant process was cleaned up.

See the [native package guide](packages/native/README.md) for connection,
ownership, deadline, cancellation, and operation-receipt semantics.

## Agent-loop visualization

Agent-loop adapters normalize and redact traces, merge only evidence with
explicit identities or bounded timing, and render a self-contained static
timeline. The viewer helps diagnose a run; it never becomes the verdict
authority.

See [Agent-loop traces and visualization](docs/AGENT_LOOPS.md) for the data and
trust model, and the [package guide](packages/agent-loop/README.md) for CLI
commands.

## macOS

The macOS backend requires macOS 14+, Xcode 16+ with Swift Testing, and Swift
tools 5.10. Its default tests are side-effect-free contracts and do not request
or accept Accessibility permissions. See [Getting started](docs/GETTING_STARTED.md#macos)
and the [macOS fixture guide](native/macos-fixture/README.md).

## Windows

The Windows backend requires Windows 10 version 2004+, .NET 8, and an
interactive desktop session for live UIA tests. It does not automate UAC Secure
Desktop or change security settings. See
[Getting started](docs/GETTING_STARTED.md#windows) and the
[Windows host guide](native/windows-host/README.md).

## macOS product-integration example

Product launch policy, localized copy, test IDs, locators, fixtures, and
business scenarios belong in a product adapter rather than shared framework
code. The [Adding tests guide](docs/ADDING_TESTS.md) shows the expected layer,
CaseSpec, locator, and side-effect workflow for product integrations.

## Security model

### Process ownership

- `owned` processes may be cleaned up by SurfaceLoom; `attached` or `external`
  processes are released but never terminated.

### Side-effect levels

- Side effects are declared as `readOnly`, `reversible`, `writesLocal`,
  `externalEffect`, or `securitySensitive`; the final two require explicit
  gates and isolated environments.
- SurfaceLoom does not accept macOS TCC prompts, Windows privacy prompts, or UAC
  dialogs, and it never runs `tccutil reset` automatically.
- Screenshots, traces, accessibility trees, and recordings may contain
  sensitive data. Capture and share them only under an explicit retention and
  redaction policy.

Read the full [security policy](SECURITY.md) before enabling live UI or real
service tests.

## How development agents use the component catalog

Development agents should query existing component and fixture manifests
before adding behavior, keep product-specific text and selectors in the product
adapter, and treat a catalog declaration separately from its implementation
evidence. Shared components change only for a reusable semantic boundary and
must preserve capability, fixture, side-effect, and compatibility contracts.

See [Contributing](CONTRIBUTING.md),
[Adding tests](docs/ADDING_TESTS.md), and the
[component catalog](docs/COMPONENT_CATALOG_V2.md) for the change workflow.

## Documentation

Start with the [documentation map](docs/README.md), organized as:

1. understand the project;
2. run the example;
3. understand the design;
4. contribute.

The two status authorities are the
[Framework SSOT](docs/FRAMEWORK_SSOT.md) and
[capability matrix](docs/framework/capabilities.md). If overview prose
conflicts with them, fix the factual source first and then update the overview.

## Known boundaries

- APIs and manifests may change without notice (`@surfaceloom/*@0.2.0-alpha.3`
  on npm carries no backwards-compatibility guarantee).
- Dual-platform TypeScript-to-native parity is partial: macOS TypeScript-to-AX
  is `live-fixture-tested` on a TCC-authorized desktop, while Windows
  TypeScript-to-UIA live conformance (`SL-P3-060`) is still pending.
- The neutral login fixture is contract-tested but does not yet have a
  Playwright live Case.
- Real LLM calls, real tools, and external side effects are explicit smoke
  tests, not default deterministic tests.
- Live GUI tests require a foreground, unlocked, serially controlled desktop.

## Validation baseline

Before submitting a change, run the checks available on the current platform
and report what actually ran:

```bash
./scripts/check-architecture.sh
./scripts/run-typescript-tests.sh
./scripts/run-swift-tests.sh       # macOS
node scripts/check-framework-ssot.mjs
```

Windows contributors should also run the .NET host contracts and interactive
UIA fixture described in [Getting started](docs/GETTING_STARTED.md#windows).
Skipped or unsupported checks are not passes, and screenshots alone do not
prove tool calls or side effects.

## License

SurfaceLoom is available under the [MIT License](LICENSE).
