<script setup lang="ts">
import { PROVIDERS, canRead, findModel } from '@knowsis/ai/catalog';
import { computed, ref, shallowRef, watch } from 'vue';
import { RouterLink } from 'vue-router';
import ExampleCard from '../components/ExampleCard.vue';
import PillarArt from '../components/PillarArt.vue';
import { CONNECT, ai, anyConnection, appTranscribes, doing, knowsisClaudeRuns, missing, stuck, unfilled, unlisted } from '../ai.ts';
import { DIGESTED, KNOWSIS, PROMAX } from '../brand.ts';
import { plan } from '../chatgpt.ts';
import { IN_APP, oldAppCause } from '../companion.ts';
import { GALLERY, type Kind } from '../gallery.ts';
import { hosted } from '../hosted.ts';
import type { AnyJob } from '../job-zip.ts';
import { SAMPLES } from '../samples.ts';

// Automatic names only what is connected, so a Role it cannot fill is the thing to say (`stuck`). The transcriber stops
// only a Lecture link, so it is a note on Ready, not a stop.
const noTranscriber = computed(() => unfilled.value.includes('transcriber'));
// What stops a sample handout first, or undefined when one can run. The status line says it; the samples wait for it.
const stop = computed(() =>
  !anyConnection.value ? 'connect' : missing.value.length ? 'missing' : unlisted.value.length ? 'unlisted' : stuck.value.length ? 'stuck' : undefined,
);

// The plan lists a model the catalog does not know and no check has seen read a picture, so checking may fill what is stuck.
const planToCheck = computed(() => plan.usable && ai.choices.planModels.some((model) => !findModel({ provider: 'chatgpt', model }) && !canRead({ provider: 'chatgpt', model }, 'image', ai.choices.checks)));

// A Role pinned to the plan is "not connected" while the Knowsis App is too old for it (companion.ts), and that is why.
const oldPlan = computed(() => (missing.value.includes(PROVIDERS.chatgpt) ? oldAppCause.value : undefined));

// The Knowsis App's Studio is at an address of its own, so what a person saved on the website is not here (ADR 0007).
// Home says so until they close the note.
const FROM_WEBSITE = 'knowsis.fromWebsiteSeen';
const fromWebsite = ref(IN_APP && localStorage.getItem(FROM_WEBSITE) === null);
function seen() {
  localStorage.setItem(FROM_WEBSITE, '1');
  fromWebsite.value = false;
}

const example = (kind: Kind) => GALLERY.examples.find((e) => e.kind === kind);
// The three ways to start from a lecture, in the README's order. Each accent is one of the handout template's subject colours.
const PILLARS = [
  { id: 'lecture', accent: 'resp', to: '/lecture', name: DIGESTED, from: 'From a lecture video', gets: 'Captions, chapters, a summary, and a quiz that jumps to the moment each idea was taught.', example: undefined },
  { id: 'deck', accent: 'ns', to: '/tutoring', name: 'Peer Tutoring Studio', from: 'From handouts and past papers', gets: 'A student deck, a tutor deck and print-ready PDFs, built around the questions the exam asks.', example: example('deck') },
  { id: 'handout', accent: 'cvs', to: '/handout', name: PROMAX, from: 'From a lecture PDF', gets: 'A GoodNotes-ready handout: cited bullets, terms to tape over, diagrams and past-paper items.', example: example('handout') },
] as const;
const TOOLS = [
  { to: '/case', name: 'Case presentation', line: 'An interactive case deck with a tutor view.' },
  { to: '/spot', name: 'Spot test', line: 'A printable spot test from an answer key.' },
  { to: '/playground', name: 'Playground', line: 'A game or study tool from an idea in plain words.' },
];
// One finished example of four kinds; each feature's start screen and Examples have the rest.
const shots = (['handout', 'deck', 'case', 'game'] as const).flatMap((kind) => example(kind) ?? []);

// The newest three Jobs to continue, and what the made ones add up to; read again when this tab stores or removes a Job.
const recent = ref<AnyJob[]>([]);
const made = ref<string>();
const jobs = shallowRef<typeof import('../jobs.ts')>();
void import('../jobs.ts').then((store) => (jobs.value = store));
// Asked for now, beside the Job store, so the rows do not wait a round trip more for them.
const [numbers, status] = [import('../numbers.ts'), import('../status.ts')];
watch(
  () => jobs.value?.stored.value,
  async () => {
    if (!jobs.value) return;
    const [all, { madeJobs, madeLine }, { stoppedByYou }] = await Promise.all([jobs.value.listAllJobs(), numbers, status]);
    // A Job the person stopped waits for them on its own screen; Home does not offer to continue it.
    recent.value = all.filter((job) => !stoppedByYou(job)).slice(0, 3);
    made.value = madeLine(madeJobs(all));
  },
);
</script>

