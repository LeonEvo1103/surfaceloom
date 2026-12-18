<script setup lang="ts">
import { ref } from 'vue';

const videoId = 'MxbEaZITld0';
const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
const embedUrl = `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0`;

const playing = ref(false);
const posterSrc = ref(`https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`);

function fallbackPoster() {
  if (!posterSrc.value.includes('hqdefault.jpg')) {
    posterSrc.value = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  }
}
</script>

<template>
  <div class="walkthrough-card">
    <div class="walkthrough-copy">
      <p class="walkthrough-eyebrow">2-MIN WALKTHROUGH · YOUTUBE</p>
      <h3>Your AI agent said it stopped. Did it actually stop?</h3>
      <p>
        See how SurfaceLoom reconciles live browser UI state, closed tool ledgers, and independent
        out-of-band HTTP probes—plus how Verdict Ledger blocks fake greens from AI-written tests.
      </p>
      <div class="walkthrough-actions">
        <button
          v-if="!playing"
          type="button"
          class="loom-button secondary walkthrough-play-btn"
          @click="playing = true"
        >
          Play walkthrough <span aria-hidden="true">▶</span>
        </button>
        <a class="loom-text-link" :href="watchUrl" target="_blank" rel="noopener noreferrer">
          Open on YouTube <span aria-hidden="true">↗</span>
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
          :src="posterSrc"
          alt="SurfaceLoom 2-minute walkthrough video thumbnail"
          loading="lazy"
          decoding="async"
          @error="fallbackPoster"
        />
        <span class="walkthrough-play-badge" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="currentColor">
            <path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l11.02-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14Z" />
          </svg>
        </span>
      </button>
    </div>
  </div>
</template>
