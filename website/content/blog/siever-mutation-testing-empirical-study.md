---
title: What We Learned Testing an AI Mutation-Testing Tool Against Real PRs
description: Empirical benchmarks from building Siever—including where our own hypotheses failed, why 3x red/green is not business truth, and what actually works for CI test-quality auditing.
---

# What We Learned Testing an AI Mutation-Testing Tool Against Real PRs (Including Where Our Own Hypothesis Failed)

*2026-12-22 · Leon Yang · Empirical Research (Siever)*

![Exposing false-green CI checks through controlled fault injection](/blog/cover-siever-empirical-study.svg)

As we open-source **[Siever](https://github.com/LeonEvo1103/siever)**, we wanted to publish the honest engineering record behind it—not just what worked, but the **pre-registered experiments where our own hypotheses failed**.

In developer tooling, it is easy to cherry-pick three flattering demos and declare victory. Real Engineering Productivity teams care about something harder: **does the tool beat simpler baselines under controlled conditions, and where does it silently lie?**

---

## The Problem: Green CI Does Not Mean Your Tests Protect Anything

Code coverage and green checkmarks answer whether lines executed. They do **not** answer:

> *If the production behavior breaks tomorrow, will this test actually fail?*

When auditing real CI pipelines and Go/TypeScript test suites, we repeatedly encountered three silent failure classes that standard dashboards miss:
1. **Fake-green synchronization assertions**: e.g., a deduplication test waiting in a polling loop with `if len(tasks) == 1 { break }`—passing immediately after phase 1 (PR opened) before phase 2 (PR merged) even runs, never testing deduplication at all.
2. **Permanently skipped test suites**: dozens of tests guarded by a capability check (`if !Available() { t.Skip(...) }`) whose implementation unconditionally returns `false`, staying green forever across every CI run.
3. **Environment coverage illusions**: a dedicated PostgreSQL CI job where the majority of targeted tests silently instantiate an in-memory SQLite database instead of PostgreSQL—burning CI minutes while creating a false sense of database coverage.

---

## Pre-Registered Empirical Benchmarks (And Uncomfortable Results)

![Siever Pre-Registered Empirical Benchmark Results](/blog/siever-benchmark-chart.svg)

Before turning Siever into a larger system, we ran three pre-registered empirical benchmarks on real Go repositories and PR diffs, evaluating every candidate gap through Siever's isolated `--prove` verifier (isolated git worktree, compile check, verified target-test execution, pass/fail event checks, and repeated green/red runs).

### Experiment B: Siever vs. Traditional Mutation Testing (`Gremlins`)
Across 4 complete Go repositories:

| Approach | Proved Gaps | Grade-A Gaps |
|---|---:|---:|
| `siever` | 8 | 6 |
| `Gremlins` + same LLM filter + `siever --prove` | **12** | **9** |

**Takeaway**: Siever found a complementary set of semantic gaps, but **did not outperform** a traditional mutation engine paired with the same LLM filter and `--prove` verifier.

### Experiment C: 30 Real Go PRs — Testing the "AI Fake-Test Detector" Claim
We tested three pre-registered hypotheses across 30 real Go PRs (15 AI-assisted, 15 human control):

| Arm | PRs with ≥ 1 Grade-A Gap |
|---|---:|
| Arm 1: `siever diff --prove` | 13 / 30 (43.3%) |
| Arm 2: Direct-diff LLM prompt + same `--prove` | **17 / 30** (56.7%) |
| Arm 3: `gremlins --diff` + LLM + same `--prove` | 6 / 30 (20.0%) |

**Verdicts**:
- **H1 (`siever diff` mutator beats direct LLM prompt → same `--prove`)**: **NOT SUPPORTED** (paired McNemar `p ≈ 0.34`, not statistically significant; total Grade-A count actually favored the simpler direct-diff prompt).
- **H2 ("AI fake-test detector": AI PRs have ≥ 10pp higher Grade-A gap rate than human PRs)**: **UNPROVEN / NOT SUPPORTED** (40.0% AI vs 46.7% human, Fisher exact `p = 1.0`, plus human control contamination where authors used coding agents without disclosure tags).
- **H3 (`siever diff --prove` beats `gremlins --diff` on PR diffs)**: **SUPPORTED** (43.3% vs 20.0% with 0/17 Grade-A overlap).

### Experiment E: Historical Bug Replay — The Hidden Limit of 3× Red/Green
Replaying 12 historical production bugs exposed a subtle, critical limitation:

> **3× green/red verification proves that a test is sensitive to a behavior change. It does NOT prove that the current behavior matches the business contract.**

If the code under test is already buggy, generating a test that passes 3× on `main` and fails 3× on a mutation can accidentally **lock in the buggy behavior**. Moreover, 3× consecutive passes is not a mathematical flake guarantee (a test with a 10% independent failure rate still passes 3× in a row 72.9% of the time).

---

## What Actually Survived Empirical Testing

Cutting the hype left us with a much sharper, genuinely useful core:

1. **Isolated Verification (`--prove`) Is the Real Engineering Primitive**:
   - The value wasn't a complex custom mutator—it was the **fail-closed verifier**: isolated git worktree, test-only patch scope, compile verification, parsing real test execution events (`go test -json` / JUnit XML) so skipped or non-executed tests can never masquerade as green.
2. **Don't Reinvent Static Workflow Linters**:
   - Tools like `actionlint`, `zizmor`, `ghalint`, and `cicd-optimizer` already solve YAML syntax, pinning, and basic workflow hygiene. Hand-rolled regexes miss structure and produce false confidence.
3. **Audit What CI Actually Protects—Not Just Minutes Saved**:
   - The highest-leverage findings from pairing CI snapshots with cross-file code inspection weren't shaving 15 minutes off a runner bill; they were **fake-green assertions, permanently skipped suites, unpinned checkout refs, and swallowed error exits (`|| true`)**.
4. **Business Contract First, Fault Injection Second**:
   - Verify the intended contract from specs/callers before injecting controlled faults to prove a test actually guards it.

---

## Where Siever Goes Next

Rather than building another bloated CI dashboard, Siever stays lean and focused:

> **Audit what your CI actually protects, surface wasted or unexecuted checks with honest data-completeness reporting, and verify critical test gaps through controlled fault injection.**

If you are building developer productivity tooling with LLMs, run pre-registered baselines early—and be willing to kill your favorite hypothesis when the numbers say no.

Explore the source code, `--prove` verifier, and benchmark artifacts at **[github.com/LeonEvo1103/siever](https://github.com/LeonEvo1103/siever)**.
