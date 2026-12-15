<script setup lang="ts">
import ExampleCard from '../components/ExampleCard.vue';
import SharedExamples from '../components/SharedExamples.vue';
import { GALLERY, byCourse } from '../gallery.ts';

// What is neither a handout nor a deck: the cases, games and flashcards, found the way a student looks for them.
const terms = byCourse(GALLERY.examples.filter((e) => e.kind === 'case' || e.kind === 'game' || e.kind === 'flashcard'));
</script>

<template>
  <header class="head">
    <div>
      <h1>Examples</h1>
      <p class="lede">Interactive cases, games and flashcards, by year, semester and subject. Everything here opens in a new tab.</p>
    </div>
  </header>

  <section v-for="t in terms" :key="t.term" class="section" :aria-labelledby="`term-${t.term}`">
    <h2 :id="`term-${t.term}`">{{ t.label }}</h2>
    <div v-for="(c, i) in t.courses" :key="c.course" class="course" role="group" :aria-labelledby="`course-${t.term}-${i}`">
      <h3 :id="`course-${t.term}-${i}`" class="eyebrow">{{ c.course }}</h3>
      <ul class="shots">
        <li v-for="e in c.examples" :key="e.id"><ExampleCard :example="e" :level="4" /></li>
      </ul>
    </div>
  </section>

  <SharedExamples />
</template>

<style scoped>
.course { display: flex; flex-direction: column; gap: 10px; }
.course + .course { margin-top: 22px; }
</style>
