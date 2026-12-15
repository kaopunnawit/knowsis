<script setup lang="ts">
import { PROVIDERS } from '@knowsis/ai';
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue';
import LocalReport from './LocalReport.vue';
import { automaticRunsOn, canWrite, missing, roles, stuck, unlisted } from '../ai.ts';
import { APP_DOWNLOAD } from '../app-download.ts';
import { CHATGPT_WAY, plan, signInPlan, signOutPlan, unplacedNote } from '../chatgpt.ts';
import { REACH, detectCompanion, local, oldApp, oldAppCause } from '../companion.ts';
import { KEY_ROWS, type KeyProvider, OLLAMA_ADDRESS, drafts, found, report, save, saveLocal, setup, tests } from '../connections.ts';

// `warn`: closing the question with nothing connected warns first, as it does until the tab chooses to look around.
const props = defineProps<{ warn: boolean }>();
const emit = defineEmits<{ close: []; lookAround: [] }>();

// The question of how to connect an AI (#399). Each way drives the AI connections screen's own sign-in, local model and
// key parts, and the dialog keeps nothing of its own.
const WAYS = [
  { id: 'chatgpt', ...CHATGPT_WAY },
  { id: 'key', name: 'An API key', who: 'For people with an API key from Anthropic, Google, OpenAI or OpenRouter.' },
  { id: 'local', name: PROVIDERS.local, who: 'For private or offline work. Needs a powerful computer, and making material can take a long time.' },
] as const;
type Way = (typeof WAYS)[number];
const connectEl = ref<HTMLDialogElement>();
const warnEl = ref<HTMLDialogElement>();
const way = ref<Way>();
const keyFor = ref<KeyProvider>('anthropic');
const tested = computed(() => (way.value?.id === 'local' ? 'local' : keyFor.value));
const busy = computed(() => tests[tested.value] === 'testing');

// The keyboard goes back where it was before the question or, when that is gone (as a link that asked from another
// screen is), to the screen's heading.
const before = document.activeElement;
// Keys still being typed into a field as the question opens are not meant for it. So the keyboard then starts on its
// heading, where a Space or an Enter chooses nothing, and not on its first way (#431).
const typing = before instanceof HTMLElement && before.matches('input, textarea, select, [contenteditable]');
async function open(first = false) {
  way.value = undefined;
  await nextTick();
  connectEl.value?.showModal();
  if (first && typing) connectEl.value?.querySelector('h2')?.focus();
}
onMounted(() => open(true));
// Closing the question while nothing connected can write ("Not now", "Close" or Escape) warns first (#411, #431).
function closed() {
  if (!props.warn || canWrite.value) return finish();
  warnEl.value!.returnValue = '';
  warnEl.value!.showModal();
}
// The warning's first button goes back to the question; its other button, and Escape, look around without an AI.
function warned() {
  if (warnEl.value!.returnValue === 'connect') return void open();
  emit('lookAround');
  finish();
}
function finish() {
  emit('close');
  if (before instanceof HTMLElement) before.focus();
  if (document.activeElement && document.activeElement !== document.body) return;
  const heading = document.querySelector<HTMLElement>('main h1');
  heading?.setAttribute('tabindex', '-1');
  heading?.focus();
}
async function step(to: Way | undefined) {
  const left = way.value;
  way.value = to;
  if (to?.id === 'chatgpt') void detectCompanion();
  await nextTick();
  connectEl.value?.querySelector<HTMLElement>(to ? 'h3' : `[data-way="${left?.id}"]`)?.focus();
}
// The Knowsis App started while the ChatGPT way waits for it is noticed when the person comes back to this page.
const askAgain = () => way.value?.id === 'chatgpt' && (!local.version || oldApp.value) && void detectCompanion();
window.addEventListener('focus', askAgain);
onUnmounted(() => window.removeEventListener('focus', askAgain));

const done = computed(() => {
  // Done once the models a check asks have answered, so the line says what the Roles became.
  if (way.value?.id === 'chatgpt') return plan.usable && !found.chatgpt?.busy;
  const t = way.value && tests[tested.value];
  return typeof t === 'object' && t.ok && !(way.value?.id === 'local' && found.local?.busy);
});
const and = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words[0]);
// The screen's own notes point at its Roles table; inside the dialog, the table is behind it.
const planLine = computed(() => plan.note ?? found.chatgpt?.said ?? (unplacedNote(roles.value) && 'Knowsis has not seen this plan’s models write yet, so Automatic gives them no Role. To use the plan, close this and choose Check models, or pick one of its models for each Role in the Roles table.'));
const doneLine = computed(() =>
  missing.value.length
    ? `Connected, but your Roles also run on ${and(missing.value)}, which ${missing.value.length > 1 ? 'are' : 'is'} not connected. Close this and connect ${missing.value.length > 1 ? 'them' : 'it'}, or pick another Preset.`
    : unlisted.value.length
      ? `Connected, but your Roles use ${and(unlisted.value)}, which your local model server did not list. Download ${unlisted.value.length > 1 ? 'them' : 'it'}, or close this and pick another Preset.`
      : stuck.value.length
        ? `Connected, but nothing you connected can fill the ${and(stuck.value)} yet. Close this and pick a model in the Roles table, or connect another AI.`
        : automaticRunsOn.value
          ? `Connected. Automatic now runs on ${automaticRunsOn.value}. Change it under Advanced in AI connections.`
          : 'Connected. Knowsis can make a handout now.',
);
</script>

