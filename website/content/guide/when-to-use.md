---
title: SurfaceLoom vs Playwright, LLM Evals, and Computer-Use Agents
description: Compare SurfaceLoom with Playwright, LLM eval frameworks, and computer-use agents for testing AI agent approvals, tool calls, and real side effects.
---

# SurfaceLoom vs Playwright, LLM evals, and computer-use agents

SurfaceLoom is an AI agent behavior verification and test-orchestration framework. It does not replace your browser driver, OS accessibility engine, or model benchmark suite—it coordinates them around one repeatable Case contract when UI state alone cannot prove what an agent actually did.

## Side-by-side comparison

| Dimension | Playwright / UIA / AX directly | LLM output & prompt evals | Computer-use / browser agents | SurfaceLoom |
| --- | --- | --- | --- | --- |
| **Primary job** | Drive DOM or native controls and assert UI state | Score model answers, prompts, or retrieval quality | Act autonomously inside a browser or desktop | Verify end-to-end AI agent approvals, tool calls, side effects, and cleanup |
| **Verdict authority** | UI assertions and script exit code | Grading rubric or model score | Agent completion claim | Deterministic execution kernel + closed tool ledger + independent resource probe |
| **Denied-tool proof** | Checks that “Denied” rendered in the UI | Checks that the assistant apologized or refused | Not a test runner | Proves zero tool starts across a closed interval **and** zero resource change |
| **Duplicate effect detection** | Misses duplicate calls hidden behind one UI toast | Misses duplicate writes if final text looks normal | May itself trigger duplicate actions | Compares business-operation identity against independent resource probes |
| **Interrupted or partial runs** | Timeout throws an exception | Rarely models partial external writes | Retries or hallucinates recovery | Distinguishes `notExecuted`, `executed`, and `unknown`; never replays `unknown` |
| **Process ownership & cleanup** | Browser fixtures manage browser tabs | Not applicable | Often attaches to user sessions | Separates `owned` vs `borrowed` targets; fails closed on unconfirmed cleanup |
| **Role of LLM Judge** | Custom user code | Often serves as the final pass/fail grader | Drives the next UI action | Opt-in, evidence-bound semantic criterion; cannot override deterministic failures |

## When Playwright alone is enough

Stick with Playwright Test (or your existing native UI test runner) when:

- You are testing a conventional web application where HTTP responses and DOM state completely define correctness.
- No autonomous agent loop, tool-approval gate, or asynchronous tool ledger sits between the UI click and the side effect.
- You do not need to correlate browser actions, native desktop prompts, agent trace events, and evidence-bound Judge criteria in a single report bundle.

SurfaceLoom uses `playwright-core` as its browser backend (`@surfaceloom/browser-playwright`). You keep familiar semantic locators (`role`, `label`, `text`, `testId`) while gaining SurfaceLoom's execution-plan policy gates and evidence correlation.

## Why LLM answer evals miss agent execution bugs

Prompt and response evaluation tools excel at benchmarking retrieval relevance, tone, formatting, and single-turn tool-selection accuracy. However, in stateful agent applications, three classes of bugs routinely pass text-level evals:

1. **UI/ledger divergence on denial:** The user clicks **Deny**, the chat UI displays *"Action cancelled"*, yet an asynchronous worker still executes the tool call.
2. **Duplicate business effects across distinct call IDs:** The model retries a tool under `call-2` after `call-1` already mutated the resource, producing two charges, two messages, or two appended records for one approval.
3. **Missing completion barriers:** An empty tool log at `t + 500ms` is treated as “zero executions” even though the agent run has not settled or the trace stream was truncated.

SurfaceLoom requires an explicit completion barrier, a complete ledger interval, and an independent read-only probe of the target resource before a Case can pass.

## Why computer-use agents are subjects, not test judges

Frameworks that let Vision-Language Models drive browsers or desktop apps are **actors**—they are the kind of system you test *with* SurfaceLoom, not the verdict authority. SurfaceLoom intentionally separates three roles:

- **Planner:** Discovers or proposes Case definitions through constrained workspace tools without direct merge or arbitrary shell authority.
- **Runner (`@surfaceloom/test`):** Deterministically executes the Case, enforces side-effect grants, verifies cleanup receipts, and owns the authoritative verdict.
- **LLM Judge (`@surfaceloom/llm-judge`):** Inspects explicitly attached artifacts or UI text under a strict rubric when a Case declares a semantic criterion, failing closed on `insufficient` evidence or provider errors.

## Current scope and next steps

Today, the real-browser approval and 8-Case fault-matrix workflows are `live-fixture-tested` with owned Chrome/Chromium. Cross-platform contracts, MCP service orchestration, and LLM Judge adapters are `contract-tested`, while the unified TypeScript-to-native desktop live path remains experimental. Check [Supported platforms and verification limits](./capabilities) for exact evidence levels, or [run your first browser showcase](./quick-start).
