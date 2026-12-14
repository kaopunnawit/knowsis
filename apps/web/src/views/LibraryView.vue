<script setup lang="ts">
import { type HandoutJob, PLAN_WAIT, waitingFor } from '@knowsis/pipelines';
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import RunControls from '../components/RunControls.vue';
import { download } from '../files.ts';
import { SAYS, rowSays } from '../halt-words.ts';
import { approveJobPlan, batchHalting, beingRead, current, haltBatch, lockedNotice, runBatch, running, stateLine, turns, unread } from '../handouts.ts';
import { JOB_KIND as KIND, JOB_SCREEN as SCREEN, type Undo, deleteJob, exportJob, importJob, jobTitle as title, listAllJobs } from '../jobs.ts';
import { type AnyJob, fileKeys, zipName } from '../job-zip.ts';
import { haltRun, halting } from '../runs.ts';
import { STAGE_COUNT, stoppedByYou } from '../status.ts';

const jobs = ref<AnyJob[]>([]);
/** What the Library last said. `own` marks what a delete or its Undo said, which the next one that works takes away. */
const notice = ref<{ text: string; failed: boolean; own?: true }>();

onMounted(async () => {
  jobs.value = await listAllJobs();
});
watch(turns, async () => (jobs.value = await listAllJobs()));

const queued = (job: AnyJob): job is HandoutJob & { batch: string } => job.kind === 'handout' && Boolean(job.batch);
const batches = computed(() => {
  const all = new Map<string, HandoutJob[]>();
  for (const job of jobs.value.filter(queued)) all.set(job.batch, [...(all.get(job.batch) ?? []), current(job)]);
  return [...all].map(([id, list]) => ({ id, total: list.length, toRun: list.filter((j) => !waitingFor(j) && !stoppedByYou(j)).length }));
});

/** Starts the batch's runner here, unless another tab has it. */
async function resume(batch: string, retry = false) {
  notice.value = (await runBatch(batch, retry)) ? undefined : { text: 'This batch is running in another tab of Knowsis.', failed: false };
}

async function approve(job: HandoutJob & { batch: string }) {
  const res = await approveJobPlan(job.id);
  jobs.value = await listAllJobs();
  // A batch the person paused or stopped runs again only from Resume the batch.
  const why = batchHalting(job.batch).why;
  if (res === 'approved' && why) {
    await say(`The topic plan of “${title(job)}” is approved. The batch is ${why === 'stop' ? 'stopped' : 'paused'}, so Resume the batch runs it.`);
    // Approve plan is gone from the row, so the keyboard lands on what it did.
    noticeEl.value?.focus({ preventScroll: true });
  } else if (res === 'approved') await resume(job.batch);
  else if (res === 'locked') notice.value = { text: await lockedNotice(job.id, job.batch), failed: false };
}

const progress = (job: AnyJob) => {
  if (job.kind === 'handout') job = current(job);
  const flags = (job.kind === 'handout' || job.kind === 'case' || job.kind === 'spot') && job.flags.length ? ` · ${job.reviews.length} of ${job.flags.length} flags reviewed` : '';
  // A Job of a batch says it was stopped in its own line.
  const stopped = stoppedByYou(job) && !queued(job) ? ' · Stopped by you' : '';
  return `${KIND[job.kind]} · ${job.done.length} of ${STAGE_COUNT[job.kind]} Stages done${flags}${stopped}`;
};

const kind = (job: AnyJob) => KIND[job.kind].toLowerCase();
/** The Job the dialog asks about, and the one the line at the end of the screen is about: deleted, with the way to put it back, or put back. */
const asking = ref<AnyJob>();
const askEl = ref<HTMLDialogElement>();
const gone = shallowRef<{ job: AnyJob; undo: Undo } | { job: AnyJob; undo?: undefined; back: 'restored' | 'present' }>();
const line = computed(() => {
  const now = gone.value;
  if (!now) return '';
  const what = `${kind(now.job)} “${title(now.job)}”`;
  return now.undo ? `Deleted the ${what}.` : now.back === 'restored' ? `Put back the ${what}.` : `The ${what} is already back.`;
});
const undoEl = ref<HTMLButtonElement>();
const undoing = ref(false);
/** True from a press of Undo until the list has settled: the rows take no tap then, so a second tap meant for Undo deletes and opens nothing. */
const settling = ref(false);
let leaves = 0;
let settles = 0;
onUnmounted(() => (clearTimeout(leaves), clearTimeout(settles)));
const noticeEl = ref<HTMLElement>();

