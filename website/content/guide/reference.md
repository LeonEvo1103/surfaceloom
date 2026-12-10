---
title: API and Architecture Reference
description: Find SurfaceLoom's execution contracts, Playwright backend, native platform guides, reporting schema, runtime helpers, and contribution documentation.
---

# API and architecture reference

Start with the English architecture and concept guides on this site, then follow the source links below into the repository's package contracts and implementation manuals (several deep-dive design documents in `docs/` are maintained in Chinese).

## Architecture and concept guides (English)

- [Connect your own AI agent to SurfaceLoom](./testing-your-own-agent) — Implement `AgentObservationProvider`, an independent resource probe, `defineCaseV3`, and `runCaseV3` for your own agent.
- [Comparing Playwright, LLM evals, and computer-use agents](./when-to-use) — When ordinary browser assertions are enough and when you need closed tool-ledger and side-effect verification.
- [Case specifications, verdicts, and Reporter v3 bundles](./case-spec-and-reporting) — `CaseSpec` structure, `notExecuted` / `executed` / `unknown` outcomes, `EvidenceContext` provenance graphs (`attachedTo` exempt from cycle checks), and `complete.json` verification.
- [Local task service, MCP server, and evidence-bound LLM Judge](./mcp-and-llm-judge) — Detached Git workspace snapshots, `stdio` and loopback `/mcp` tools, and opt-in structured semantic judgment.
- [Windows UI Automation and macOS Accessibility architecture](./native-desktop) — `surfaceloom.native/1.0` stdio protocol, `owned` vs `borrowed` process cleanup, and current native verification limits.
- [Bound agent test waits and diagnostics](./runtime-helpers) — Read-only polling (`waitForObservationBounded`), bounded diagnostics, and `createPlaywrightBrowserRunOptions`.
- [Supported platforms and verification limits](./capabilities) — Definitions of `declared`, `contract-tested`, `live-fixture-tested`, and `target-app-tested`.

## Execution and evidence

- [Framework SSOT and roadmap](https://github.com/LeonEvo1103/surfaceloom/blob/main/docs/FRAMEWORK_SSOT.md)
- [Capability matrix and supporting evidence](https://github.com/LeonEvo1103/surfaceloom/blob/main/docs/framework/capabilities.md)
- [Case specifications](https://github.com/LeonEvo1103/surfaceloom/blob/main/docs/CASE_SPEC.md)
- [Test execution package](https://github.com/LeonEvo1103/surfaceloom/blob/main/packages/test/README.md)
- [Reporting and AI review](https://github.com/LeonEvo1103/surfaceloom/blob/main/docs/REPORTING.md)
- [Runtime helpers](https://github.com/LeonEvo1103/surfaceloom/blob/main/docs/RUNTIME_HELPERS.md)

## Backends and integration

- [Playwright browser backend](https://github.com/LeonEvo1103/surfaceloom/blob/main/packages/browser-playwright/README.md)
- [Native protocol and client](https://github.com/LeonEvo1103/surfaceloom/blob/main/packages/native/README.md)
- [macOS fixture](https://github.com/LeonEvo1103/surfaceloom/blob/main/native/macos-fixture/README.md)
- [Windows host](https://github.com/LeonEvo1103/surfaceloom/blob/main/native/windows-host/README.md)
- [Service and MCP](https://github.com/LeonEvo1103/surfaceloom/blob/main/packages/service/README.md)
- [Agent-loop traces](https://github.com/LeonEvo1103/surfaceloom/blob/main/packages/agent-loop/README.md)

## Examples and contributions

- [Reference agent and fault matrix](https://github.com/LeonEvo1103/surfaceloom/tree/main/examples/reference-agent)
- [Neutral login fixture](https://github.com/LeonEvo1103/surfaceloom/tree/main/examples/login-testing)
- [Adding tests](https://github.com/LeonEvo1103/surfaceloom/blob/main/docs/ADDING_TESTS.md)
- [Contributing](https://github.com/LeonEvo1103/surfaceloom/blob/main/CONTRIBUTING.md)
- [Security and evidence handling](https://github.com/LeonEvo1103/surfaceloom/blob/main/SECURITY.md)
- [Complete documentation map](https://github.com/LeonEvo1103/surfaceloom/blob/main/docs/README.md)
