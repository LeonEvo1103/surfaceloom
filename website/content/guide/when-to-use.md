---
title: Comparing Playwright, LLM Evals, and Computer-Use Agents
description: Compare SurfaceLoom with Playwright, LLM eval frameworks, and computer-use agents for testing AI agent approvals, tool calls, and side effects.
---

# Comparing Playwright, LLM evals, and computer-use agents

SurfaceLoom is an experimental AI agent behavior verification and test-orchestration framework. It does not replace your browser driver, OS accessibility engine, or model benchmark suite—it coordinates them around one repeatable `CaseSpec` contract when UI state alone cannot prove what an agent actually did.

## Side-by-side comparison

| Dimension | Playwright / UIA / AX directly | LLM output & prompt evals | Computer-use / browser agents | SurfaceLoom |
| --- | --- | --- | --- | --- |
| **Primary job** | Drive DOM or native controls and assert UI state | Score model answers, prompts, or retrieval quality | Act autonomously inside a browser or desktop | Verify end-to-end AI agent approvals, tool calls, side effects, and cleanup |
| **Verdict authority** | UI assertions and script exit code | Grading rubric or model score | Agent completion claim | Deterministic execution kernel; Agent Cases add closed tool-ledger and resource-probe assertions |
| **Denied-tool proof** | Checks that “Denied” rendered in the UI | Checks that the assistant apologized or refused | Not a test runner | Proves zero tool starts across a closed interval **and** zero resource change |
| **Duplicate effect detection** | Misses duplicate calls hidden behind one UI toast | Misses duplicate writes if final text looks normal | May itself trigger duplicate actions | Compares business-operation identity against tool calls and independent resource probes |
| **Interrupted or partial runs** | Timeout throws an exception | Rarely models partial external writes | Retries or hallucinates recovery | Reports `notExecuted`, `executed`, or `unknown` operation outcomes; never auto-replays |
| **Process ownership & cleanup** | Browser fixtures manage browser tabs | Not applicable | Often attaches to user sessions | Separates `owned` vs `borrowed` targets; fails closed on unconfirmed cleanup |
| **Role of LLM Judge** | Custom user code | Often serves as the final pass/fail grader | Drives the next UI action | Opt-in, evidence-bound semantic criterion; cannot override deterministic failures |

## When Playwright alone is enough

Stick with Playwright Test (or your existing native UI test runner) when:

- You are testing a conventional web application where HTTP responses and DOM state completely define correctness.
- No autonomous agent loop, tool-approval gate, or asynchronous tool ledger sits between the UI click and the side effect.
- You do not need to correlate browser actions, agent trace events, independent resource probes, and evidence-bound Judge criteria in one report bundle.

SurfaceLoom uses `playwright-core` as its browser backend (`@surfaceloom/browser-playwright`). You keep semantic locators (`role`, `label`, `text`, `testId`) while gaining SurfaceLoom's side-effect policy gates and evidence correlation.

## Why LLM answer evals miss agent execution bugs

Prompt and response evaluation tools excel at benchmarking retrieval relevance, tone, formatting, and single-turn tool-selection accuracy. However, in stateful agent applications, three classes of bugs routinely pass text-level evals:

1. **UI/ledger divergence on denial:** The user clicks **Deny**, the chat UI displays *"Action cancelled"*, yet an asynchronous worker still executes the tool call ([see approval tutorial](../tutorials/approval-testing)).
2. **Duplicate business effects across distinct call IDs:** A retry executes `call-2` after `call-1` already mutated the resource, producing two effects for one approval ([see duplicate-effects tutorial](../tutorials/tool-side-effects)).
3. **Missing completion barriers:** An empty tool log at `t + 500ms` is treated as “zero executions” even though the agent run has not settled or the observation interval was truncated.

In SurfaceLoom's Agent Cases, exact and zero-execution assertions require an explicit completion barrier and a complete ledger interval alongside an independent read-only probe of the target resource.

## Why computer-use agents are subjects, not test judges

Frameworks that let Vision-Language Models drive browsers or desktop apps are **actors**—they are systems you test *with* SurfaceLoom, not the verdict authority. SurfaceLoom separates three implemented runtime layers today:

- **Task Service (`@surfaceloom/service`):** Exposes pre-registered tests over local `stdio` or loopback HTTP MCP, binding runs to prepared read-only local Git snapshots without arbitrary shell or merge authority.
- **Execution Kernel (`@surfaceloom/test`):** Deterministically executes the `CaseSpec`, enforces side-effect grants, checks cleanup receipts, and owns the Case verdict.
- **LLM Judge (`@surfaceloom/llm-judge`):** Inspects explicitly attached artifacts or UI text under a fixed rubric when a Case declares a semantic criterion, failing closed on `insufficient` evidence or provider errors.

Automated Case planning and patch authoring (`Planner`) is a separate roadmap boundary in the [framework SSOT](https://github.com/LeonEvo1103/surfaceloom/blob/main/docs/FRAMEWORK_SSOT.md) and is not yet implemented.

## Current scope and next steps

Today, the four-Case browser approval showcase, eight-Case fault matrix, and runnable reference-agent `stdio`/loopback-HTTP MCP server (11 Cases registered, 3 approval Cases live-tested across both transports in CI) run against a deterministic local reference agent with owned Chrome/Chromium (`live-fixture-tested` for those browser approval slices, using a local in-memory note resource). On native desktop, macOS TypeScript-to-AX (`@surfaceloom/native/macos` and `/macos/v3` driving the neutral AppKit fixture on a TCC-authorized desktop) and Windows C#-to-UIA are `live-fixture-tested`, while Windows TypeScript-to-UIA live execution, broader service command/crash-recovery boundaries, and LLM Judge adapters remain `contract-tested` (experimental `@surfaceloom/*@0.2.0-alpha.1` TypeScript packages are available on npm, while native desktop host binaries build from source). Check [Supported platforms and verification limits](./capabilities) or [run your first browser showcase](./quick-start).
