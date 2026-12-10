---
title: Windows UI Automation and macOS Accessibility Architecture
description: Understand SurfaceLoom's surfaceloom.native/1.0 stdio protocol, process ownership rules, and current Windows UIA and macOS AX verification status.
---

# Windows UI Automation and macOS Accessibility architecture

Browser DOM automation cannot inspect native desktop applications, OS file dialogs, or system chrome outside the page viewport. SurfaceLoom addresses desktop surfaces through a versioned `surfaceloom.native/1.0` NDJSON-over-stdio protocol backed by dedicated native hosts for Windows and macOS.

## The `surfaceloom.native/1.0` protocol boundary

`@surfaceloom/native` defines a strict, bounded wire contract shared across TypeScript, Swift (`Sources/SurfaceLoomNativeProtocol` + `SurfaceLoomMacOSHost`), and C# (`native/windows-host`):

- **Explicit call intents:** Every method declares `observe`, `mutate`, or `lifecycle`. Mutating and lifecycle calls require a unique `operationId` and return an explicit operation receipt (`notExecuted`, `executed`, or `unknown`) so clients never replay an ambiguous side effect.
- **Checked action targets:** Before invoking a button or setting a control value, the host re-verifies the target's session, process identity, search-root handle, and semantic locator in the same dispatch—preventing stale handles or recycled runtime IDs from clicking the wrong control.
- **Hardened framing:** Both hosts reject duplicate JSON keys, invalid UTF-8, oversized frames (> 1 MiB), deep container nesting, and unknown fields before dispatching any native API call.

## Process ownership and desktop safety rules

Desktop UI automation shares an interactive session with the machine's active desktop, so SurfaceLoom enforces conservative ownership and permission boundaries:

- **`owned` vs `borrowed` sessions:** Only processes launched by SurfaceLoom (`session.launch`, `ownership: "owned"`) may be closed or terminated during cleanup. Processes attached by PID (`session.attach`, `ownership: "borrowed"`) are released without termination.
- **PID-reuse protection:** Process liveness checks combine PID existence with kernel process creation timestamps (`proc_pidinfo` on macOS, `QueryFullProcessImageName` + `GetProcessTimes` on Windows, `/proc/<pid>/stat` + `boot_id` on Linux) before terminating or reclaiming leases.
- **Interactive GUI execution gate:** `@surfaceloom/test` provides cross-process session leases and a Windows default-desktop GUI gate (`acquireWindowsExecutionGuiGate`). If a run crashes or leaves owned cleanup unconfirmed, the gate persists a quarantine marker until operator-verified cleanup recovery completes.
- **No invasive security bypasses:** SurfaceLoom never clicks through macOS TCC privacy prompts or Windows UAC Secure Desktop prompts, never runs `tccutil reset`, and never silently falls back to blind screen-coordinate clicks when an accessibility capability is missing.

## Current platform verification status

SurfaceLoom distinguishes implemented protocol layers from end-to-end live proof:

| Layer | Current evidence level | What is proven today |
| --- | --- | --- |
| `@surfaceloom/native` TypeScript client & Windows binding | `contract-tested` | Golden wire vectors, bounded child-process transport, deadlines, late-acquisition reconciliation, and scripted host contracts |
| Windows `.NET 8` UIA host (`SurfaceLoom.WindowsHost`) | `live-fixture-tested` (via C# client) | Contract suite plus five real interactive WPF/UIA lifecycle Cases driven through the C# fixture client; unified TypeScript-to-UIA live conformance is still pending |
| macOS Swift AX library & `surfaceloom-macos-host` | `contract-tested` | Subprocess NDJSON handshake, ownership registry, session-input lock-screen guard contracts, and fake-platform AX contracts; live TCC/AX fixture execution is not yet claimed |

For local build prerequisites (`Xcode 16+` / Swift 5.10 on macOS 14+, `.NET 8` on Windows 10 2004+) and exact commands, see the [API and architecture reference](./reference) and [Supported platforms and verification limits](./capabilities).
