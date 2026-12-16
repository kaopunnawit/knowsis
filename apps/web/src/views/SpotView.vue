<script setup lang="ts">
import { type LectureSource, SPOT_STAGES, type SpotJob, type SpotStage, jobNumbers, newSpotJob, nextSpotStage, runSpot } from '@knowsis/pipelines';
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import RunControls from '../components/RunControls.vue';
import { gateway, knowsisClaudeRuns } from '../ai.ts';
import RunProgress from '../components/RunProgress.vue';
import { errorText } from '../errors.ts';
import { SPOT_NOTICE, download, printSpotTest } from '../files.ts';
import { SAYS } from '../halt-words.ts';
import { discardFiles, fileBytes, listSpots, opened, putFile, saveSpot, showing, updateJob } from '../jobs.ts';
import { HOSTED_ROUTE, hosted } from '../hosted.ts';
import { slug } from '../job-zip.ts';
import { numbersLine } from '../numbers.ts';
import { renderPdf } from '../pdf.ts';
import { followRun, haltRun, halting, newRun, readDone, runOnce } from '../runs.ts';
import { readSpotPdf, spotHtml, spotPrintLock, spotTitle } from '../spots.ts';
import { stoppedByYou } from '../status.ts';

const stageName = (j: SpotJob) => {
  const stage = nextSpotStage(j);
  return stage && `${STAGE_TEXT[stage][0]}…`;
};
const STAGE_TEXT: Record<SpotStage, [string, string]> = {
  write: ['Answer pages', 'Explain each key answer, and draw its map or table'],
  factcheck: ['Fact-check', 'Check every line blind against the picture and handout pages'],
};

const route = useRoute();
const job = ref<SpotJob>();
showing(job);
const starting = ref(false);
const title = ref('');
const course = ref('');
const chapters = ref('');
const key = ref<File>();
/** The new spot test this screen is reading, or last read; Stop ends the read. */
const reading = ref<string>();
const handouts = ref<File[]>([]);
const busy = ref<string>();
const progress = ref(0);
const error = ref<string>();
const readNote = ref<string>();
const printing = ref(false);
followRun(job, busy, progress, error);
const running = computed(() => Boolean(busy.value));
const next = computed(() => (job.value ? nextSpotStage(job.value) : undefined));
// Shown once the Studio has nothing left to run: the Review of its Flags comes next.
const numbers = computed(() => (job.value && !next.value ? numbersLine(jobNumbers(job.value)) : undefined));
const printLock = computed(() => (job.value ? spotPrintLock(job.value) : ''));
const openFlags = computed(() => job.value?.flags.filter((f) => !job.value!.reviews.some((r) => r.flagId === f.id)).length ?? 0);

// Set once the person starts a spot test here or types or picks anything in its form, so the saved spot tests read as
// the screen opens never replace what they began.
let acted = false;

onMounted(async () => {
  const spots = await listSpots();
  if (!acted) job.value = opened(spots, route.query.job);
});

// The title and the chapters follow the files until the tutor edits them.
const prefilled = { title: '', chapters: '' };
function pickKey(event: Event) {
  key.value = (event.target as HTMLInputElement).files?.[0];
  if (key.value && title.value === prefilled.title) title.value = prefilled.title = spotTitle(key.value.name);
}
function pickHandouts(event: Event) {
  handouts.value = [...((event.target as HTMLInputElement).files ?? [])].filter((f) => f.type === 'application/pdf');
  if (chapters.value === prefilled.chapters) chapters.value = prefilled.chapters = handouts.value.map((f) => f.name.replace(/\.pdf$/i, '')).join('\n');
}

const stageClass = (stage: SpotStage) => (job.value?.done.includes(stage) ? 'step done' : running.value && next.value === stage ? 'step now' : 'step');

function stageNote(stage: SpotStage): string {
  const current = job.value;
  if (!current?.done.includes(stage)) return running.value && next.value === stage && busy.value ? busy.value : STAGE_TEXT[stage][1];
  if (stage === 'write') return `${current.written.filter(Boolean).length} of ${current.stations.length} stations written`;
  const high = current.flags.filter((f) => f.severity === 'high').length;
  return `${current.flags.length} flag${current.flags.length === 1 ? '' : 's'}, ${high} high`;
}

