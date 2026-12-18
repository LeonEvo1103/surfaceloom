<script setup lang="ts">
import { withBase } from 'vitepress';
import EvidencePanel from './EvidencePanel.vue';
import VideoWalkthrough from './VideoWalkthrough.vue';
import { fieldWins, releaseHighlights } from './fieldWins';
import { showcase } from './showcase';

const questions = [
  { number: '01', title: 'Did “deny” really mean no?',
    text: 'Compare the approval decision with the tool ledger and an independent resource probe.',
    link: '/tutorials/approval-testing.html', action: 'Test approval flows' },
  { number: '02', title: 'Did the same thing happen twice?',
    text: 'Check business effects across call IDs. Catch duplicate execution and incomplete observations.',
    link: '/tutorials/tool-side-effects.html', action: 'Test tool side effects' },
  { number: '03', title: 'Can you trust the final result?',
    text: 'Keep unknown execution, missing evidence, and unconfirmed cleanup visible in the report.',
    link: '/guide/capabilities.html', action: 'Understand the boundaries' },
];

const listings = [
  {
    id: 'agentic-awesome-skills',
    tone: 'agentic',
    badge: 'AWESOME · SKILLS',
    title: 'Agentic Awesome Skills',
    detail: 'Merged surfaceloom-verify skill in sickn33/agentic-awesome-skills.',
    href: 'https://github.com/sickn33/agentic-awesome-skills/blob/main/skills/surfaceloom-verify/SKILL.md',
  },
  {
    id: 'awesome-harness',
    tone: 'harness',
    badge: 'AWESOME · HARNESS',
    title: 'Awesome Harness Engineering',
    detail: 'Curated in ai-boost/awesome-harness-engineering (Verification & CI).',
    href: 'https://github.com/ai-boost/awesome-harness-engineering#verification--ci-integration',
  },
  {
    id: 'awesome-testing',
    tone: 'awesome',
    badge: 'AWESOME · TESTING',
    title: 'Awesome Testing',
    detail: 'Curated in TheJambo/awesome-testing under AI & LLM Testing.',
    href: 'https://github.com/TheJambo/awesome-testing#ai--llm-testing',
  },
  {
    id: 'awesome-claude',
    tone: 'claude',
    badge: 'AWESOME · CLAUDE',
    title: 'Awesome Claude',
    detail: 'Listed for official surfaceloom-author & surfaceloom-verify skills.',
    href: 'https://github.com/JSONbored/awesome-claude/blob/main/content/skills/surfaceloom.mdx',
  },
  {
    id: 'mcp-registry',
    tone: 'mcp',
    badge: 'OFFICIAL · ACTIVE',
    title: 'Official MCP Registry',
    detail: 'Published as io.github.LeonEvo1103/surfaceloom over stdio.',
    href: 'https://registry.modelcontextprotocol.io/?q=surfaceloom',
  },
  {
    id: 'glama',
    tone: 'glama',
    badge: 'VERIFIED · RATED B',
    title: 'Glama MCP Directory',
    detail: 'Maintainer-claimed MCP server with automated quality score.',
    href: 'https://glama.ai/mcp/servers/LeonEvo1103/surfaceloom',
  },
];
</script>