<template>
  <dialog ref="connectEl" class="sheet pad ask connect" aria-labelledby="connect-h" @close="closed">
    <div class="stack">
      <h2 id="connect-h" tabindex="-1">How do you want to connect an AI?</h2>
      <template v-if="!way">
        <button v-for="(w, i) in WAYS" :key="w.id" class="way sheet" :class="{ recommended: i === 0 }" type="button" :data-way="w.id" :autofocus="i === 0" @click="step(w)">
          <span><b>{{ w.name }}</b> <span v-if="i === 0" class="tag recommended">Recommended</span></span><span class="meta">{{ w.who }} {{ w.id === 'chatgpt' ? oldAppCause : '' }}</span>
        </button>
        <div class="actions"><button class="btn btn-quiet" type="button" @click="connectEl?.close()">Not now</button></div>
      </template>
      <template v-else>
        <h3 tabindex="-1">{{ way.name }}</h3>
        <template v-if="way.id === 'chatgpt'">
          <p v-if="local.reach">{{ REACH[local.reach] }}</p>
          <template v-else-if="local.checked && (!local.version || oldApp)">
            <p v-if="oldApp">{{ oldApp }}</p>
            <p v-else>The Knowsis App is not running on this computer. {{ APP_DOWNLOAD.words }}, then come back to this page. {{ APP_DOWNLOAD.firstRun }}</p>
            <template v-if="APP_DOWNLOAD.steps.length">
              <b>{{ APP_DOWNLOAD.stepsTitle }}</b>
              <ol class="first-run"><li v-for="step in APP_DOWNLOAD.steps" :key="step">{{ step }}</li></ol>
            </template>
            <a class="btn" :href="APP_DOWNLOAD.href">{{ APP_DOWNLOAD.button }}</a>
          </template>
          <p v-if="planLine" class="meta" role="status">{{ planLine }}</p>
          <div class="actions">
            <button v-if="plan.state === 'in'" class="btn" type="button" aria-label="Sign out of ChatGPT" @click="signOutPlan">Sign out</button>
            <button v-else class="btn" type="button" :disabled="!local.version || !!oldApp || plan.state === 'waiting'" @click="signInPlan">Continue with ChatGPT</button>
          </div>
        </template>
        <form v-else-if="way.id === 'local'" @submit.prevent="saveLocal">
          <p>Press Save and test to look for a model server on this computer, such as Ollama or LM Studio. If something is missing, the steps to set it up follow. Ollama’s address is {{ OLLAMA_ADDRESS }}. For LM Studio, paste LM Studio’s own address.</p>
          <label class="field">Model server address<input v-model="drafts.local" class="select mono" type="url" spellcheck="false" /></label>
          <div class="actions"><button class="btn" type="submit" :disabled="busy">Save and test</button></div>
          <LocalReport :report="report('local')" :setup="setup" />
          <p v-if="found.local" class="meta" role="status">{{ found.local.said }}</p>
        </form>
        <form v-else @submit.prevent="save(keyFor)">
          <p>A Claude Pro or Google AI Pro plan does not include an API key: a key is made in the provider’s developer console and billed apart from the plan.</p>
          <label class="field">Provider
            <select v-model="keyFor" class="select">
              <option v-for="row in KEY_ROWS" :key="row.provider" :value="row.provider">{{ PROVIDERS[row.provider] }}</option>
            </select>
          </label>
          <label class="field">{{ PROVIDERS[keyFor] }} API key
            <input v-model="drafts[keyFor]" class="select" type="password" autocomplete="off" spellcheck="false" placeholder="Paste your API key" />
          </label>
          <div class="actions">
            <a class="btn btn-quiet" :href="KEY_ROWS.find((r) => r.provider === keyFor)!.keysAt" target="_blank" rel="noopener">Get a key</a>
            <button class="btn" type="submit" :disabled="busy || !drafts[keyFor]?.trim()">Save and test</button>
          </div>
          <p v-if="report(keyFor)" class="meta" role="status">{{ report(keyFor) }}</p>
        </form>
        <p v-if="busy && way.id !== 'chatgpt'" class="meta" role="status">Testing…</p>
        <p v-if="done" class="done inset" role="status">{{ doneLine }}</p>
        <div class="actions">
          <button class="btn btn-quiet" type="button" @click="step(undefined)">Back</button>
          <button class="btn" :class="{ 'btn-primary': done && canWrite }" type="button" @click="connectEl?.close()">{{ done && canWrite ? 'Done' : 'Close' }}</button>
        </div>
      </template>
    </div>
  </dialog>

  <dialog ref="warnEl" class="sheet pad ask" aria-labelledby="warn-h" @close="warned">
    <form method="dialog">
      <h2 id="warn-h">Knowsis cannot make new material without an AI</h2>
      <p>A handout, a deck, a case, a spot test, a Playground app, and a lecture’s chapters, summary and quiz each need an AI connection.</p>
      <p>
        You can still read the Guide, open the examples on Examples, and open the finished material on For MDCU. To
        connect one later, choose AI connections in the sidebar, or under the Menu button on a phone.
      </p>
      <div class="actions">
        <button class="btn btn-primary" value="connect" autofocus>Connect an AI</button>
        <button class="btn" value="look">Look around without an AI</button>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
.stack { display: flex; flex-direction: column; gap: 10px; }
.connect { width: min(520px, calc(100vw - 32px)); }
.connect .meta { font-size: 13.5px; color: var(--ink-2); }
.way { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; padding: 12px 14px; border-radius: 8px; color: var(--ink); font: inherit; text-align: left; cursor: pointer; }
.way:hover { border-color: var(--ink-2); }
.field { display: flex; flex-direction: column; gap: 6px; }
</style>