async function start() {
  const names = chapters.value.split('\n').map((c) => c.trim()).filter(Boolean);
  if (!key.value || !handouts.value.length || !title.value.trim() || !course.value.trim() || !names.length) return;
  acted = true;
  error.value = readNote.value = undefined;
  const id = `s-${Date.now().toString(36)}`;
  const read = newRun(id, 'spot', 'Reading the key…');
  reading.value = id;
  try {
    busy.value = `Reading ${key.value.name}`;
    const { stations, unread } = await readSpotPdf(new Uint8Array(await key.value.arrayBuffer()), read.halt?.signal);
    readNote.value = `Read ${stations.length} station${stations.length === 1 ? '' : 's'} of the key.${unread.length ? ` Could not read page${unread.length === 1 ? '' : 's'} ${unread.join(', ')}; ${unread.length === 1 ? 'it is' : 'they are'} left out and listed for you to decide.` : ''}`;
    const input = { title: title.value.trim(), course: course.value.trim(), chapters: names, stations: stations.map(({ page, items }) => ({ page, items })), unread };
    // Refuses a key with nothing to print before any handout is rendered.
    newSpotJob(id, { ...input, sources: [] });
    const sources: LectureSource[] = [];
    for (const [n, file] of handouts.value.entries()) {
      const sourceId = `f${n + 1}`;
      const pages = await renderPdf(new Uint8Array(await file.arrayBuffer()), (done, total) => {
        busy.value = `Rendering ${file.name}: page ${done} of ${total}`;
        progress.value = done / total;
      }, read.halt?.signal);
      for (const p of pages) {
        await putFile(`full:${id}:${sourceId}:${p.info.page}`, p.full);
        await putFile(`view:${id}:${sourceId}:${p.info.page}`, p.view);
      }
      sources.push({ id: sourceId, name: file.name, pageCount: pages.length, pages: pages.map((p) => p.info) });
    }
    for (const s of stations) await putFile(`photo:${id}:${s.page}`, s.photo);
    readDone(read);
    job.value = newSpotJob(id, { ...input, sources });
    starting.value = false;
    key.value = undefined;
    handouts.value = [];
    await saveSpot(job.value);
    await run();
  } catch (e) {
    // A read the person stopped made no Job, and its files go.
    if (read.halt?.signal.aborted) {
      await discardFiles(id);
      readNote.value = undefined;
    } else error.value = errorText(e, 'Reading the key');
    busy.value = undefined;
    read.step = undefined;
  }
}

async function run() {
  const id = job.value?.id;
  if (!id) return;
  error.value = undefined;
  try {
    busy.value = 'Starting…';
    await runOnce(id, { list: listSpots, save: updateJob }, async (current, report) =>
      runSpot(current, {
        gateway: await gateway(),
        photo: (page) => fileBytes(`photo:${id}:${page}`),
        image: (source, page) => fileBytes(`view:${id}:${source}:${page}`),
        ...report,
      }),
      stageName,
    );
  } catch (e) {
    error.value = errorText(e, 'Running the spot test');
  } finally {
    busy.value = undefined;
  }
}

/** One print at a time: a second click while the first is being laid out would open a second print dialog. */
async function print() {
  if (!job.value || printLock.value || printing.value) return;
  printing.value = true;
  error.value = undefined;
  try {
    await printSpotTest(await spotHtml(job.value));
  } catch (e) {
    error.value = errorText(e, 'Printing the spot test');
  } finally {
    printing.value = false;
  }
}

