# macOS fixture conformance boundary

The checked-in evidence proves that the AppKit fixture builds, its portable state model follows the normative transitions, its machine contract remains behaviorally aligned with the Windows fixture, and the release executable can be packaged into a structurally valid `.app` with stable bundle identity and minimum OS metadata.

Default `./scripts/verify.sh` does not launch the GUI or require TCC. Live AX discovery and action execution are verified separately by `./scripts/live-conformance.sh` (which runs `@surfaceloom/native/macos` and `@surfaceloom/native/macos/v3` through `NodeProcessTransport` → `surfaceloom-macos-host` → `SurfaceLoomMacOSFixture.app` under user-granted Accessibility permission, failing closed with exit code `2` and `0` skips when untrusted) across:

1. exact identifier lookup and invoke count mutation;
2. AX value setting and mirror propagation;
3. strict-name ambiguity without side effects;
4. disappearance from and restoration to the AX tree;
5. owned window close followed by process exit;
6. `runCaseV3` execution with interactive-session gate release and Reporter v3 `complete.json` digest verification.

No source or verification script requests, mutates, or bypasses TCC authorization.

The bundle contract does not prove a Developer ID/distribution signature, sealed resources, notarization,
hardened runtime, launch success, TCC identity continuity, AX discovery, or action execution. A linker-added
ad-hoc executable signature does not satisfy those gates.
