<script setup lang="ts">
import { type HandoutJob, STAGES, type Stage, handoutHtml, jobNumbers, nextStage, rangeLabel } from '@knowsis/pipelines';
import { checkPublishGate } from '@knowsis/core';
import { verifierFamily } from '@knowsis/ai/catalog';
import { factcheckReport } from '@knowsis/factcheck';
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import HowItWorks from '../components/HowItWorks.vue';
import MadeWith from '../components/MadeWith.vue';
import RunControls from '../components/RunControls.vue';
import RunProgress from '../components/RunProgress.vue';
import SampleDecks from '../components/SampleDecks.vue';
import { knowsisClaudeRuns, preset, roles } from '../ai.ts';
import { PROMAX } from '../brand.ts';
import { errorText } from '../errors.ts';
import { SLIDES_NOTICE, downloadStudyPage, fitPreview, printDocument } from '../files.ts';
import { SAYS } from '../halt-words.ts';
import { FACTCHECK_TEXT, STAGE_TEXT, current, inHand, live, lockedNotice, makeHandout, pageUrls, queueHandouts, runBatch, runJob, turns, unread } from '../handouts.ts';
import { runShare } from '../status.ts';
import { listJobs, loadJob, opened, showing } from '../jobs.ts';
import { HOSTED_ROUTE, hosted } from '../hosted.ts';
import { numbersLine } from '../numbers.ts';
import { pickedPapers } from '../papers.ts';
import { profile } from '../profiles.ts';
import { haltRun, halting } from '../runs.ts';
import { SAMPLES, type Sample } from '../samples.ts';
import { stoppedByYou } from '../status.ts';

const route = useRoute();
const router = useRouter();
const saved = ref<HandoutJob>();
const job = computed(() => (saved.value ? current(saved.value) : undefined));
showing(job);
/** The shown Job's run in this tab, whichever screen started it. */
const active = computed(() => (saved.value ? live[saved.value.id] : undefined));
const subject = ref('');
const starting = ref(false);
/** A lecture this tab is reading into a new Job. Having no Job yet, it shows with the form, on a screen that shows no Job or whose form is open. */
const read = computed(() => (!job.value || starting.value ? Object.entries(live).find(([, run]) => run.step !== undefined && !run.job) : undefined));
const reading = computed(() => read.value?.[1]);
/** Whether the lecture just read was stopped, which made no Job; until the next start. */
const stopped = ref(false);
/** Stop is all the read offers: a lecture that is stopped is read again from its first page. A Stop pressed shows as the read ends. */
const readTurn = computed(() => ({ running: Boolean(reading.value), why: reading.value ? reading.value.why : stopped.value ? ('stop' as const) : undefined }));
/** Stop on the read. The line that says it stopped is there as the read ends, not a turn later, so the keyboard can go to it. */
function stopRead() {
  if (!read.value) return;
  haltRun(read.value[0], 'stop');
  stopped.value = read.value[1].why === 'stop';
}
const lectures = ref<File[]>([]);
const paperFiles = ref<File[]>([]);
/** This screen's own failure; a run that stops keeps why on the run. */
const error = ref<string>();
const notice = ref<string>();

const now = computed(() => reading.value ?? (active.value?.step !== undefined ? active.value : undefined));
const running = computed(() => now.value !== undefined);
const next = computed(() => (job.value ? nextStage(job.value) : undefined));
/** Why the shown Job's last turn stopped; a screen that shows a lecture being read shows no older reason. */
const reason = computed(() => error.value ?? (reading.value ? undefined : active.value?.error));
/** The topic pages written so far, while the Pages Stage writes them. */
const writing = computed(() => (job.value?.plan && next.value === 'pages' ? { done: job.value.pages.filter(Boolean).length, topics: job.value.plan.topics } : undefined));
// A run says what it is doing in its own words, or else by the Stage it is on.
const nowText = computed(() => {
  const w = writing.value;
  if (!now.value || now.value.step) return now.value?.step;
  if (w) return w.done < w.topics.length ? `Writing topic ${w.done + 1} of ${w.topics.length}: ${w.topics[w.done]!.title}` : 'Writing the summary pages and hooks…';
  return next.value && `${STAGE_TEXT[next.value][0]}…`;
});
// A lecture being read counts its pages; a Job counts its Stages, as the Recent row does.
const nowProgress = computed(() => (reading.value ? (reading.value.fraction ?? 0) : job.value ? runShare(job.value, now.value?.fraction) : 0));

