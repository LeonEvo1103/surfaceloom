<script setup lang="ts">
defineProps<{ name: string }>();
</script>

<template>
  <svg class="icon" :class="'i-' + name" aria-hidden="true">
    <use :href="'#loom-' + name" />
  </svg>
</template>
