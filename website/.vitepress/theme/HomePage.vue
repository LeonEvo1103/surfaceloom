<script setup lang="ts">
import { ref } from 'vue';
import { withBase } from 'vitepress';
import EvidencePanel from './EvidencePanel.vue';
import HomeIcons from './HomeIcons.vue';
import InstallCommand from './InstallCommand.vue';
import LoomIcon from './LoomIcon.vue';
import LoomWeave from './LoomWeave.vue';
import VideoWalkthrough from './VideoWalkthrough.vue';
import { fieldWins, releaseHighlights } from './fieldWins';
import { showcase } from './showcase';

const inspector = ref<InstanceType<typeof EvidencePanel>>();
const passed = showcase.filter(item => item.status === 'Passed').length;
const orca = fieldWins.find(win => win.id === 'orca')!;

function openOrca() {
  const report = document.getElementById(orca.id);
  if (report instanceof HTMLDetailsElement) report.open = true;
}

const listings = [
  {
    icon: 'agentic',
    title: 'Agentic Awesome Skills',
    href: 'https://github.com/sickn33/agentic-awesome-skills/blob/main/skills/surfaceloom-verify/SKILL.md',
  },
  {
    icon: 'harness',
    title: 'Awesome Harness Engineering',
    href: 'https://github.com/ai-boost/awesome-harness-engineering#verification--ci-integration',
  },
  {
    icon: 'awesome',
    title: 'Awesome Testing',
    href: 'https://github.com/TheJambo/awesome-testing#ai--llm-testing',
  },
  {
    icon: 'ai-testing',
    title: 'Awesome AI Testing',
    href: 'https://github.com/tugkanboz/awesome-ai-testing#llm-and-ai-system-testing',
  },
  {
    icon: 'claude',
    title: 'Awesome Claude',
    href: 'https://github.com/JSONbored/awesome-claude/blob/main/content/skills/surfaceloom.mdx',
  },
  {
    icon: 'mcp',
    title: 'Official MCP Registry',
    href: 'https://registry.modelcontextprotocol.io/?q=surfaceloom',
  },
  {
    icon: 'glama',
    title: 'Glama MCP',
    href: 'https://glama.ai/mcp/servers/LeonEvo1103/surfaceloom',
  },
];
</script>

