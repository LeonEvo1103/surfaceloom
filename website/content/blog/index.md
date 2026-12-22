---
title: Engineering Blog
description: Field studies on AI agent execution-consistency testing, headless protocol E2E verification, and empirical mutation-testing research.
---

# Engineering Blog

Field notes, post-mortems, and empirical experiments from building **[SurfaceLoom](https://github.com/LeonEvo1103/surfaceloom)** and **[Siever](https://github.com/LeonEvo1103/siever)**.

---

[![Your AI Agent Said It Stopped. Did It Actually Stop?](/blog/cover-surfaceloom-in-the-wild.svg)](/blog/surfaceloom-in-the-wild)

## [Your AI Agent Said It Stopped. Did It Actually Stop?](/blog/surfaceloom-in-the-wild)
*2026-12-22 · Field Study · SurfaceLoom*

What 20+ merged execution-consistency fixes across **Orca**, **Mastra**, **LobeHub**, **AnythingLLM**, and **Cherry Studio** taught us about testing AI agents—and why we built a headless protocol E2E layer (`@surfaceloom/test/protocol`).

---

[![What We Learned Testing an AI Mutation-Testing Tool Against Real PRs](/blog/cover-siever-empirical-study.svg)](/blog/siever-mutation-testing-empirical-study)

## [What We Learned Testing an AI Mutation-Testing Tool Against Real PRs (Including Where Our Own Hypothesis Failed)](/blog/siever-mutation-testing-empirical-study)
*2026-12-22 · Empirical Research · Siever*

Pre-registered benchmarks across real Go repositories and 30 production PRs: why our "AI fake-test detector" hypothesis was **not supported**, why 3× red/green proves sensitivity rather than business correctness, and which verification primitives actually survived empirical testing in our open-source **[Siever](https://github.com/LeonEvo1103/siever)** repository.