// Set once the person starts a handout here or picks anything in its form, so the saved handouts read as the screen
// opens never replace what they began.
let acted = false;

onMounted(async () => {
  // Home's "Try a sample" names the sample in the address. It leaves the address first, so a reload starts nothing.
  // The screen then shows that sample, or the handout it gave way to, never an older Job.
  const sample = SAMPLES.find((s) => s.id === route.query.sample);
  if (sample) await router.replace({ query: {} });
  const [id, run] = inHand() ?? [];
  if (sample && !run) {
    await start(sample);
    return;
  }
  // A lecture being read is the newest handout but not yet a saved Job, so a screen that names no Job shows it too.
  if (!id || !run || (!sample && (run.job || route.query.job))) {
    const jobs = await listJobs();
    if (!acted) saved.value = opened(jobs, route.query.job);
    return;
  }
  // One handout at a time in this tab: a sample tapped on Home while another is read or run opens that one instead.
  saved.value = run.job;
  if (sample) notice.value = `${run.job ? `“${run.job.title}” is still being made` : 'Another handout is still loading'}, so the ${sample.label} sample was not started.`;
  // That holds for the run's turn, which this screen follows from the read to the stop.
  const stop = watch(
    [() => live[id]?.job, () => live[id]?.step],
    ([shown, step]) => {
      if (shown) saved.value = shown;
      if (step !== undefined) return;
      stop();
      notice.value = undefined;
      if (!shown) error.value = live[id]?.error;
    },
  );
});
// An error is shown under a long form; on a phone that is below the first screen, so it is brought into view.
const alert = ref<HTMLElement>();
watch(reason, async (text) => {
  if (!text) return;
  await nextTick();
  alert.value?.scrollIntoView({ block: 'nearest' });
});
watch(turns, async () => {
  if (saved.value) saved.value = (await loadJob(saved.value.id)) ?? saved.value;
});

function stageClass(stage: Stage) {
  if (job.value?.done.includes(stage)) return 'step done';
  if (running.value && next.value === stage) return 'step now';
  return 'step';
}

function stageNote(stage: Stage): string {
  const j = job.value;
  if (j?.done.includes('inventory') && stage === 'inventory' && j.numbering) {
    return j.numbering.source === 'slides' ? 'Numbered by the printed slide numbers' : 'Numbered by PDF page (the slides print none)';
  }
  if (j?.done.includes('plan') && stage === 'plan' && j.plan) {
    return `${j.plan.topics.length} topics; ${j.plan.skipped.length} pages skipped`;
  }
  if (j?.done.includes('papers') && stage === 'papers' && j.paperReport) {
    if (!j.papers.length) return 'No past papers given; every topic gets Check items';
    return `${j.pool.length} item${j.pool.length === 1 ? '' : 's'} kept, ${j.paperReport.merged} merged across years`;
  }
  if (j?.done.includes('pages') && stage === 'pages') {
    return `${j.pages.filter(Boolean).length} topic pages, ${j.summaries.length} summary, ${j.hooks.length} hooks`;
  }
  if (j?.done.includes('factcheck') && stage === 'factcheck') {
    const r = factcheckReport(j.verdicts, j.flags, j.reviews);
    return `${r.checked} claims checked; ${r.unchecked ? `${r.unchecked} not checked by any model; ` : ''}${r.flags} ${r.flags === 1 ? 'Flag' : 'Flags'} to review`;
  }
  if (j?.done.includes('build') && stage === 'build') {
    const long = issuesFor('build').length;
    return long ? `${long} problems left to review` : 'Every page fits A4';
  }
  if (stage === 'factcheck') return FACTCHECK_TEXT[verifierFamily(roles.value)];
  return STAGE_TEXT[stage][1];
}

