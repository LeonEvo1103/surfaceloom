<script setup lang="ts">
import { ref } from 'vue';
import { withBase } from 'vitepress';
import EvidencePanel from './EvidencePanel.vue';
import VideoWalkthrough from './VideoWalkthrough.vue';
import { fieldWins, releaseHighlights } from './fieldWins';
import { showcase } from './showcase';

const installCmd = 'npx skills add LeonEvo1103/surfaceloom';
const copied = ref(false);

async function copyInstallCmd() {
  try {
    await navigator.clipboard.writeText(installCmd);
    copied.value = true;
    window.setTimeout(() => {
      copied.value = false;
    }, 1800);
  } catch {
    // Fallback ignored when clipboard is unavailable.
  }
}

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
    title: 'Agentic Awesome Skills',
    href: 'https://github.com/sickn33/agentic-awesome-skills/blob/main/skills/surfaceloom-verify/SKILL.md',
  },
  {
    id: 'awesome-harness',
    tone: 'harness',
    title: 'Awesome Harness Engineering',
    href: 'https://github.com/ai-boost/awesome-harness-engineering#verification--ci-integration',
  },
  {
    id: 'awesome-testing',
    tone: 'awesome',
    title: 'Awesome Testing',
    href: 'https://github.com/TheJambo/awesome-testing#ai--llm-testing',
  },
  {
    id: 'awesome-claude',
    tone: 'claude',
    title: 'Awesome Claude',
    href: 'https://github.com/JSONbored/awesome-claude/blob/main/content/skills/surfaceloom.mdx',
  },
  {
    id: 'mcp-registry',
    tone: 'mcp',
    title: 'Official MCP Registry',
    href: 'https://registry.modelcontextprotocol.io/?q=surfaceloom',
  },
  {
    id: 'glama',
    tone: 'glama',
    title: 'Glama MCP · B',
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
          <a class="proof-hero-pill" href="#wild-title">
            <span class="proof-pill-dot" aria-hidden="true"></span>
            <span class="proof-pill-tag">MERGED UPSTREAM</span>
            <span class="proof-pill-text">Orca (194k★) · AnythingLLM · Cherry Studio</span>
            <span class="proof-pill-arrow" aria-hidden="true">↓</span>
          </a>
        </div>
        <h1 id="hero-title">Test what your<br>agent <em>actually did.</em></h1>
        <p class="hero-description">Approval decisions. Stop &amp; cancel races. Real side effects.<br class="desktop-break">
          Reconcile UI, tool ledgers, and independent probes under one runner-owned verdict.</p>
        <div class="hero-actions">
          <a class="loom-button primary" :href="withBase('/guide/testing-your-own-agent.html')">Test your own agent <span aria-hidden="true">↗</span></a>
          <a class="loom-button secondary" :href="withBase('/guide/quick-start.html')">Run the showcase <span aria-hidden="true">↗</span></a>
        </div>
        <div class="hero-install-bar" aria-label="Install official SurfaceLoom skills">
          <span class="install-prompt" aria-hidden="true">$</span>
          <code>{{ installCmd }}</code>
          <span class="install-hint">5 skills · zero-dep audit</span>
          <button type="button" class="install-copy-btn" @click="copyInstallCmd">
            {{ copied ? 'Copied ✓' : 'Copy' }}
          </button>
        </div>
        <p class="hero-footnote">Real Chrome / Chromium <span class="footnote-sep" aria-hidden="true">·</span> <code>0.2.0-alpha.3</code> on <a href="https://www.npmjs.com/package/@surfaceloom/test">npm ↗</a> <span class="footnote-sep" aria-hidden="true">·</span> <a href="#walkthrough">2-min walkthrough ↓</a> <span class="footnote-sep" aria-hidden="true">·</span> <a href="https://github.com/LeonEvo1103/surfaceloom">GitHub ↗</a></p>
      </div>
      <div class="hero-evidence"><EvidencePanel /></div>
    </section>

    <section class="loom-eco-bar loom-wrap" aria-label="Indexed in curated directories and registries">
      <span class="eco-bar-label">INDEXED IN</span>
      <div class="eco-pill-row">
        <a v-for="item in listings" :key="item.id" class="eco-pill" :class="`is-${item.tone}`" :href="item.href">
          <span class="eco-pill-dot" aria-hidden="true"></span>
          <span>{{ item.title }}</span>
          <span class="eco-pill-arrow" aria-hidden="true">↗</span>
        </a>
      </div>
    </section>

    <section class="loom-wild loom-wrap" aria-labelledby="wild-title">
      <div class="wild-header">
        <div>
          <p class="loom-eyebrow">01 / CAUGHT IN THE WILD</p>
          <h2 id="wild-title">Real bugs caught in<br>production AI agents.</h2>
        </div>
        <div class="wild-meta">
          <p>Stop-button races, post-deadline SSH retries, stale async callbacks, and canceled workflows that kept firing side effects—reproduced and merged upstream.</p>
          <a class="loom-text-link" :href="withBase('/guide/caught-in-the-wild.html')">Read all case studies (incl. LobeHub &amp; n8n) <span aria-hidden="true">↗</span></a>
        </div>
      </div>
      <div class="wild-grid">
        <article v-for="(win, idx) in fieldWins" :key="win.id" class="wild-card" :class="{ 'is-featured': idx === 0 }">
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

    <div class="loom-context loom-wrap">
      <span class="context-label">THE WORKFLOW</span>
      <span>Approval</span><span class="context-arrow" aria-hidden="true">→</span>
      <span>Execution</span><span class="context-arrow" aria-hidden="true">→</span>
      <span>Effect</span><span class="context-arrow" aria-hidden="true">→</span>
      <span class="context-last">Evidence</span>
      <a :href="withBase('/guide/reference.html')">Explore the framework <span aria-hidden="true">↗</span></a>
    </div>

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
        <p>Install the zero-dependency audit skill or clone the fixture and open the report.</p>
      </div>
      <a class="loom-button primary" :href="withBase('/guide/quick-start.html')">Open the quick start <span aria-hidden="true">↗</span></a>
    </section>
  </main>
</template>