/** Says why nothing happened, where the person can see it from any row of the list. */
async function say(text: string, failed = false) {
  notice.value = { text, failed, own: true };
  await nextTick();
  noticeEl.value?.scrollIntoView({ block: 'nearest' });
}

const route = useRoute();
const router = useRouter();
/** True while the dialog asks about a Job whose own screen sent the person here: leaving it unanswered goes back there. */
let fromScreen = false;
// A Job screen's Delete arrives as ?delete=<id>. The id leaves the address, so a reload asks nothing, and the question is a row's.
watch([() => route.query.delete, jobs], async ([id]) => {
  const job = jobs.value.find((j) => j.id === id);
  if (!job) return;
  await router.replace({ query: {} });
  await ask(job, true);
});

function unanswered() {
  const job = asking.value;
  if (!fromScreen || !job) return;
  fromScreen = false;
  // The router keeps the screen the person came from; an address opened by hand has none.
  if (window.history.state?.back) router.back();
  else void router.replace({ path: SCREEN[job.kind], query: { job: job.id } });
}

async function ask(job: AnyJob, screen = false) {
  fromScreen = screen;
  asking.value = job;
  // The dialog opens with its question drawn, so the keyboard starts on Cancel.
  await nextTick();
  askEl.value?.showModal();
}

async function remove() {
  const job = asking.value!;
  fromScreen = false;
  askEl.value?.close();
  const result = await deleteJob(job);
  jobs.value = await listAllJobs();
  if (typeof result !== 'function') {
    const isRead = result === 'running' && job.kind === 'handout' && (await beingRead(job.batch));
    await say(`The ${kind(job)} “${title(job)}” ${isRead ? 'is in a block that is still being read, in this tab or another. Delete it when the block is read.' : result === 'running' ? 'is running. Delete it when the run ends.' : 'was already deleted.'}`);
    // A Job already gone has no row left to hold the keyboard.
    if (result === 'gone') noticeEl.value?.focus({ preventScroll: true });
    return;
  }
  if (notice.value?.own) notice.value = undefined;
  clearTimeout(leaves);
  gone.value = { job, undo: result };
  // The row's own button is gone, so the keyboard lands on the way back.
  await nextTick();
  undoEl.value?.focus();
}

async function undo() {
  const was = gone.value;
  if (!was?.undo || undoing.value) return;
  const what = `The ${kind(was.job)} “${title(was.job)}”`;
  undoing.value = true;
  clearTimeout(settles);
  settling.value = true;
  try {
    let back: Awaited<ReturnType<Undo>>;
    try {
      back = await was.undo();
    } catch (e) {
      await say(`${what} could not be put back: ${e instanceof Error ? e.message : String(e)} Try Undo again.`, true);
      undoEl.value?.focus({ preventScroll: true });
      return;
    }
    if (back === 'locked') {
      await say(`${what} is in use in another tab. Try Undo again.`);
      undoEl.value?.focus({ preventScroll: true });
      return;
    }
    // A delete made while this Undo ran keeps its own line.
    if (gone.value === was) {
      gone.value = { job: was.job, back };
      leaves = window.setTimeout(() => (gone.value = undefined), 4000);
    }
    if (notice.value?.own) notice.value = undefined;
    jobs.value = await listAllJobs();
    // The keyboard goes to the row, not to a link in it: Enter held down on Undo opens nothing.
    await nextTick();
    document.getElementById(`job-${was.job.id}`)?.focus();
  } finally {
    // The list is drawn by now, so the wait runs from the moment the row is back.
    undoing.value = false;
    settles = window.setTimeout(() => (settling.value = false), 700);
  }
}

async function exportZip(job: AnyJob) {
  notice.value = undefined;
  try {
    download(zipName(job), await exportJob(job));
  } catch (e) {
    notice.value = { text: e instanceof Error ? e.message : String(e), failed: true };
  }
}

async function importZip(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const kept = await importJob(file, (job) =>
      confirm(`This browser already has the ${KIND[job.kind].toLowerCase()} "${title(job)}". Replace it with the one in the ZIP? Its Stage, flags and reviews are replaced too.`),
    );
    notice.value = { text: kept ? `Imported the ${KIND[kept.kind].toLowerCase()} "${title(kept)}".` : 'Nothing was imported.', failed: false };
    jobs.value = await listAllJobs();
  } catch (e) {
    notice.value = { text: e instanceof Error ? e.message : String(e), failed: true };
  }
}
</script>

