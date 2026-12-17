<script setup lang="ts">
import { RouterLink } from 'vue-router';
import { DIGESTED, PROMAX } from '../brand.ts';
import { HOW, START, shown } from '../how.ts';

const PILLARS = [
  { id: 'lecture', name: DIGESTED, to: '/lecture', link: `Open ${DIGESTED}` },
  { id: 'deck', name: 'Peer Tutoring Studio', to: '/tutoring', link: 'Open Peer Tutoring Studio' },
  { id: 'handout', name: PROMAX, to: '/handout', link: `Open ${PROMAX}` },
] as const;
</script>

<template>
  <header class="head">
    <div>
      <h1>Guide</h1>
      <p class="lede">Five steps from nothing to a finished handout, then how {{ DIGESTED }}, Peer Tutoring Studio and {{ PROMAX }} work.</p>
    </div>
  </header>

  <section class="section" aria-labelledby="start-h">
    <h2 id="start-h">Start here</h2>
    <div class="sheet pad">
      <ol class="walk">
        <li v-for="step in START.map(shown)" :key="step.title">
          <b>{{ step.title }}</b>
          <span>{{ step.text }}</span>
          <RouterLink :to="step.to">{{ step.link }}</RouterLink>
        </li>
      </ol>
    </div>
  </section>

  <section class="section" aria-labelledby="pillars-h">
    <h2 id="pillars-h">How each pillar works</h2>
    <section v-for="p in PILLARS" :key="p.id" class="sheet pad" :aria-labelledby="`how-${p.id}`">
      <h3 :id="`how-${p.id}`">{{ p.name }}</h3>
      <ol class="walk">
        <li v-for="step in HOW[p.id].map(shown)" :key="step.title"><b>{{ step.title }}</b> <span>{{ step.text }}</span></li>
      </ol>
      <RouterLink class="open" :to="p.to">{{ p.link }}</RouterLink>
    </section>
  </section>
</template>

<style scoped>
.sheet { max-width: 76ch; }
.walk { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 12px; color: var(--ink-2); overflow-wrap: anywhere; }
.walk b { display: block; color: var(--ink); }
.walk li > a { display: block; margin-top: 4px; }
section.sheet { margin-top: 12px; }
section.sheet h3 { margin: 0 0 12px; }
.open { display: inline-block; margin-top: 12px; }
</style>