function pickLecture(event: Event) {
  lectures.value = [...((event.target as HTMLInputElement).files ?? [])];
}

function pickPapers(event: Event) {
  paperFiles.value = [...paperFiles.value, ...pickedPapers(event)];
}

/** Shows each state a run saves; a new Job closes the form it was started from and clears the last Job's preview. */
function show(j: HandoutJob) {
  if (saved.value?.id !== j.id) {
    starting.value = false;
    lectures.value = [];
    paperFiles.value = [];
    preview.value = undefined;
  }
  saved.value = j;
}

/** A turn that stops keeps why on its run, which this screen shows; a failure before a turn took over from `before` is this screen's to say. */
function fail(e: unknown, what: string, before: typeof active.value) {
  if (active.value === before) error.value = errorText(e, what);
}

/** Whether a block is being checked or read, from the click on: no handout is in hand until its first PDF is read, so a second click meanwhile queues nothing more. */
const queueing = ref(false);

async function start(sample?: Sample) {
  // A sample starts alone, whatever lectures the form holds.
  const [lecture, ...more] = sample ? [sample] : lectures.value;
  if (!lecture || queueing.value) return;
  queueing.value = more.length > 0;
  acted = true;
  error.value = undefined;
  notice.value = undefined;
  stopped.value = false;
  // The profile as Start was pressed: switching it in AI connections meanwhile must not mix two profiles in one Job.
  const options = { ...(subject.value ? { subject: subject.value } : {}), profile: profile.value, papers: paperFiles.value };
  const before = active.value;
  try {
    if (more.length) {
      const { batch, stopped: halted } = await queueHandouts(lectures.value, options);
      // The PDFs read before the Stop are queued in the Library, and nothing runs them until the person resumes the batch.
      if (halted) {
        stopped.value = true;
        return;
      }
      if (unread.value.length === lectures.value.length) throw new Error(`No PDF could be read: ${unread.value.join('; ')}`);
      void runBatch(batch);
      await router.push('/library');
      return;
    }
    stopped.value = (await makeHandout(lecture, options, show)).status === 'unread';
  } catch (e) {
    fail(e, 'Starting the handout', before);
  } finally {
    queueing.value = false;
  }
}

async function run() {
  const id = saved.value?.id;
  if (!id) return;
  error.value = undefined;
  notice.value = undefined;
  const before = active.value;
  try {
    const res = await runJob(id, { show });
    if (res.job) saved.value = res.job;
    if (res.status === 'locked') notice.value = await lockedNotice(id, saved.value);
  } catch (e) {
    fail(e, 'Running the handout', before);
  }
}

const preview = ref<string>();
const frame = ref<HTMLIFrameElement>();
async function pages(of: HandoutJob) {
  const urls = await pageUrls(of);
  return handoutHtml(of, (name) => urls.get(name));
}
async function showPreview() {
  if (job.value) preview.value = await pages(job.value);
}
/** Whether a print is being prepared, from the click until the browser has it; a second click then prints nothing more. */
const printing = ref(false);
async function printHandout() {
  if (!job.value || printLock.value || printing.value) return;
  printing.value = true;
  error.value = undefined;
  try {
    await printDocument(preview.value ?? (await pages(job.value)));
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    printing.value = false;
  }
}

/** Whether the web page file is being made, from the click until the browser has it; a second click then saves nothing more. */
const saving = ref(false);
async function downloadPage() {
  if (!job.value || printLock.value || saving.value) return;
  saving.value = true;
  error.value = undefined;
  try {
    await downloadStudyPage(job.value);
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    saving.value = false;
  }
}