<template>
  <header class="hero">
    <p class="eyebrow">{{ KNOWSIS }} Studio</p>
    <h1>What do you want to make today?</h1>
    <p class="lede">Start from your own lecture. Every claim cites its source, a model checks it, and nothing is shared until you approve it.</p>
    <!-- Nothing is said until the site has answered whether Claude runs on Knowsis's account, so nobody there sees "First step". -->
    <p class="status">
      <template v-if="hosted.state === 'checking'" />
      <template v-else-if="knowsisClaudeRuns"><span class="v v-ok">Ready</span><span>Every Role runs on Knowsis’s Claude, so there is nothing to connect.<template v-if="IN_APP"> Your own AI takes over once you connect one.</template> Tap a sample to watch a handout build.<template v-if="noTranscriber"> A Lecture link needs the Knowsis App, which transcribes on this computer.</template><template v-else-if="appTranscribes"> The Knowsis App transcribes a lecture on this computer.</template></span></template>
      <template v-else-if="stop === 'connect'"><span class="v v-warn">First step</span><span>No AI is connected yet. {{ oldAppCause }} <RouterLink :to="CONNECT">Connect an AI</RouterLink> with your ChatGPT plan, a key or a local model.</span></template>
      <template v-else-if="stop === 'missing'"><span class="v v-warn">One more step</span><span>Your models run on {{ missing.join(' and ') }}, which {{ missing.length > 1 ? 'are' : 'is' }} not connected. {{ oldPlan }} <RouterLink to="/connections">Connect {{ missing.length > 1 ? 'them' : 'it' }} or pick another Preset</RouterLink>.</span></template>
      <template v-else-if="stop === 'unlisted'"><span class="v v-warn">One more step</span><span>Your Roles use {{ new Intl.ListFormat('en-GB').format(unlisted) }}, which your local model server did not list at its last test. <RouterLink to="/connections">Test it again, download {{ unlisted.length > 1 ? 'them' : 'it' }} or pick another Preset</RouterLink>.</span></template>
      <template v-else-if="stop === 'stuck'"><span class="v v-warn">One more step</span><span>Nothing you connected can fill the {{ stuck.length > 1 ? `${stuck.slice(0, -1).join(', ')} and ${stuck.at(-1)}` : stuck[0] }}. <RouterLink to="/connections">{{ planToCheck ? 'Check your plan’s models, connect another AI' : 'Connect another AI' }} or test your local model</RouterLink>.</span></template>
      <template v-else><span class="v v-ok">Ready</span><span>{{ doing('writer') }}, {{ doing('verifier') }}.<template v-if="noTranscriber"> No transcriber yet: a Lecture link needs a Google Gemini key, or the Knowsis App, which transcribes on this computer.</template><template v-else-if="appTranscribes"> The Knowsis App transcribes a lecture on this computer.</template></span></template>
    </p>
    <p class="meta"><RouterLink to="/guide">New here? See how Knowsis works</RouterLink></p>
    <p v-if="fromWebsite" class="inset">
      Used Knowsis on the website before? What you saved there stays in that browser: Jobs, API keys and settings. To bring a Job here,
      use Export ZIP on the website’s All Jobs, then Import ZIP on <RouterLink to="/library">All Jobs</RouterLink> here. Type keys again on
      AI connections. A ChatGPT sign-in belongs to the Knowsis App, so it is here already.
      <button class="btn btn-quiet" type="button" @click="seen">Got it</button>
    </p>
    <p v-if="hosted.state !== 'checking' && !stop" class="try">
      <span>Try a sample handout:</span>
      <RouterLink v-for="s in SAMPLES" :key="s.id" class="btn" :to="{ path: '/handout', query: { sample: s.id } }" :aria-label="`Try the ${s.label} sample handout`">{{ s.label }}</RouterLink>
    </p>
    <p v-if="made" class="made">{{ made }}</p>
  </header>

  <section aria-labelledby="pillars-h">
    <h2 id="pillars-h" class="sr">Start from a lecture</h2>
    <ul class="pillars">
      <li v-for="p in PILLARS" :key="p.id" class="pillar" :data-subject="p.accent">
        <PillarArt :pillar="p.id" />
        <p class="eyebrow">{{ p.from }}</p>
        <h3>{{ p.name }}</h3>
        <p class="muted">{{ p.gets }}</p>
        <div class="actions">
          <RouterLink class="btn btn-primary" :to="p.to" :aria-label="`Start ${p.name}`">Start</RouterLink>
          <a v-if="p.example" class="btn" :href="p.example.url" target="_blank" rel="noopener">See an example<span class="sr"> of {{ p.name }}: {{ p.example.title }} (opens in a new tab)</span></a>
        </div>
      </li>
    </ul>
  </section>

  <section class="section" aria-labelledby="tools-h">
    <h2 id="tools-h">More tools</h2>
    <div class="sheet rows">
      <RouterLink v-for="t in TOOLS" :key="t.to" class="row" :to="t.to">
        <b>{{ t.name }}</b><span class="tag">Preview</span><span class="meta">{{ t.line }}</span>
      </RouterLink>
    </div>
  </section>

  <section v-if="recent.length" class="section" aria-labelledby="continue-h">
    <h2 id="continue-h">Continue</h2>
    <div class="sheet rows">
      <div v-for="job in recent" :key="job.id" class="row">
        <div class="what"><b>{{ jobs!.jobTitle(job) }}</b><span class="meta">{{ jobs!.JOB_KIND[job.kind] }}</span></div>
        <RouterLink class="btn" :to="{ path: jobs!.JOB_SCREEN[job.kind], query: { job: job.id } }" :aria-label="`Open ${jobs!.jobTitle(job)}`">Open</RouterLink>
      </div>
    </div>
  </section>

  <section class="section" aria-labelledby="examples-h">
    <div class="section-h">
      <h2 id="examples-h">Finished examples</h2>
      <RouterLink class="btn" to="/misc">Cases, games and flashcards</RouterLink>
    </div>
    <ul class="shots">
      <li v-for="e in shots" :key="e.id">
        <ExampleCard :example="e" />
      </li>
    </ul>
  </section>
</template>

<style scoped>
/* The four examples sit four, two or one to a line, never three and one: under 864 px a card's least width is half the
   line. The large factor makes the switch happen within a hundredth of a pixel. */
.shots { grid-template-columns: repeat(auto-fit, minmax(max(204px, min(50% - 8px, (864px - 100%) * 99999)), 1fr)); }
.section-h { align-items: center; }
</style>
