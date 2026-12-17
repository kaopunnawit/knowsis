<script setup lang="ts">
import { HOW, shown } from '../how.ts';

// Open on a screen that holds no Job; closed, but still there, when the person starts another. Read once: after that the
// person folds it, and a screen that drops its Job mid-form (Lecture's Check link) must not spring it open over the form.
const props = defineProps<{ pillar: keyof typeof HOW; open: boolean }>();
const open = props.open;
</script>

<template>
  <details class="how" :open="open">
    <summary>How this works</summary>
    <ol>
      <li v-for="step in HOW[pillar].map(shown)" :key="step.title"><b>{{ step.title }}</b> {{ step.text }}</li>
    </ol>
  </details>
</template>