<template>
  <main class="loom-landing">
    <HomeIcons />
    <div class="stage">
      <div class="hero wrap">
        <div class="intro">
          <p class="eyebrow"><i class="slashes"></i>AI Agent Execution Verification</p>
          <h1>Your AI agent<br> said it stopped.<br> Did it <em>actually</em> stop?</h1>
          <p class="deck">SurfaceLoom compares UI state, tool logs, and real side effects to find actions that ran after Stop or Deny.</p>
          <div class="quick">
            <div class="actions">
              <a class="button primary" :href="withBase('/guide/testing-your-own-agent.html')">
                Test your agent <LoomIcon name="arrow" />
              </a>
              <a class="button watch" href="#walkthrough"><LoomIcon name="play" />Watch 2-min demo</a>
              <a class="button watch" href="https://github.com/LeonEvo1103/surfaceloom"><LoomIcon name="github" />GitHub</a>
            </div>
            <InstallCommand />
          </div>
          <a class="proof" :href="'#' + orca.id" @click="openOrca">
            <LoomIcon name="merge" /><strong>{{ orca.badge.replace('MERGED', 'merged') }}</strong> in <strong>{{ orca.project }}</strong>
            <span><LoomIcon name="star" />{{ orca.stars.replace(' ★', '') }}<small class="sr-only"> stars</small></span>
            <LoomIcon name="arrow" />
          </a>
        </div>
        <div class="visual">
          <LoomWeave />
          <EvidencePanel ref="inspector" />
        </div>
      </div>
    </div>

    <aside class="directories" aria-label="Directories and registries">
      <div class="wrap indexed">
        <h2>Indexed in</h2>
        <div>
          <a v-for="item in listings" :key="item.icon" :href="item.href">
            <LoomIcon :name="item.icon" />
            <span>{{ item.title }} <b v-if="item.icon === 'glama'">B</b></span>
          </a>
        </div>
      </div>
    </aside>

    <section id="field" class="wrap section" aria-labelledby="field-title">
      <div class="row-heading">
        <div>
          <p class="eyebrow"><i class="slashes"></i>Case studies</p>
          <h2 id="field-title">Caught in the wild.</h2>
        </div>
        <a class="text-link" :href="withBase('/guide/caught-in-the-wild.html')">
          All case studies <LoomIcon name="up" />
        </a>
      </div>
      <div class="reports">
        <details v-for="win in fieldWins" :id="win.id" :key="win.id" class="report" :open="win === orca">
          <summary>
            <span class="project">
              <LoomIcon :name="win.id" /><strong>{{ win.project }}</strong>
              <small>{{ win.stars.replace(' ★', '') }}<LoomIcon name="star" /><span class="sr-only"> stars</span></small>
            </span>
            <span class="report-title">{{ win.title }}</span>
            <span class="badge" :class="win.tone">
              <LoomIcon :name="win.tone === 'merged' ? 'merge' : 'checkCircle'" />{{ win.badge }}
            </span>
            <span class="expand" aria-hidden="true"></span>
          </summary>
          <div class="report-extra">
            <p>{{ win.summary }}</p>
            <div class="refs">
              <a :href="win.href">{{ win.ref }}<LoomIcon name="up" /></a>
              <span v-if="win.alsoMerged">Also merged:
                <template v-for="(pr, index) in win.alsoMerged" :key="pr.href">
                  <template v-if="index"> &amp; </template><a :href="pr.href">{{ pr.ref }}<LoomIcon name="up" /></a>
                </template>
              </span>
            </div>
          </div>
        </details>
      </div>
      <div id="walkthrough"><VideoWalkthrough /></div>
    </section>

    <div class="tint">
      <section id="showcase" class="wrap split section" aria-labelledby="showcase-title">
        <div>
          <p class="eyebrow"><i class="slashes"></i>Reference showcase</p>
          <h2 id="showcase-title">Two tests should fail.</h2>
          <p class="info">Each case runs a deterministic agent in a fresh Chrome or Chromium session. Two intentional faults stay red in the report. Expect exit code <code>1</code>.</p>
          <a class="button primary" :href="withBase('/guide/quick-start.html')">Run the showcase <LoomIcon name="arrow" /></a>
        </div>
        <div class="fixture">
          <div class="fixture-head">
            Inspect a case <span>{{ passed }} passed <i>/</i> {{ showcase.length - passed }} failed</span>
          </div>
          <ol>
            <li v-for="item in showcase" :key="item.id">
              <button type="button" aria-controls="inspector" @click="inspector?.inspect(item.id)">
                <span class="index">{{ item.id }}</span>
                <span><strong>{{ item.name }}</strong><small>{{ item.detail }}</small></span>
                <span class="result" :class="item.status">
                  <LoomIcon :name="item.status === 'Passed' ? 'checkCircle' : 'xCircle'" />{{ item.status }}
                </span>
                <LoomIcon name="arrow" />
              </button>
            </li>
          </ol>
        </div>
      </section>
    </div>

    <section id="release" class="wrap section" aria-labelledby="release-title">
      <div class="row-heading">
        <div>
          <p class="eyebrow"><i class="slashes"></i>What's new</p>
          <h2 id="release-title">Inside 0.2.0-alpha.3</h2>
        </div>
        <a class="text-link" href="https://www.npmjs.com/package/@surfaceloom/test">View on npm <LoomIcon name="up" /></a>
      </div>
      <ul class="features">
        <li v-for="item in releaseHighlights" :key="item.label">
          <LoomIcon :name="item.icon" /><h3>{{ item.label }}</h3><p>{{ item.detail }}</p>
        </li>
      </ul>
    </section>

    <section class="wrap section split scope" aria-labelledby="scope-title">
      <div>
        <p class="eyebrow"><i class="slashes"></i>Live fixture tests</p>
        <h2 id="scope-title">What’s been verified?</h2>
        <p class="info">These checks run on controlled fixtures. They don’t certify third-party apps. Live TypeScript-to-UIA execution on Windows is still pending.</p>
        <a class="text-link" :href="withBase('/guide/capabilities.html')">Support &amp; limitations <LoomIcon name="up" /></a>
      </div>
      <dl>
        <div><dt>Browser</dt><dd>Playwright · Approval &amp; MCP fixture</dd></div>
        <div><dt>macOS</dt><dd>TypeScript · Accessibility fixture</dd></div>
        <div><dt>Windows</dt><dd>C# · UI Automation fixture</dd></div>
      </dl>
    </section>

    <section class="wrap section foundation" aria-label="Framework and tutorials">
      <slot />
      <nav aria-label="Tutorials">
        <a :href="withBase('/tutorials/stop-and-cancel-race-conditions.html')">Stop &amp; cancel races <LoomIcon name="up" /></a>
        <a :href="withBase('/tutorials/approval-testing.html')">Approval decisions <LoomIcon name="up" /></a>
        <a :href="withBase('/tutorials/tool-side-effects.html')">Tool side effects <LoomIcon name="up" /></a>
      </nav>
    </section>

    <section class="endcap">
      <LoomWeave />
      <div class="wrap">
        <h2>Verify your first run.</h2>
        <a class="button primary" :href="withBase('/guide/testing-your-own-agent.html')">Test your agent <LoomIcon name="arrow" /></a>
        <a class="button secondary" :href="withBase('/guide/quick-start.html')">Quick start <LoomIcon name="up" /></a>
        <a class="button secondary" href="https://github.com/LeonEvo1103/surfaceloom"><LoomIcon name="github" />Star on GitHub</a>
      </div>
    </section>
  </main>
</template>
