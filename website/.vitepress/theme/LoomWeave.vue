<script setup lang="ts">
// The same two bundles of threads frame the trace and the closing call to action.
const threads = Array.from({ length: 43 }, (_, index) => {
  const t = index / 42;
  const at = (start: number, delta: number) => +(start + delta * t).toFixed(2);
  return {
    opacity: (0.13 + 0.47 * Math.sin(Math.PI * t) ** 1.3).toFixed(4),
    path: [
      'M0', at(466, -85), 'C140', at(470, -80), 170, at(720, -168), 386, at(640, -105),
      'S650', at(284, -95), 803, at(173, 174), 'S1000', at(200, 182), 1150, at(18, 83),
      'M0', at(325, 162), 'C330', at(375, -25), 387, at(112, -74), 570, at(152, -72),
      'S780', at(428, 170), 1150, at(435, -95),
    ].join(' '),
  };
});
</script>

<template>
  <svg class="weave" aria-hidden="true" viewBox="0 0 1100 740" preserveAspectRatio="none">
    <path v-for="thread in threads" :key="thread.path" :d="thread.path" :opacity="thread.opacity" />
  </svg>
</template>