const built = computed(() => job.value?.done.includes('build') ?? false);
const printLock = computed(() => {
  if (!job.value?.done.includes('factcheck')) return 'Printing waits for the fact-check.';
  return checkPublishGate(job.value.flags, job.value.reviews).ok ? '' : 'Review the high-severity flags first';
});
// Shown once the Studio has nothing left to run: the handout is built and fact-checked, and the person's Review comes next.
const numbers = computed(() => (job.value && !next.value ? numbersLine(jobNumbers(job.value)) : undefined));
const report = computed(() => (job.value?.done.includes('factcheck') ? factcheckReport(job.value.verdicts, job.value.flags, job.value.reviews) : undefined));
const issuesFor = (stage: Stage) => job.value?.issues.filter((i) => i.stage === stage) ?? [];

const numberingLine = computed(() => {
  const n = job.value?.numbering;
  if (!n) return undefined;
  if (n.source === 'pages') return 'The slides print no numbers, so the handout uses PDF page numbers.';
  const missing = n.unreadable.length ? ` PDF page ${n.unreadable.join(', ')} printed no readable number and keeps its PDF page number.` : '';
  return `Printed slide numbers, read from the page images.${missing}`;
});
</script>

<template>
  <div :data-subject="job?.subject" class="handout">
    <header class="head">
      <div>
        <p class="crumbs"><span>{{ PROMAX }}</span><template v-if="job"><span>/</span><span>{{ job.title }}</span></template></p>
        <h1>{{ job ? job.title : PROMAX }}</h1>
        <p class="lede">
          <template v-if="job">{{ job.source.pageCount }} pages, {{ preset.name }} preset. </template>
          Every bullet cites its slide; nothing is published until a person has reviewed the flags.
        </p>
        <p v-if="built" class="lede">{{ SLIDES_NOTICE }}</p>
        <p v-if="numbers" class="lede">{{ numbers }}</p>
      </div>
      <div class="actions">
        <RunControls v-if="job" :name="job.title" :turn="halting(job.id)" :next="next && !running ? STAGE_TEXT[next][0] : undefined" :stopped="stoppedByYou(job)" :says="SAYS.screen" @pause="haltRun(job!.id, 'pause')" @stop="haltRun(job!.id, 'stop')" @continue="run" />
        <RouterLink v-if="report && report.flags" class="btn" :to="{ path: '/review', query: { job: job!.id } }">Review {{ report.open }} {{ report.open === 1 ? 'flag' : 'flags' }}</RouterLink>
        <button v-if="built && !preview" class="btn" type="button" @click="showPreview">Preview pages</button>
        <button v-if="built" class="btn" type="button" :disabled="Boolean(printLock) || printing" :title="printLock" @click="printHandout">Print to PDF</button>
        <button v-if="built" class="btn" type="button" :disabled="Boolean(printLock) || saving" :title="printLock" @click="downloadPage">Download web page</button>
        <button v-if="job && !starting" class="btn" type="button" :disabled="running" @click="starting = true">New handout</button>
        <RouterLink v-if="job && !starting" class="btn btn-quiet" :to="{ path: '/library', query: { delete: job.id } }">Delete</RouterLink>
      </div>
    </header>

    <p v-if="reading && !job" class="inset" role="status">{{ reading.step }}</p>
    <HowItWorks v-if="!job || starting" pillar="handout" :open="!job" />
    <section v-if="!job || starting" class="sheet pad start" aria-labelledby="start-h" @input="acted = true">
      <h2 id="start-h">Start from a lecture PDF</h2>
      <p class="muted">
        Knowsis draws each page in this browser, reads the printed slide numbers, and plans one topic per handout page in
        the lecturer’s order.
        <template v-if="knowsisClaudeRuns">With Knowsis’s Claude the PDF and its pages {{ HOSTED_ROUTE }}.</template>
        <template v-else-if="hosted.state !== 'checking'">The PDF and its pages stay on this device; only the models in your Preset see them.</template>
      </p>
      <label class="field">
        <span>Lecture PDF</span>
        <input type="file" accept="application/pdf" multiple :disabled="running" @change="pickLecture" />
      </label>
      <p class="muted small">Choose 10 to 20 PDFs to queue a block: one Job each, run one at a time, each checked and reviewed on its own.</p>
      <SampleDecks :disabled="running" @pick="start" />
      <div class="field">
        <span id="papers-l">Past papers and answer keys (optional)</span>
        <p class="muted small">PDFs or photos. Choose files, or a course folder from the AC drive so its MDCU year folders give each paper its year. A typed spot-test key with “spot” in its name, one station a page and the answers in colour, adds its stations to the handout; name a mock test “mock spot 82”.</p>
        <div class="actions">
          <label class="btn">Choose files<input class="sr" type="file" multiple accept="application/pdf,image/*" aria-describedby="papers-l" :disabled="running" @change="pickPapers" /></label>
          <label class="btn">Choose a folder<input class="sr" type="file" webkitdirectory aria-describedby="papers-l" :disabled="running" @change="pickPapers" /></label>
        </div>
        <span v-if="paperFiles.length" class="meta">{{ paperFiles.length }} file{{ paperFiles.length === 1 ? '' : 's' }} chosen</span>
      </div>
      <label class="field">
        <span>Subject block (sets the accent colour)</span>
        <select v-model="subject" class="select">
          <option value="">General or mixed</option>
          <option v-for="s in profile.subjects" :key="s.id" :value="s.id">{{ s.name }}</option>
        </select>
      </label>
      <div class="actions">
        <button class="btn btn-primary" type="button" :disabled="!lectures.length || running || queueing" @click="start()">{{ lectures.length > 1 ? `Queue ${lectures.length} handouts` : 'Start the handout' }}</button>
        <button v-if="job" class="btn btn-quiet" type="button" @click="starting = false">Cancel</button>
        <RunControls name="reading the lecture" :turn="readTurn" stop-only :says="SAYS.read" @stop="stopRead" />
      </div>
    </section>

    <p v-if="notice" class="inset" role="status">{{ notice }}</p>
    <p v-if="reason" ref="alert" class="inset err" role="alert">{{ reason }}</p>

    <div v-if="job" class="cols">
      <section class="col-narrow sheet" aria-labelledby="stages-h">
        <h2 id="stages-h" class="pad stages-h">Stages</h2>
        <ol class="steps">
          <li v-for="(stage, i) in STAGES" :key="stage" :class="stageClass(stage)">
            <span class="dot">{{ i + 1 }}</span><span class="t">{{ STAGE_TEXT[stage][0] }}</span><span class="d">{{ stageNote(stage) }}</span>
          </li>
        </ol>
      </section>

      <div class="col-wide">
        <RunProgress v-if="nowText" :step="nowText" :fraction="nowProgress" />

        <section class="section" aria-labelledby="source-h">
          <div class="section-h"><h2 id="source-h">Source</h2><span class="muted">Stage 1</span></div>
          <div class="sheet rows">
            <div class="row">
              <div class="what">
                <b>{{ job.source.name }}</b>
                <span class="meta">{{ job.source.pageCount }} pages · lecture handout</span>
                <span v-if="numberingLine" class="meta">{{ numberingLine }}</span>
              </div>
              <span v-if="job.numbering" class="tag">{{ job.numbering.source === 'slides' ? 'Slides' : 'Pages' }}</span>
            </div>
          </div>
        </section>

        <section v-if="job.plan && job.numbering" class="section" aria-labelledby="plan-h">
          <div class="section-h"><h2 id="plan-h">Topic plan</h2><span class="muted">In the lecturer’s order</span></div>
          <div class="sheet scroll">
            <table class="table">
              <thead>
                <tr><th scope="col">#</th><th scope="col">Topic</th><th scope="col">{{ job.numbering.source === 'slides' ? 'Slides' : 'Pages' }}</th><th scope="col">{{ job.profile.exam.label }} items</th><th scope="col">Diagram</th><th scope="col">Page</th></tr>
              </thead>
              <tbody>
                <tr v-for="(topic, i) in job.plan.topics" :key="i" :class="{ now: running && next === 'pages' && !job.pages[i] && job.pages.findIndex((p) => !p) === i }">
                  <td class="mono num">{{ i + 1 }}</td>
                  <td>{{ topic.title }}</td>
                  <td class="mono num">{{ rangeLabel(job.numbering, topic.from, topic.to) }}</td>
                  <td class="num">{{ job.pool.filter((p) => p.topic === i + 1).length }}</td>
                  <td :class="{ muted: !job.pages[i]?.diagram }">{{ job.pages[i]?.diagram ? 'Mermaid' : 'None' }}</td>
                  <td>
                    <span v-if="job.pages[i] && issuesFor('pages').some((x) => x.topic === i + 1)" class="v v-warn">Check</span>
                    <span v-else-if="job.pages[i]" class="v v-ok">Written</span>
                    <span v-else class="tag">Waiting</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-if="job.plan.skipped.length" class="muted small">
            Skipped:
            <template v-for="(s, i) in job.plan.skipped" :key="s.page">
              <span class="mono">{{ rangeLabel(job.numbering, s.page) }}</span> ({{ s.reason }})<template v-if="i < job.plan.skipped.length - 1">; </template>
            </template>
          </p>
        </section>

        <section v-if="job.paperReport && job.papers.length" class="section" aria-labelledby="papers-h">
          <div class="section-h"><h2 id="papers-h">Past papers</h2><span class="muted">Items kept word for word, every year listed</span></div>
          <div class="sheet rows">
            <div v-for="r in job.paperReport.read" :key="r.file" class="row">
              <div class="what"><b>{{ r.file }}</b><span class="meta">{{ r.year }} · {{ r.kind === 'key' ? 'answer key' : 'past paper' }} · {{ r.kept }} item{{ r.kept === 1 ? '' : 's' }} on this lecture</span></div>
              <span class="tag">Read</span>
            </div>
            <div v-for="r in job.paperReport.skipped" :key="r.file" class="row">
              <div class="what"><b>{{ r.file }}</b><span class="meta">{{ r.reason }}</span></div>
              <span class="tag">Skipped</span>
            </div>
          </div>
          <p v-if="job.paperReport.dropped.length" class="muted small dropped">
            Left out: <template v-for="(d, i) in job.paperReport.dropped" :key="i">{{ d.file }} item {{ d.number }} ({{ d.reason }})<template v-if="i < job.paperReport.dropped.length - 1">; </template></template>
          </p>
        </section>

        <section v-if="job.numbering" class="section" aria-labelledby="checks-h">
          <div class="section-h"><h2 id="checks-h">Checks so far</h2><span class="muted">Run by code, before any AI review</span></div>
          <div class="sheet rows">
            <div class="row">
              <span :class="job.numbering.doubts.length ? 'v v-warn' : 'v v-ok'">{{ job.numbering.doubts.length ? 'Check' : 'Pass' }}</span>
              <div class="what">
                <b>Slide numbers</b>
                <span v-if="!job.numbering.doubts.length" class="meta">Read from the page images, never guessed; gaps from hidden slides kept</span>
                <span v-for="d in job.numbering.doubts" :key="d" class="meta">{{ d }}</span>
              </div>
            </div>
            <div v-if="job.plan" class="row">
              <span :class="issuesFor('plan').length ? 'v v-bad' : 'v v-ok'">{{ issuesFor('plan').length ? 'Fail' : 'Pass' }}</span>
              <div class="what">
                <b>Topic plan</b>
                <span v-if="!issuesFor('plan').length" class="meta">Every page sits in exactly one topic or the skip list, in the lecture’s order</span>
                <span v-for="p in issuesFor('plan')" :key="p.message" class="meta">{{ p.message }}</span>
              </div>
            </div>
            <div v-if="job.done.includes('pages')" class="row">
              <span :class="issuesFor('pages').length ? 'v v-warn' : 'v v-ok'">{{ issuesFor('pages').length ? 'Check' : 'Pass' }}</span>
              <div class="what">
                <b>Bullets and citations</b>
                <span v-if="!issuesFor('pages').length" class="meta">Every bullet cites a page inside its topic; tape targets, markup and doses follow the handout rules</span>
                <span v-for="p in issuesFor('pages')" :key="p.message" class="meta">{{ p.topic ? `Topic ${p.topic}: ` : '' }}{{ p.message }}</span>
              </div>
            </div>
            <div v-if="job.done.includes('pages')" class="row">
              <span :class="job.hooks.length ? 'v v-ok' : 'tag'">{{ job.hooks.length ? 'Pass' : 'None' }}</span>
              <div class="what">
                <b>Hooks</b>
                <span class="meta">{{ job.hooks.length ? job.hooks.map((h) => `${h.row.id} on topic ${h.topic}`).join('; ') + ', each a row of the drama list' : 'No drama list episode matches a topic of this lecture' }}</span>
              </div>
            </div>
            <div v-if="report" class="row">
              <span :class="report.openHigh ? 'v v-bad' : report.open ? 'v v-warn' : 'v v-ok'">{{ report.openHigh ? 'Review' : report.open ? 'Check' : 'Pass' }}</span>
              <div class="what">
                <b>Fact-check</b>
                <span class="meta">
                  {{ report.checked }} claims checked blind by {{ report.model || 'the verifier' }}: {{ report.supported }} supported,
                  {{ report.contradicted }} contradicted, {{ report.unsupported + report.uncertain }} unsupported or uncertain.
                </span>
                <span v-if="report.unchecked" class="meta">{{ report.unchecked }} {{ report.unchecked === 1 ? 'claim' : 'claims' }} not checked by any model.</span>
                <span class="meta">{{ report.flags }} {{ report.flags === 1 ? 'Flag' : 'Flags' }}, {{ report.open }} still to review ({{ report.openHigh }} high).</span>
              </div>
            </div>
            <div v-if="built" class="row">
              <span :class="issuesFor('build').length ? 'v v-warn' : 'v v-ok'">{{ issuesFor('build').length ? 'Check' : 'Pass' }}</span>
              <div class="what">
                <b>Page fit</b>
                <span v-if="!issuesFor('build').length" class="meta">Every page fits A4; diagrams and equations rendered</span>
                <span v-for="p in issuesFor('build')" :key="p.message" class="meta">{{ p.message }}</span>
                <span v-for="e in job.log.filter((x) => x.stage === 'build' && x.kind === 'note')" :key="e.message" class="meta">{{ e.message }}</span>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>

    <section v-if="preview" class="section" aria-labelledby="preview-h">
      <div class="section-h"><h2 id="preview-h">Pages</h2><span class="muted">The A4 handout as it prints; use Print to PDF for GoodNotes</span></div>
      <iframe ref="frame" class="preview" title="Handout preview" :srcdoc="preview" @load="fitPreview(frame)"></iframe>
    </section>

    <MadeWith v-if="!job || starting" kind="handout" />
  </div>
</template>

<style scoped>
.handout { display: flex; flex-direction: column; gap: 32px; }
.start { display: flex; flex-direction: column; gap: 12px; max-width: 72ch; }
.field { display: flex; flex-direction: column; gap: 6px; font-weight: 600; font-size: 14px; }
.field .select { max-width: 360px; font-weight: 400; }
.stages-h { padding-bottom: 4px; }
.err { color: var(--bad); }
.small { font-size: 13.5px; }
.dropped { overflow-wrap: anywhere; }
.preview { width: 100%; height: 80vh; border: 1px solid var(--rule); border-radius: 10px; background: #ddd; }
label.btn { position: relative; }
</style>
