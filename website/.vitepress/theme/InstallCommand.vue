<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue';
import LoomIcon from './LoomIcon.vue';

const command = 'npx skills add LeonEvo1103/surfaceloom';
const code = ref<HTMLElement>();
const feedback = ref('');
const copied = ref(false);
let reset: number | undefined;

async function copy() {
  window.clearTimeout(reset);
  try {
    await navigator.clipboard.writeText(command);
    copied.value = true;
  } catch {
    // On insecure origins leave the command selected if legacy copy also fails.
    if (!code.value) return;
    const selection = window.getSelection();
    selection?.selectAllChildren(code.value);
    copied.value = false;
    try {
      copied.value = document.execCommand('copy');
    } catch { /* manual copy */ }
    if (copied.value) selection?.removeAllRanges();
  }
  feedback.value = copied.value ? 'Copied!' : 'Command selected. Copy with ⌘C or Ctrl+C.';
  reset = window.setTimeout(() => {
    feedback.value = '';
    copied.value = false;
  }, copied.value ? 1900 : 5000);
}

onBeforeUnmount(() => window.clearTimeout(reset));
</script>

<template>
  <div class="install">
    <span aria-hidden="true">$</span>
    <code ref="code">{{ command }}</code>
    <button id="copy" type="button" class="icon-btn" aria-label="Copy install command"
      title="Copy install command" @click="copy">
      <LoomIcon :name="copied ? 'check' : 'copy'" />
    </button>
    <output id="feedback" aria-live="polite">{{ feedback }}</output>
  </div>
</template>
