<script setup lang="ts">
import { GALLERY, byCourse, shareUrl } from '../gallery.ts';
import ExampleCard from './ExampleCard.vue';

// What students offered, from data/gallery.json. A card opens the student's own page, so nothing is copied into the Studio.
// The groups are the Examples screen's: year and semester, then subject, said in one heading.
const groups = byCourse(GALLERY.shared).flatMap((t) => t.courses.map((c) => ({ ...c, label: `${t.label} · ${c.course}` })));
</script>

<template>
  <section class="section" aria-labelledby="shared-h">
    <h2 id="shared-h">Shared by students</h2>
    <p class="muted">Pages that students chose to share. The maintainer opened each page's link when it was listed, but the page is the student's own and can change. Knowsis has not checked any of it fact by fact, so check any medical content yourself.</p>
    <div v-for="(g, i) in groups" :key="g.label" class="course" role="group" :aria-labelledby="`shared-${i}`">
      <h3 :id="`shared-${i}`" class="eyebrow">{{ g.label }}</h3>
      <ul class="shots">
        <li v-for="e in g.examples" :key="e.id">
          <ExampleCard :example="e" :level="4" />
          <p class="by">
            Shared by {{ e.by }}, {{ e.added }}
            <template v-if="e.pdf"> · <a :href="e.pdf" target="_blank" rel="noopener">PDF<span class="sr"> of {{ e.title }} (opens in a new tab)</span></a></template>
          </p>
        </li>
      </ul>
    </div>
    <div class="inset invite">
      <p><template v-if="!groups.length">No student has shared anything yet. </template>Made study material with Knowsis? Publish it, then ask to have it listed here. You need a GitHub account, and nothing is listed until the maintainer has opened your page's link.</p>
      <a class="btn" :href="shareUrl()" target="_blank" rel="noopener">Share with other students<span class="sr"> (opens in a new tab)</span></a>
    </div>
  </section>
</template>

<style scoped>
.course { display: flex; flex-direction: column; gap: 10px; }
li { display: flex; flex-direction: column; gap: 6px; }
li > .shot { flex: 1; }
.by { margin: 0; font-size: 13px; color: var(--ink-2); overflow-wrap: anywhere; }
.invite { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px 24px; }
.invite p { margin: 0; max-width: 64ch; }
</style>
