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

## Three Concrete Public Bad Cases (With Exact Code & Where They Break)

To make these failure classes concrete—without exposing private repositories or unpatched third-party security issues—here are three **100% public, verifiable bad cases** from our own repositories and an already-fixed upstream Go commit.

### Bad Case 1: Docs Merges Triggering Full 3-OS CI (`LeonEvo1103/surfaceloom`)

We dogfooded `siever-ci` (`ci_snapshot.py` v3 + `actionlint` + `zizmor --offline --format=json-v1`) on our own public repository [`LeonEvo1103/surfaceloom`](https://github.com/LeonEvo1103/surfaceloom). Here is what `.github/workflows/ci.yml` actually had:

```yaml
# .github/workflows/ci.yml (before PR #84)
on:
  pull_request:
  push:
    branches: [main]
# ✗ Missing `concurrency:` -> rapid PR pushes run duplicate Windows/macOS/Linux jobs
# ✗ Missing `timeout-minutes:` on all 6 jobs -> hangs default to GitHub's 360 min cap

jobs:
  changes:
    # ✗ Only runs on pull_request! On `push: [main]`, this job is skipped,
    #   and the fail-open `if` runs ALL THREE runners even for docs/website-only merges.
    if: github.event_name == 'pull_request' && github.event.pull_request.base.ref == github.event.repository.default_branch
```

**Where it broke in real telemetry (30-day sample, 25/100 runs expanded):**
- Merging website/README PRs into `main` skipped `changes` and triggered full **Windows (`windows-2022`, 43.7% of sampled CI time, avg 3.5 min/run) + Ubuntu Chrome + macOS Swift** runs on every doc merge.
- Layered **`zizmor`** immediately flagged **15 security findings** (`11 High: unpinned-uses` across `ci.yml` and `pages.yml`, plus `4 Low: artipacked` missing `persist-credentials: false`).
- Just as importantly, reading the actual test and workflow source let `siever-ci` **reject two false alarms**: `scripts/service-packed-consumer/consumer/crash-recovery.test.mjs:60`'s empty `catch {}` is harmless `process.kill` cleanup in `finally`, and omitting workflow-level `paths:` on `ci.yml` was intentional so GitHub Required Status Checks stay green. We opened [PR #84](https://github.com/LeonEvo1103/surfaceloom/pull/84) to fix the real gaps.

### Bad Case 2: The Early-Exit Polling Fake-Green Test ([`siever/examples/fake-green-poll-dedup`](https://github.com/LeonEvo1103/siever/tree/main/examples/fake-green-poll-dedup))

Modeled on a real production test bug we encountered during auditing, this self-contained Go case study has a two-phase poller (`RunOnce`: phase 1 ingests `open` PRs, phase 2 ingests `merged` PRs and must deduplicate already-ingested head SHAs).

```go
// ✗ FAKE GREEN: exits right after phase 1 (open) enqueues 1 task,
//   before phase 2 (merged) even runs!
for time.Now().Before(deadline) {
    if len(store.List()) == 1 {
        break
    }
    time.Sleep(5 * time.Millisecond)
}

// ✓ HARDENED: waits deterministically on a cycle-completion barrier covering
//   BOTH phases, and asserts both dedup (PR #42) AND non-duplicate ingest (PR #43).
<-cycleDone
tasks := store.List()
// Must equal exactly [{PR #42, open}, {PR #43, merged}]
```

**Verified 3× Red-Green fault-injection results (`go test -race -count=1`):**

| Injected Production Fault | Original Fake-Green Test (3×) | Hardened Barrier Test (3×) |
|---|---|---|
| Clean production code | PASS, PASS, PASS | PASS, PASS, PASS |
| Delete merged-phase dedup guard | **PASS, PASS, PASS** (blind!) | **FAIL, FAIL, FAIL** (`got 3 tasks`) |
| Delete the entire merged loop | **PASS, PASS, PASS** (blind!) | **FAIL, FAIL, FAIL** (`got 1 task`) |

### Bad Case 3: When a Grade-A Generated Test Locks In a Real Bug (`traefik/traefik`)

In Experiment C (`P02_human`) and Experiment E (`E02`), both `siever diff --prove` and direct PR review audited Traefik's public commit `dc6d5453` (*"Add rewrite-target nginx annotations support"*), which had a real bug later fixed upstream in `1ee0c8b4` (*"Fix nginx rewrite target"*):

```go
// pkg/provider/kubernetes/ingress-nginx/kubernetes.go (dc6d5453 -> 1ee0c8b4)
- if ingressConfig.RewriteTarget == nil || !ptr.Deref(ingressConfig.UseRegex, false) {
+ if ingressConfig.RewriteTarget == nil {
      return
  }
```

At `dc6d5453`, both tools mutated that exact line and generated a 3× Red-Green proven test (`TestRewriteTargetRequiresUseRegex`) asserting that **omitting `use-regex` must disable `rewrite-target`**—the exact buggy behavior later removed in `1ee0c8b4`. In Experiment C, both patches even earned **Grade A** under LLM review (`C056`, `C057`).

**Why does this matter if a human reviews tests before merge?**
In theory, a sharp human reviewer who knows nginx annotation conventions *could* read `TestRewriteTargetRequiresUseRegex`, challenge the asserted contract, and catch the bug before merging. In practice, that exposes the core oracle limit of mutation testing:
- Experiment E tested whether mutation-guided `--prove` could act as an **automated PR bug catcher**—yet **11 of 12 real historical bugs were missed completely** (most were missing guards like `defer Unlock()`, `Timeout <= 0`, or `TLSConfig.Clone()`).
- On the 1 case that hit (`E02`), the tool did not report *"this line is a bug"*; it presented a **3× green "missing regression test" patch**. If a reviewer rubber-stamps a green generated test without questioning the business contract behind it, merging the test **cements the bug** and later breaks the real fix.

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
Replaying 12 historical production bugs (1 / 12 = 8.33% strict mechanical hit rate, below our pre-registered 10% stop line—illustrated in **Bad Case 3** above) exposed a subtle, critical limitation:

> **3× green/red verification proves that a test is sensitive to a behavior change. It does NOT prove that the current behavior matches the business contract.**

Because a green-on-`HEAD` verifier treats the current PR as ground truth, a generated test can only help catch a bug in that PR if a human reviewer explicitly audits and rejects the asserted contract; rubber-stamping a 3× green test patch accidentally **locks in the buggy behavior**. Moreover, 3× consecutive passes is not a mathematical flake guarantee (a test with a 10% independent failure rate still passes 3× in a row 72.9% of the time).

---

## What Actually Survived Empirical Testing

Cutting the hype left us with a much sharper, genuinely useful core:

1. **Isolated Verification (`--prove`) Is the Real Engineering Primitive**:
   - The value wasn't a complex custom mutator—it was the **fail-closed verifier**: isolated git worktree, test-only patch scope, compile verification, parsing real test execution events (`go test -json` / JUnit XML) so skipped or non-executed tests can never masquerade as green.
2. **Compose With Static Workflow Linters Instead of Reinventing Them**:
   - Tools like `actionlint` and `zizmor` already solve YAML syntax, expression checks, SHA pinning, and Actions security. Rather than hand-rolling brittle regexes, `siever-ci`'s `ci_snapshot.py` automatically invokes `actionlint` and `zizmor --offline --format=json-v1` when installed (severity-sorted and capped so static findings never crowd out runtime telemetry) and focuses LLM attention on cross-file fake-green tests and real step timings.
3. **Audit What CI Actually Protects—Not Just Minutes Saved**:
   - The highest-leverage findings from pairing CI snapshots with cross-file code inspection weren't shaving 15 minutes off a runner bill; they were **fake-green assertions, permanently skipped suites, unpinned checkout refs, and swallowed error exits (`|| true`)**.
4. **Business Contract First, Fault Injection Second**:
   - Always confirm the intended contract with a human or spec before locking behavior with a 3× Red-Green regression test—or flip the oracle to a **FAIL-before** reproduction test when hunting new bugs in a PR (the approach used in [`surfaceloom-audit`](https://github.com/LeonEvo1103/surfaceloom/blob/main/skills/surfaceloom-audit/SKILL.md)).

---

## Where Siever Goes Next

Rather than building another bloated CI dashboard, we froze the standalone Go mutation CLI at `v0.2` and shipped what survived empirical testing:
- **[`siever-ci`](https://github.com/LeonEvo1103/siever/blob/main/skills/siever-ci/SKILL.md)** — a periodic CI & fake-green test audit skill (daily/weekly/monthly/on-demand) pairing microsecond-reconciled step snapshots + layered `actionlint`/`zizmor` with either headless OpenAI-compatible/Anthropic API triage (`ci_report.py`) or deep interactive investigation in Claude Code, Codex, and Cursor;
- **A thin 3-tool stdio MCP server** ([`mcp/siever_mcp.py`](https://github.com/LeonEvo1103/siever/blob/main/mcp/siever_mcp.py), published on the Official MCP Registry as `io.github.LeonEvo1103/siever`) exposing `siever_ci_snapshot`, `siever_prove_gap`, and `siever_audit_diff`.

> **Audit what your CI actually protects, surface wasted or unexecuted checks with honest data-completeness reporting, and verify critical test gaps through controlled fault injection.**

If you are building developer productivity tooling with LLMs, run pre-registered baselines early—and be willing to kill your favorite hypothesis when the numbers say no.

Explore the source code, `siever-ci` skill, thin MCP server, and benchmark artifacts at **[github.com/LeonEvo1103/siever](https://github.com/LeonEvo1103/siever)**.