/** One web page file at a time: a second click while the first is being made would save it twice. */
const saving = ref(false);
async function downloadPage() {
  if (!job.value || printLock.value || saving.value) return;
  saving.value = true;
  error.value = undefined;
  try {
    download(`${slug(job.value.title) || 'spot'}-spot-test.html`, await spotHtml(job.value, true), 'text/html');
  } catch (e) {
    error.value = errorText(e, 'Saving the web page');
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <header class="head">
    <div>
      <p class="crumbs"><span>Spot test</span></p>
      <h1>{{ job?.title ?? 'Spot test' }}</h1>
      <p class="lede">Turn a spot-test answer key and your lecture handouts into a printable PDF that alternates each station's question page and its answer page.</p>
      <p v-if="job" class="lede">{{ SPOT_NOTICE }}</p>
      <p v-if="numbers" class="lede">{{ numbers }}</p>
    </div>
    <div class="actions">
      <button v-if="job" class="btn btn-primary" type="button" :disabled="Boolean(printLock) || running || printing" :title="printLock" @click="print">{{ printing ? 'Preparing PDF…' : 'Print the PDF' }}</button>
      <button v-if="job" class="btn" type="button" :disabled="Boolean(printLock) || running || saving" :title="printLock" @click="downloadPage">Download web page</button>
      <RouterLink v-if="job?.done.includes('factcheck') && job.flags.length" class="btn" :to="{ path: '/spot/review', query: { job: job.id } }">
        {{ openFlags ? `Review ${openFlags} flag${openFlags === 1 ? '' : 's'}` : 'See the Review' }}
      </RouterLink>
      <RunControls v-if="job" :name="job.title" :turn="halting(job.id)" :next="next && !running ? STAGE_TEXT[next][0] : undefined" :stopped="stoppedByYou(job)" :says="SAYS.screen" @pause="haltRun(job!.id, 'pause')" @stop="haltRun(job!.id, 'stop')" @continue="run" />
      <button v-if="job && !starting" class="btn" type="button" :disabled="running" @click="starting = true">New test</button>
      <RouterLink v-if="job && !starting" class="btn btn-quiet" :to="{ path: '/library', query: { delete: job.id } }">Delete</RouterLink>
    </div>
  </header>

  <p v-if="job?.done.includes('factcheck') && printLock" class="inset lock" role="status">{{ printLock }}</p>
  <p v-if="readNote" class="inset" role="status">{{ readNote }}</p>

  <section v-if="!job || starting" class="sheet pad start" aria-labelledby="spot-start-h" @input="acted = true">
    <h2 id="spot-start-h">Start from the key and the handouts</h2>
    <p class="muted">Each PDF is read in this browser.
      <template v-if="knowsisClaudeRuns">With Knowsis’s Claude the pages {{ HOSTED_ROUTE }}.</template><template v-else-if="hosted.state !== 'checking'">The files stay on this device.</template>
    </p>
    <label class="field"><span>Answer key (PDF, one station a page)</span><input type="file" accept="application/pdf" :disabled="running" @change="pickKey" /></label>
    <label class="field"><span>Title</span><input v-model="title" class="select" placeholder="Mock spot 82" :disabled="running" /></label>
    <label class="field"><span>Course</span><input v-model="course" class="select" placeholder="NS I" :disabled="running" /></label>
    <label class="field"><span>Lecture handouts (PDF)</span><input type="file" multiple accept="application/pdf" :disabled="running" @change="pickHandouts" /></label>
    <label class="field"><span>Chapters, one a line</span><textarea v-model="chapters" class="select area" rows="4" placeholder="One chapter for each handout" :disabled="running"></textarea></label>
    <div class="actions">
      <button class="btn btn-primary" type="button" :disabled="!key || !handouts.length || !title.trim() || !course.trim() || !chapters.trim() || running" @click="start">Build the test</button>
      <button v-if="job" class="btn btn-quiet" type="button" @click="starting = false">Cancel</button>
      <RunControls v-if="reading && reading !== job?.id" name="reading the files" :turn="halting(reading)" stop-only :says="SAYS.read" @stop="haltRun(reading!, 'stop')" />
    </div>
  </section>

  <p v-if="error" class="inset err" role="alert">{{ error }}</p>

  <div v-if="job" class="cols">
    <section class="col-narrow sheet" aria-labelledby="spot-stages-h">
      <h2 id="spot-stages-h" class="pad stages-h">Stages</h2>
      <ol class="steps">
        <li v-for="(stage, i) in SPOT_STAGES" :key="stage" :class="stageClass(stage)">
          <span class="dot">{{ i + 1 }}</span><span class="t">{{ STAGE_TEXT[stage][0] }}</span><span class="d">{{ stageNote(stage) }}</span>
        </li>
      </ol>
    </section>

    <div class="col-wide">
      <RunProgress v-if="busy" :step="busy" :fraction="progress" />

      <section v-if="job.issues.length" class="section" aria-labelledby="spot-issues-h">
        <div class="section-h"><h2 id="spot-issues-h">Left out, or still breaking a rule</h2><span class="muted">Each is also a flag to decide</span></div>
        <ul class="sheet pad issues">
          <li v-for="(issue, i) in job.issues" :key="i">Station {{ issue.station }}: {{ issue.message }}</li>
        </ul>
      </section>
    </div>
  </div>
</template>

<style scoped>
.start { display: flex; flex-direction: column; gap: 10px; margin-bottom: 20px; }
.field { display: flex; flex-direction: column; gap: 6px; }
.area { font: inherit; line-height: 1.5; padding: 10px; }
.lock { color: var(--warn); }
.err { color: var(--bad); }
.issues { margin: 0; padding-left: 36px; display: flex; flex-direction: column; gap: 6px; }
</style>