<template>
  <header class="head">
    <div>
      <h1>Library</h1>
      <p class="lede">
        Every handout, deck and lecture in this browser, and what still needs a person's review before classmates see it.
      </p>
    </div>
  </header>

  <section class="section" aria-labelledby="jobs-h">
    <div class="section-h">
      <h2 id="jobs-h">Your Jobs</h2>
      <label class="btn">Import ZIP<input class="sr" type="file" accept=".zip,application/zip" @change="importZip" /></label>
    </div>
    <p v-if="notice" ref="noticeEl" tabindex="-1" class="inset" :class="{ err: notice.failed }" :role="notice.failed ? 'alert' : 'status'">{{ notice.text }}</p>
    <p v-if="unread.length" class="inset err" role="alert">Not queued, because the PDF could not be read: {{ unread.join('; ') }}</p>
    <div class="sheet rows" :class="{ settling }">
      <div v-for="batch in batches" :key="batch.id" class="row" tabindex="-1">
        <div class="what">
          <b>Batch of {{ batch.total }} handouts</b>
          <span class="meta">{{ batch.toRun }} still to run here, {{ batch.total - batch.toRun }} waiting for you</span>
        </div>
        <span v-if="running.has(batch.id)" class="tag">Running</span>
        <RunControls name="the batch" :turn="batchHalting(batch.id)" :says="SAYS.batch" @pause="haltBatch(batch.id, 'pause')" @stop="haltBatch(batch.id, 'stop')" />
        <button v-if="!running.has(batch.id) && batch.toRun" class="btn btn-primary" type="button" @click="resume(batch.id, true)">Resume the batch</button>
      </div>
      <div v-for="job in jobs" :id="`job-${job.id}`" :key="job.id" class="row" tabindex="-1">
        <div class="what">
          <b>{{ title(job) }}</b>
          <span class="meta">{{ progress(job) }}</span>
          <span v-if="queued(job)" class="meta">{{ stateLine(job) }}</span>
        </div>
        <button v-if="queued(job) && waitingFor(current(job)) === PLAN_WAIT" class="btn btn-primary" type="button" :aria-label="`Approve the topic plan of ${title(job)}`" @click="approve(job)">Approve plan</button>
        <RunControls :name="title(job)" :turn="halting(job.id)" :says="rowSays(job)" @pause="haltRun(job.id, 'pause')" @stop="haltRun(job.id, 'stop')" />
        <RouterLink class="btn btn-quiet" :to="{ path: SCREEN[job.kind], query: { job: job.id } }">Open</RouterLink>
        <button class="btn" type="button" :aria-label="`Export ZIP of ${title(job)}`" @click="exportZip(job)">Export ZIP</button>
        <button class="btn btn-quiet" type="button" :aria-label="`Delete ${title(job)}`" @click="ask(job)">Delete</button>
      </div>
      <p v-if="!jobs.length" class="row muted">No Jobs in this browser yet. Start one from New material, or import a ZIP made on another computer.</p>
    </div>
  </section>

  <dialog ref="askEl" class="sheet pad ask" aria-labelledby="delete-h" @close="unanswered">
    <form v-if="asking" @submit.prevent="remove">
      <h2 id="delete-h">Delete this {{ kind(asking) }}?</h2>
      <p>
        “{{ title(asking) }}” {{ fileKeys(asking).length ? 'and its files are' : 'is' }} removed from this browser.
        <template v-if="'published' in asking && asking.published">Its published page stays online.</template>
      </p>
      <div class="actions">
        <button class="btn" type="button" autofocus @click="askEl?.close()">Cancel</button>
        <button class="btn btn-danger" type="submit">Delete</button>
      </div>
    </form>
  </dialog>
  <!-- Drawn among the Studio's own lines at the bottom of the window, where they stack. -->
  <Teleport defer to="#lines">
    <p v-if="gone" class="toast" role="status">
      {{ line }}
      <button v-if="gone.undo" ref="undoEl" class="btn" type="button" :aria-disabled="undoing" @click="undo">Undo</button>
    </p>
  </Teleport>
</template>

<style scoped>
.err { color: var(--bad); }
.rows.settling { pointer-events: none; }
.row:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
label.btn { position: relative; }
</style>
