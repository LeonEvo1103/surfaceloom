---
name: surfaceloom-review
description: "Independently review SurfaceLoom Cases against requirements in a separate QA session. Use to design blind acceptance checks, find coverage gaps and false passes, arbitrate disputed failures, or require mutation evidence before accepting a new Case."
license: MIT
compatibility: "Works in any coding agent supporting SKILL.md (Claude Code, Cursor, Codex, Antigravity). Static review needs only the requirements and review artifacts. Running Cases requires Node.js >= 20 and the project's SurfaceLoom harness."
metadata:
  author: "LeonEvo1103"
  version: "0.2.0-alpha.2"
  repository: "https://github.com/LeonEvo1103/surfaceloom"
---

# SurfaceLoom Review (`surfaceloom-review`)

Use a separate test session or a human reviewer. The development session implements the product and never grades its own work. If you implemented it or already saw the solution, hand the requirements and observable interface to a fresh reviewer for the blind steps. The kernel owns run verdicts. Reviewers decide whether the Cases actually test the requirements.

## Step 1: Author blind from requirements

Start only with requirements, owner-approved plain-language `CaseSpec.intent` and `acceptanceCriteria` when available, and the observable adapter interface. Keep developer Cases, implementation code, and run results out of this pass.

Write each Case as a precondition, action, and observable outcome with stable criterion IDs. Specify forbidden outcomes and when observation is complete. For example, after denial the user sees refusal, the tool never starts, and the destination receives zero writes after drain. Record ambiguities for the owner. The human owner only needs to review and lock the plain-language intent and criteria. The test session owns the wiring.

## Step 2: Compare with developer Cases

Save the independent checklist **before opening developer-written Cases**, including their specs. Then map each check to a Case ID, criterion ID, actual assertion, and evidence source. Every unmatched requirement check is a coverage gap, even if every existing Case passed.

Only now read implementation details needed for wiring. Use `surfaceloom-adapter` to locate observations and `surfaceloom-author` to wire missing checks against the locked expectations. Apply the [review checklist](references/review-checklist.md) to each Case, including those written by QA. Flag unobservable claims instead of inferring success.

### Required downgrade checks

In a separate review artifact, map each original requirement to actual sent input, actions, assertions, evidence and negative controls. Assign `full`, `partial` or `missing`. Preserve the runner verdict even when a passing script has partial coverage.

- Autonomous tool selection fails if the prompt names the tool.
- Reload must preserve session and message identity.
- Stop then continue requires another completed turn. A visible input is insufficient.
- Allow once requires independent zero writes before approval and one write after drain.
- Never downgrade a side-effect Case to `expectReply`. Check declared effects against the ledger, independent probe and barrier.

## Step 3: Arbitrate failures

Use `surfaceloom-verify` for registered MCP runs. Trace the failing criterion to `report.json` and its evidence. Separate product mismatches from missing evidence, harness faults, and cleanup failures.

- The development session fixes product code only. If it disputes a Case, it records the requirement, criterion ID, observed result, and rationale and escalates to the test session or human owner. Never weaken a check to get a pass.
- The test session corrects faulty wiring against the locked criteria and reruns. Refer changes in meaning to the owner for a new lock. Preserve the original failure and the decision.

## Step 4: Prove every new Case can fail

In an authorized, isolated fixture or disposable copy (a separate worktree or branch), introduce one relevant fault, such as disabling the simulated approval guard so a denied write reaches a local receiver. Keep the Case and probes unchanged. Never modify the developer's active checkout, touch a shared environment, or trigger a real external effect for this proof.

1. Run the Case and confirm the intended criterion fails with `failureOrigin: "business"`. For a wrong count at a complete barrier, require `settledViolation`. A broken fixture, missing observation, or cleanup error does not count.
2. Always restore the fixture, even if the run aborts. Rerun the same Case on a fresh run and confirm it passes with clean cleanup.
3. Record the fault, failing and restored run IDs, diagnostic, and evidence references alongside the coverage map. If the fault survives or either run is missing, report the Case as unproven and give it no coverage credit.

Return the coverage map, gaps, disputed failures and owners, and paired run evidence. Keep review findings separate from recorded run outcomes.
