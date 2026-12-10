---
title: Windows UI Automation and macOS Accessibility Architecture
description: Understand SurfaceLoom's surfaceloom.native/1.0 stdio protocol, process ownership rules, and current Windows UIA and macOS AX verification status.
---

# Windows UI Automation and macOS Accessibility architecture

Browser DOM automation cannot inspect native desktop applications, OS file dialogs, or window chrome outside the web viewport. SurfaceLoom addresses desktop surfaces through a versioned `surfaceloom.native/1.0` NDJSON-over-stdio protocol with dedicated native hosts for Windows and macOS.

## The `surfaceloom.native/1.0` protocol boundary

`@surfaceloom/native` defines a bounded wire contract shared across TypeScript, Swift (`Sources/SurfaceLoomNativeProtocol` + `SurfaceLoomMacOSHost`), and C# (`native/windows-host`):

- **Explicit call intents and receipts:** Every method declares `observe`, `mutate`, or `lifecycle`. Mutating and lifecycle calls carry a unique `operationId` and return an operation outcome (`notExecuted`, `executed`, or `unknown`) so callers never replay an ambiguous side effect.
- **Scoped handles and checked actions:** Handles are bound to `(hostInstanceId, sessionId, handleId)` and never float across sessions or fall back to a desktop root; checked action dispatch re-validates the active session and target identity before performing the native action.
- **Hardened NDJSON framing:** Both hosts enforce UTF-8 single-line JSON frames (at most 1 MiB), bounded nesting, exact protocol/version matching, and duplicate-key / unknown-field rejection before payload dispatch.

See [`@surfaceloom/native`](https://github.com/LeonEvo1103/surfaceloom/blob/main/packages/native/README.md) for wire framing, deadline budgets, and the Windows and macOS TypeScript controller contracts.

## Process ownership and desktop safety rules

Desktop UI automation shares an interactive session with the active desktop, so SurfaceLoom separates ownership and session guards by layer:

- **`owned` vs `borrowed` sessions:** Only applications started by `session.launch` (`ownership: "owned"`) may be closed or terminated during cleanup. Processes attached by PID (`session.attach`, `ownership: "borrowed"`) expose release without close or terminate authority.
- **Layer-specific process identity checks:** Native hosts bind sessions to platform process identities (launch/process ownership records in `SurfaceLoomMacOSHost`; executable path and process creation time in [`SurfaceLoom.WindowsHost`](https://github.com/LeonEvo1103/surfaceloom/blob/main/native/windows-host/README.md)). Separately, [`@surfaceloom/test`](https://github.com/LeonEvo1103/surfaceloom/blob/main/packages/test/README.md) verifies holder PID and OS process-start markers before reclaiming cross-process session leases or the Windows GUI execution gate.
- **Interactive GUI execution gate:** `@surfaceloom/test` provides cross-process session leases (`acquireInteractiveSessionLease`) and a Windows default-desktop gate (`acquireWindowsExecutionGuiGate`) that quarantines the session if owned cleanup remains unconfirmed.
- **No invasive security bypasses:** SurfaceLoom never clicks through macOS TCC privacy dialogs or Windows UAC Secure Desktop prompts, never runs `tccutil reset`, and never silently falls back to blind screen-coordinate clicks when an accessibility capability is unavailable.

## Current platform verification status

SurfaceLoom distinguishes protocol and host contracts from end-to-end live proof:

| Layer | Current evidence level | What is proven today |
| --- | --- | --- |
| `@surfaceloom/native` TypeScript client & platform bindings | `live-fixture-tested` (macOS TS→AX); `contract-tested` (Windows TS binding) | 157 package tests and packed-consumer checks across Windows and macOS bindings, plus six non-skipping TypeScript-to-Swift-host-to-AppKit AX Cases (including `runCaseV3` Reporter v3 output) on a TCC-authorized macOS desktop |
| Windows `.NET 8` UIA host (`SurfaceLoom.WindowsHost`) | `live-fixture-tested` (via C# client) | 73 host contracts in `windows-2022` CI plus five interactive WPF/UIA lifecycle Cases recorded on Windows 11 via the C# fixture client; TypeScript-to-UIA live conformance (`SL-P3-060`) is still pending |
| macOS `surfaceloom-macos-host` & Swift AX library | `live-fixture-tested` (stdio host + neutral AppKit fixture); `contract-tested` (standalone Swift library helpers) | 133 Swift tests in CI plus six live AppKit/AX Cases through `@surfaceloom/native/macos` and `/macos/v3` under user-granted Accessibility permission (hosted CI runs without TCC) |

For local build prerequisites and commands, see the [API and architecture reference](./reference) and [Supported platforms and verification limits](./capabilities).
