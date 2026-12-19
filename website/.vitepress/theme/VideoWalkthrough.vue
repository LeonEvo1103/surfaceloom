<script setup lang="ts">
import { ref } from 'vue';
import LoomIcon from './LoomIcon.vue';

const videoId = 'MxbEaZITld0';
const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
const embedUrl = `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0`;

const playing = ref(false);
const posterSrc = ref(`https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`);

function fallbackPoster() {
  if (!posterSrc.value.includes('hqdefault.jpg')) {
    posterSrc.value = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  } else {
    posterSrc.value = '';
  }
}
</script>

<template>
  <div class="walkthrough-card">
    <div class="walkthrough-copy">
      <p class="eyebrow"><i class="slashes"></i>2-MIN WALKTHROUGH · YOUTUBE</p>
      <h3>See the Stop race in action.</h3>
      <p>
        See how SurfaceLoom reconciles live browser UI state, closed tool ledgers, and independent
        out-of-band HTTP probes—plus how Verdict Ledger blocks fake greens from AI-written tests.
      </p>
      <div class="walkthrough-actions">
        <button
          v-if="!playing"
          type="button"
          class="button secondary"
          @click="playing = true"
        >
          Play walkthrough <LoomIcon name="play" />
        </button>
        <a class="text-link" :href="watchUrl" target="_blank" rel="noopener noreferrer">
          Open on YouTube <LoomIcon name="up" />
        </a>
      </div>
    </div>

    <div class="walkthrough-frame">
      <iframe
        v-if="playing"
        :src="embedUrl"
        title="SurfaceLoom 2-minute walkthrough"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
        allowfullscreen
      />
      <button
        v-else
        type="button"
        class="walkthrough-poster"
        aria-label="Play SurfaceLoom 2-minute walkthrough video"
        @click="playing = true"
      >
        <img
          v-if="posterSrc"
          :src="posterSrc"
          alt="SurfaceLoom 2-minute walkthrough video thumbnail"
          loading="lazy"
          decoding="async"
          @error="fallbackPoster"
        />
        <span class="walkthrough-play-badge" aria-hidden="true">
          <LoomIcon name="play" />
        </span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.walkthrough-card {
  display: grid;
  grid-template-columns: .89fr 1.11fr;
  gap: 24px 5%;
  align-items: center;
  margin-top: clamp(36px, 4vw, 62px);
  padding: clamp(18px, 3vw, 38px);
  border: 1px solid var(--rim);
  border-radius: 16px;
  background: var(--card);
}
.walkthrough-copy h3 { font-size: clamp(24px, 2.25vw, 32px); line-height: 1.2; font-weight: 550; letter-spacing: -.04em; margin: 14px 0; }
.walkthrough-copy p:not(.eyebrow) { font-size: 15px; line-height: 1.65; color: var(--sub); }
.walkthrough-actions { display: flex; flex-wrap: wrap; gap: 12px 22px; align-items: center; margin-top: 22px; }
.walkthrough-frame {
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 9;
  border: 1px solid var(--line);
  background: var(--inset);
  border-radius: 9px;
  overflow: hidden;
}
.walkthrough-frame iframe, .walkthrough-poster, .walkthrough-poster img {
  position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; border: 0;
}
.walkthrough-poster { display: grid; place-items: center; }
.walkthrough-frame:focus-within { outline: 2px solid var(--accent); outline-offset: 4px; }
.walkthrough-play-badge {
  position: relative; width: 58px; height: 58px; border-radius: 50%; background: var(--cta);
  color: var(--cta-text); display: grid; place-items: center; box-shadow: var(--lift);
  transition: transform .18s, background-color .18s;
}
.walkthrough-play-badge .icon { font-size: 22px; margin-left: 2px; }
.walkthrough-poster:hover .walkthrough-play-badge { transform: scale(1.06); background: var(--cta-hover); }
@media (max-width: 900px) {
  .walkthrough-card { grid-template-columns: 1fr; }
}
</style>
