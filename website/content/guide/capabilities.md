---
title: Supported Platforms and Verification Limits
description: SurfaceLoom is experimental. See which browser, Windows, and macOS capabilities are live-fixture-tested, contract-tested, or only declared.
---

# Supported platforms and verification limits

SurfaceLoom is an experimental framework with no stable API guarantee. A declared interface, a contract test, and a live test establish different things.

## Evidence levels

| Level | Meaning |
| --- | --- |
| `declared` | An interface, manifest, or implementation exists |
| `contract-tested` | Automated protocol, fake, or in-memory behavior tests provide evidence |
| `live-fixture-tested` | A real backend operated a repository-owned neutral fixture |
| `target-app-tested` | Recorded execution against a real product adapter provides evidence |

## Current public scope

| Area | What is established | Important limit |
| --- | --- | --- |
| Browser approval & MCP slice | Real Chrome/Chromium, Playwright v3, local `stdio`/loopback-HTTP MCP dispatch (11 Cases registered, 3 approval Cases live-tested in CI), approval/effect assertions, cleanup, and Reporter v3 evidence | Deterministic repository-owned reference agent |
| Core, Reporter, service, Judge | Cross-platform contracts, execution, reporting, service command/crash-recovery boundaries, and evidence-bound Judge adapters | Contract-tested outside the reference-agent browser MCP slice; real model use is explicit opt-in |
| Windows native | Separate C# client-to-UIA fixture with real WPF lifecycle Cases plus a contract-tested TypeScript binding | TypeScript-to-UIA live execution (`SL-P3-060`) is still pending |
| macOS native | TypeScript (`@surfaceloom/native/macos`, `/macos/v3`) → `surfaceloom-macos-host` → neutral AppKit AX fixture (`6/6` Cases, including `runCaseV3` Reporter v3 output) | Requires an interactive macOS desktop with user-granted Accessibility permission; hosted CI runs contract tests without TCC |
| Component catalog | Queryable, contract-checked manifests | A manifest does not establish executable component behavior |
| Real target products | No public `target-app-tested` claim | Product adapters and credentials stay downstream |

The detailed [capability matrix](https://github.com/LeonEvo1103/surfaceloom/blob/main/docs/framework/capabilities.md) records the source and test evidence. The [framework SSOT](https://github.com/LeonEvo1103/surfaceloom/blob/main/docs/FRAMEWORK_SSOT.md) owns execution semantics and the roadmap. Planned work is not delivered capability.

## Installation and execution boundaries

- Experimental alpha TypeScript packages (`@surfaceloom/*@0.1.0-alpha.1`) are published on npm (`npm install @surfaceloom/test @surfaceloom/browser-playwright`); native desktop host binaries (`surfaceloom-macos-host`, `SurfaceLoom.WindowsHost`) and the built-in reference-agent showcase run from a repository checkout.
- The default verified example does not require an LLM API key or an external service.
- Real models, real external effects, invasive permission flows, parallelism, sharding, and watch mode are outside the default verified path.
- Native live GUI tests require a suitable interactive desktop and explicit permissions. The framework does not automatically accept system permission prompts.
- The browser backend cleans up processes it owns and does not take over your existing browser session.
- A timeout bounds waiting; it does not prove an uncooperative task has stopped. Cleanup needs its own evidence.

## Choosing an entry point

Start with the [browser showcase](./quick-start) to see the strongest public end-to-end example. For platform setup and integration contracts, use the [reference index](./reference). Review the [security policy](https://github.com/LeonEvo1103/surfaceloom/blob/main/SECURITY.md) before running real tools or sharing captured evidence.