<template>
  <main class="loom-landing">
    <section class="loom-hero loom-wrap" aria-labelledby="hero-title">
      <div class="hero-copy">
        <div class="hero-kicker-row">
          <p class="loom-eyebrow"><span class="loom-dot" aria-hidden="true"></span> OPEN-SOURCE / AI AGENT TESTING</p>
          <a class="awesome-hero-pill" href="https://github.com/sickn33/agentic-awesome-skills/blob/main/skills/surfaceloom-verify/SKILL.md">
            <span class="awesome-emblem" aria-hidden="true">
              <svg viewBox="0 0 24 10" fill="none">
                <path d="M1 2h9v2.2L8.7 8H3.1L1.8 4.2H1V2Zm13 0h9v2.2h-.8L20.9 8h-5.6L14 4.2V2Zm-4 1.2h4v1.5h-4V3.2Z" fill="currentColor" />
              </svg>
            </span>
            <span class="awesome-pill-tag">AWESOME</span>
            <span class="awesome-pill-text">Agentic Awesome Skills</span>
            <span class="awesome-pill-arrow" aria-hidden="true">↗</span>
          </a>
        </div>
        <h1 id="hero-title">Test what your<br>agent <em>actually did.</em></h1>
        <p class="hero-description">Approval decisions. Tool calls. Real side effects.<br class="desktop-break">
          Bring them together in one repeatable test, with evidence you can inspect.</p>
        <div class="hero-actions">
          <a class="loom-button primary" :href="withBase('/guide/testing-your-own-agent.html')">Test your own agent <span aria-hidden="true">↗</span></a>
          <a class="loom-button secondary" :href="withBase('/guide/quick-start.html')">Run the showcase <span aria-hidden="true">↗</span></a>
        </div>
        <p class="hero-footnote">Real Chrome / Chromium <span class="footnote-sep" aria-hidden="true">·</span> <code>0.2.0-alpha.3</code> on <a href="https://www.npmjs.com/package/@surfaceloom/test">npm ↗</a> <span class="footnote-sep" aria-hidden="true">·</span> <a href="#walkthrough">2-min walkthrough ↓</a> <span class="footnote-sep" aria-hidden="true">·</span> <a href="https://github.com/LeonEvo1103/surfaceloom">GitHub ↗</a></p>
      </div>
      <div class="hero-evidence"><EvidencePanel /></div>
    </section>

    <section class="loom-ecosystem loom-wrap" aria-label="Curated directories and official registries">
      <div class="ecosystem-header">
        <span class="ecosystem-kicker"><span class="ecosystem-pulse" aria-hidden="true"></span> RECOGNIZED &amp; INDEXED ACROSS THE ECOSYSTEM</span>
        <span class="ecosystem-rule" aria-hidden="true"></span>
        <span class="ecosystem-count">CURATED LISTS &amp; OFFICIAL REGISTRIES</span>
      </div>
      <div class="ecosystem-grid">
        <a v-for="item in listings" :key="item.id" class="ecosystem-card" :class="`is-${item.tone}`" :href="item.href">
          <div class="ecosystem-card-top">
            <span class="ecosystem-icon" aria-hidden="true">
              <svg v-if="item.tone === 'agentic' || item.tone === 'harness' || item.tone === 'awesome' || item.tone === 'claude'" viewBox="0 0 24 10" fill="none">
                <path d="M1 2h9v2.2L8.7 8H3.1L1.8 4.2H1V2Zm13 0h9v2.2h-.8L20.9 8h-5.6L14 4.2V2Zm-4 1.2h4v1.5h-4V3.2Z" fill="currentColor" />
              </svg>
              <svg v-else-if="item.tone === 'mcp'" viewBox="0 0 16 16" fill="none">
                <circle cx="4" cy="8" r="2.1" stroke="currentColor" stroke-width="1.5" />
                <circle cx="12" cy="4" r="2.1" stroke="currentColor" stroke-width="1.5" />
                <circle cx="12" cy="12" r="2.1" stroke="currentColor" stroke-width="1.5" />
                <path d="M5.9 7.1 10.1 4.9M5.9 8.9l4.2 2.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
              </svg>
              <svg v-else viewBox="0 0 16 16" fill="none">
                <path d="M8 1.6 2.8 3.8v4.1c0 3.2 2.2 5.7 5.2 6.6 3-.9 5.2-3.4 5.2-6.6V3.8L8 1.6Z" stroke="currentColor" stroke-width="1.4" />
                <path d="m5.6 8.1 1.7 1.7 3.3-3.4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            </span>
            <span class="ecosystem-badge">{{ item.badge }}</span>
            <span class="ecosystem-arrow" aria-hidden="true">↗</span>
          </div>
          <h3>{{ item.title }}</h3>
          <p>{{ item.detail }}</p>
        </a>
      </div>
    </section>

    <div class="loom-context loom-wrap">
      <span class="context-label">THE WORKFLOW</span>
      <span>Approval</span><span class="context-arrow" aria-hidden="true">→</span>
      <span>Execution</span><span class="context-arrow" aria-hidden="true">→</span>
      <span>Effect</span><span class="context-arrow" aria-hidden="true">→</span>
      <span class="context-last">Evidence</span>
      <a :href="withBase('/guide/reference.html')">Explore the framework <span aria-hidden="true">↗</span></a>
    </div>

    <section class="loom-wild loom-wrap" aria-labelledby="wild-title">
      <div class="wild-header">
        <div>
          <p class="loom-eyebrow">01 / CAUGHT IN THE WILD</p>
          <h2 id="wild-title">Real bugs caught in<br>production AI agents.</h2>
        </div>
        <div class="wild-meta">
          <p>Stop-button races, stale async callbacks, and canceled workflows that kept firing side effects—reproduced and fixed upstream.</p>
          <a class="loom-text-link" :href="withBase('/guide/caught-in-the-wild.html')">Read the case studies &amp; 0.2.0-alpha.3 notes <span aria-hidden="true">↗</span></a>
        </div>
      </div>
      <div class="wild-grid">
        <article v-for="win in fieldWins" :key="win.id" class="wild-card">
          <div class="wild-card-top">
            <span class="wild-project">{{ win.project }} <span class="wild-stars">{{ win.stars }}</span></span>
            <span class="wild-status" :class="`is-${win.tone}`">{{ win.badge }}</span>
          </div>
          <h3><a :href="win.href">{{ win.title }} <span aria-hidden="true">↗</span></a></h3>
          <p class="wild-summary">{{ win.summary }}</p>
          <div class="wild-links">
            <a class="wild-ref" :href="win.href">{{ win.ref }} ↗</a>
            <a v-if="win.secondaryRef && win.secondaryHref" class="wild-ref is-secondary" :href="win.secondaryHref">{{ win.secondaryRef }} ↗</a>
          </div>
        </article>
      </div>
      <VideoWalkthrough id="walkthrough" />
      <div class="release-strip" aria-label="0.2.0-alpha.3 highlights">
        <span class="release-tag">NEW IN 0.2.0-ALPHA.3</span>
        <ul class="release-list">
          <li v-for="item in releaseHighlights" :key="item.label">
            <strong>{{ item.label }}</strong>
            <span>{{ item.detail }}</span>
          </li>
        </ul>
      </div>
    </section>

    <section class="loom-questions loom-wrap" aria-labelledby="questions-title">
      <div class="section-heading">
        <p class="loom-eyebrow">02 / ASK BETTER QUESTIONS</p>
        <h2 id="questions-title">A plausible answer<br>is only the beginning.</h2>
      </div>
      <div class="question-grid">
        <a v-for="question in questions" :key="question.number" class="question-link" :href="withBase(question.link)">
          <span class="question-number">{{ question.number }} <span aria-hidden="true">↗</span></span>
          <h3>{{ question.title }}</h3>
          <p>{{ question.text }}</p>
          <span class="question-action">{{ question.action }} <span aria-hidden="true">→</span></span>
        </a>
      </div>
    </section>

    <section class="loom-results" aria-labelledby="results-title">
      <div class="loom-wrap results-grid">
        <div class="results-intro">
          <p class="loom-eyebrow">03 / THE REFERENCE FIXTURE</p>
          <h2 id="results-title">Good tests<br>catch bad behavior.</h2>
          <p>Four Cases. One deterministic agent. A real, owned browser for each run.</p>
          <div class="result-tally"><span><b>2</b> passed</span><span><b>2</b> failed</span></div>
          <p class="results-note">The two failures are intentional fixture faults. They stay red in the report. Expected showcase exit: <code>1</code>.</p>
          <a class="loom-text-link" :href="withBase('/guide/quick-start.html')">Run it. Inspect the evidence. <span aria-hidden="true">↗</span></a>
        </div>
        <ol class="outcome-list" aria-label="Expected showcase results">
          <li v-for="item in showcase" :key="item.id">
            <span class="outcome-index" aria-hidden="true">{{ item.id }}</span>
            <div><h3>{{ item.name }}</h3><p>{{ item.detail }}</p></div>
            <span class="outcome-status" :class="item.status.toLowerCase()"><span aria-hidden="true">{{ item.status === 'Passed' ? '✓' : '×' }}</span> {{ item.status }}</span>
          </li>
        </ol>
      </div>
    </section>

    <section class="loom-foundation loom-wrap" aria-label="Platform support and limitations">
      <div class="foundation-copy"><slot /></div>
      <dl class="platform-list">
        <div><dt>Browser <span>Playwright</span></dt><dd>Live approval &amp; MCP fixture</dd></div>
        <div><dt>macOS <span>Accessibility</span></dt><dd>Live TypeScript / AX fixture</dd></div>
        <div><dt>Windows <span>UI Automation</span></dt><dd>Live C# / UIA fixture</dd></div>
      </dl>
      <p class="scope-note"><span class="scope-label">EXPERIMENTAL</span> No stable API guarantee. Experimental <code>@surfaceloom/*</code> alpha packages are on npm, and official coding-agent skills install via <code>npx skills add LeonEvo1103/surfaceloom</code>.
        No target-product validation is claimed. Windows TypeScript-to-UIA live conformance is still pending.</p>
    </section>

    <section class="loom-start loom-wrap" aria-labelledby="start-title">
      <div><p class="loom-eyebrow">START SMALL. VERIFY SOMETHING REAL.</p>
        <h2 id="start-title">Your first test starts here.</h2>
        <p>Clone the source, run the fixture, and open the report.</p>
      </div>
      <a class="loom-button primary" :href="withBase('/guide/quick-start.html')">Open the quick start <span aria-hidden="true">↗</span></a>
    </section>
  </main>
</template>
