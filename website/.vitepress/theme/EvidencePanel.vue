<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { withBase } from 'vitepress';
import { cases, lanes, traceFor } from './evidence';
import LoomIcon from './LoomIcon.vue';

const panel = ref<HTMLElement>();
const selected = ref(0);
const active = computed(() => cases[selected.value]);
const trace = computed(() => traceFor(active.value));
const showJSON = ref(false);
const codeLabel = computed(() => showJSON.value ? 'Show trace' : 'View evidence as JSON');

const progress = ref(100);
const seeking = computed(() => progress.value < 100);
const stage = computed(() => seeking.value
  ? lanes.filter(lane => progress.value >= lane.point).length
  : lanes.length + 1);
const step = computed(() => trace.value.steps[stage.value]);
const playing = ref(false);
const replayLabel = computed(() => playing.value ? 'Pause' : seeking.value ? 'Resume' : 'Replay');
let frame: number | undefined;

function pause() {
  if (frame !== undefined) cancelAnimationFrame(frame);
  frame = undefined;
  playing.value = false;
}
onBeforeUnmount(pause);

function seek(value: number) {
  pause();
  progress.value = value;
}

function replay() {
  if (playing.value) return pause();
  showJSON.value = false;
  playing.value = true;
  const offset = seeking.value ? progress.value : 0;
  const start = performance.now();
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const stops = [offset, ...lanes.map(lane => lane.point), 100];
  function tick(now: number) {
    const value = Math.min(100, offset + Math.max(0, now - start) / 40);
    progress.value = reduce ? Math.max(...stops.filter(n => n <= value)) : Math.floor(value);
    if (value === 100) pause();
    else frame = requestAnimationFrame(tick);
  }
  tick(start);
}

function select(index: number, focus = false) {
  seek(100);
  selected.value = index;
  if (focus) panel.value?.querySelector<HTMLElement>('#tab-' + cases[index].id)?.focus({ preventScroll: true });
}

function navigate(event: KeyboardEvent) {
  const total = cases.length;
  const next: Record<string, number> = {
    ArrowRight: (selected.value + 1) % total,
    ArrowLeft: (selected.value + total - 1) % total,
    Home: 0, End: total - 1,
  };
  if (next[event.key] === undefined) return;
  event.preventDefault();
  select(next[event.key], true);
}

function inspect(id: typeof cases[number]['id']) {
  showJSON.value = false;
  select(cases.findIndex(item => item.id === id), true);
  panel.value?.scrollIntoView({ block: 'center' });
}

defineExpose({ inspect });
</script>

<template>
  <section id="inspector" ref="panel" aria-labelledby="inspector-title"
    :class="{ passed: trace.passed, unknown: trace.unknown, seeking }"
    :style="{ '--progress': progress + '%' }">
    <div class="inspector-head">
      <h2 id="inspector-title"><LoomIcon name="wave" /> Evidence inspector</h2>
      <button id="replay" type="button" :title="replayLabel + ' this trace'" @click="replay">
        <LoomIcon name="replay" /><span>{{ replayLabel }}</span>
      </button>
      <button id="code" class="icon-btn" type="button" :aria-label="codeLabel" :title="codeLabel"
        :aria-pressed="showJSON" @click="seek(100); showJSON = !showJSON">
        <LoomIcon name="code" />
      </button>
    </div>
    <div class="switcher" role="tablist" aria-label="Evidence case" @keydown="navigate">
      <button v-for="(item, index) in cases" :id="'tab-' + item.id" :key="item.id"
        type="button" role="tab" aria-controls="evidence" :aria-selected="index === selected"
        :tabindex="index === selected ? 0 : -1" @click="select(index)">
        {{ item.label }}
      </button>
    </div>
    <div id="evidence" role="tabpanel" tabindex="0" :aria-labelledby="'tab-' + active.id">
      <div class="display">
        <pre v-if="showJSON" id="json" :key="active.id" tabindex="0" aria-label="Illustrative evidence as JSON"><template
          v-for="(piece, index) in trace.json" :key="index"><strong v-if="index % 2">{{ piece }}</strong><span v-else>{{ piece }}</span></template></pre>
        <div v-else id="trace">
          <div class="lane-labels">
            <div v-for="lane in lanes" :key="lane.name" class="lane">
              <LoomIcon :name="lane.icon" /><span>{{ lane.name }}</span>
            </div>
          </div>
          <div class="plot" title="Drag to inspect each event">
            <div class="ruler"></div>
            <div class="boundary"><span>{{ trace.marker }}</span></div>
            <svg viewBox="0 0 400 210" preserveAspectRatio="none" class="rails" aria-hidden="true">
              <path class="guide" d="M0 35H400M0 105H400M0 175H400" />
              <g id="routes">
                <path class="line first" d="M0 35H56" />
                <path class="line second" d="M56 35C56 81 106 105 148 105" />
                <path class="line third" d="M148 105C148 148 195 175 240 175" />
              </g>
            </svg>
            <div v-for="(lane, index) in lanes" :key="lane.name" class="signal"
              :class="lane.position" :hidden="index >= stage">
              <i></i><b>{{ trace.signals[index] }}</b>
            </div>
            <div class="playhead"></div>
            <input id="scrub" type="range" min="0" max="100" step="1" :value="progress"
              aria-label="Scrub through the illustrative trace" :aria-valuetext="step.title + '. ' + step.note"
              @input="seek(($event.target as HTMLInputElement).valueAsNumber)">
          </div>
        </div>
      </div>
      <section class="verdict" aria-live="polite" aria-atomic="true">
        <div id="status">
          <LoomIcon :name="seeking ? 'wave' : trace.passed ? 'checkCircle' : 'xCircle'" />
          <b>{{ seeking ? 'Tracing' : active.status }}</b>
        </div>
        <div><h3>{{ step.title }}</h3><p>{{ step.note }}</p></div>
      </section>
      <div class="source">
        <a :href="trace.upstream ?? withBase('/guide/quick-start.html')">
          <LoomIcon v-if="trace.upstream" name="github" /><span>{{ trace.source }}</span><LoomIcon name="up" />
        </a>
        <span id="meta">{{ trace.meta }}</span>
      </div>
    </div>
  </section>
</template>

<style scoped src="./evidence.css"></style>
