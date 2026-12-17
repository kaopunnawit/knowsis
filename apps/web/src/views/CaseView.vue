<script setup lang="ts">
import { checkPublishGate } from '@knowsis/core';
import { CASE_STAGES, type CaseJob, type CaseStage, type LectureSource, jobNumbers, newCaseJob, nextCaseStage, runCase } from '@knowsis/pipelines';
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import MadeWith from '../components/MadeWith.vue';
import PublishDialog from '../components/PublishDialog.vue';
import RunControls from '../components/RunControls.vue';
import RunProgress from '../components/RunProgress.vue';
import { gateway, knowsisClaudeRuns } from '../ai.ts';
import { casePage, casePdfHtml, caseRepoName, caseSiteFiles, caseUrl, checkCasePdfSize } from '../cases.ts';
import { errorText } from '../errors.ts';
import { COURSE_NOTICE, download, openPage, printCasePdf } from '../files.ts';
import { SAYS } from '../halt-words.ts';
import { discardFiles, fileBytes, listCases, opened, putFile, saveCase, showing, updateJob } from '../jobs.ts';
import { HOSTED_ROUTE, hosted } from '../hosted.ts';
import { numbersLine } from '../numbers.ts';
import { renderPdf } from '../pdf.ts';
import { githubLogin, pagesUrl, publishToPages, publishing, siteZip } from '../publish.ts';
import { followRun, haltRun, halting, newRun, readDone, runOnce } from '../runs.ts';
import { stoppedByYou } from '../status.ts';

const stageName = (j: CaseJob) => {
  const stage = nextCaseStage(j);
  return stage && `${STAGE_TEXT[stage][0]}…`;
};
const STAGE_TEXT: Record<CaseStage, [string, string]> = {
  web: ['Web sources', 'Open credible guidelines and review pages'],
  plan: ['Slide plan', 'Structure the talk, sections and timing'],
  flow: ['Mechanism flowchart', 'Build the cause-and-effect boxes from cited pages'],
  slides: ['Slides', 'Write each interactive slide with citations'],
  factcheck: ['Fact-check', 'Check every claim blind against its cited pages'],
};

const route = useRoute();
const job = ref<CaseJob>();
showing(job);
const starting = ref(false);
const files = ref<File[]>([]);
/** The new case this screen is reading, or last read; Stop ends the read. */
const reading = ref<string>();
const course = ref('');
const caseText = ref('');
const minutes = ref<string | number>('');
const busy = ref<string>();
const progress = ref(0);
const error = ref<string>();
followRun(job, busy, progress, error);
const running = computed(() => Boolean(busy.value));
const printing = ref(false);
const next = computed(() => (job.value ? nextCaseStage(job.value) : undefined));
// Shown once the Studio has nothing left to run: the Review of its Flags comes next.
const numbers = computed(() => (job.value && !next.value ? numbersLine(jobNumbers(job.value)) : undefined));
const writtenSlides = computed(() => (job.value?.slides ?? []).filter(Boolean).length);
const openFlags = computed(() => job.value?.flags.filter((f) => !job.value!.reviews.some((r) => r.flagId === f.id)).length ?? 0);
const gateLock = (verb: 'Printing' | 'Publishing') => {
  const current = job.value;
  if (!current?.done.includes('factcheck')) return `${verb} waits for the fact-check.`;
  const gate = checkPublishGate(current.flags, current.reviews);
  return gate.ok ? '' : `${verb} stays locked until ${gate.blocking.length === 1 ? 'the high-severity flag is' : `${gate.blocking.length} high-severity flags are`} approved, edited or rejected.`;
};
const printLock = computed(() => gateLock('Printing'));
const publishLock = computed(() => gateLock('Publishing'));
const tutorLiveUrl = computed(() => {
  const url = job.value?.published?.url;
  return url ? new URL('tutor.html', url.endsWith('/') ? url : `${url}/`).href : '';
});

// Set once the person starts a case here or types or picks anything in its form, so the saved cases read as the screen
// opens never replace what they began.
let acted = false;

onMounted(async () => {
  const cases = await listCases();
  if (!acted) job.value = opened(cases, route.query.job);
});

const stageClass = (stage: CaseStage) => (job.value?.done.includes(stage) ? 'step done' : running.value && next.value === stage ? 'step now' : 'step');

function stageNote(stage: CaseStage): string {
  const c = job.value;
  if (!c?.done.includes(stage)) return running.value && next.value === stage && busy.value ? busy.value : STAGE_TEXT[stage][1];
  if (stage === 'web') return c.opened.length ? `${c.opened.length} web page${c.opened.length === 1 ? '' : 's'} opened` : 'Course files only';
  if (stage === 'plan') return `${c.plan?.slides.length ?? 0} slides, ${c.plan?.sections.length ?? 0} sections`;
  if (stage === 'flow') return `${Object.keys(c.flow?.flow.nodes ?? {}).length} boxes, ${c.flow?.flow.edges.length ?? 0} arrows`;
  if (stage === 'slides') return `${writtenSlides.value} slides`;
  const high = c.flags.filter((f) => f.severity === 'high').length;
  return `${c.flags.length} flag${c.flags.length === 1 ? '' : 's'}, ${high} high`;
}

const pick = (event: Event) => {
  files.value = [...((event.target as HTMLInputElement).files ?? [])].filter((f) => f.type === 'application/pdf');
};

async function start() {
  if (!files.value.length || !course.value.trim() || !caseText.value.trim()) return;
  acted = true;
  error.value = undefined;
  const id = `c-${Date.now().toString(36)}`;
  const read = newRun(id, 'case', 'Reading the files…');
  reading.value = id;
  try {
    const sources: LectureSource[] = [];
    for (const [n, file] of files.value.entries()) {
      const sourceId = `f${n + 1}`;
      busy.value = `Reading ${file.name}`;
      const bytes = new Uint8Array(await file.arrayBuffer());
      const pages = await renderPdf(bytes, (done, total) => {
        busy.value = `Rendering ${file.name}: page ${done} of ${total}`;
        progress.value = done / total;
      }, read.halt?.signal);
      await putFile(`pdf:${id}:${sourceId}`, bytes);
      for (const p of pages) {
        await putFile(`full:${id}:${sourceId}:${p.info.page}`, p.full);
        await putFile(`view:${id}:${sourceId}:${p.info.page}`, p.view);
      }
      sources.push({ id: sourceId, name: file.name, pageCount: pages.length, pages: pages.map((p) => p.info) });
    }
    const mins = Number(minutes.value);
    const parsedMinutes = String(minutes.value).trim() && Number.isFinite(mins) && mins > 0 ? mins : undefined;
    readDone(read);
    job.value = newCaseJob(id, sources, { course: course.value.trim(), text: caseText.value.trim(), ...(parsedMinutes ? { minutes: parsedMinutes } : {}) });
    starting.value = false;
    files.value = [];
    presenterName.value = '';
    presenterId.value = '';
    presenterGroup.value = '';
    pdfFile.value = undefined;
    publishError.value = undefined;
    stillBuilding.value = false;
    await saveCase(job.value);
    await run();
  } catch (e) {
    // A read the person stopped made no Job, and its files go.
    if (read.halt?.signal.aborted) await discardFiles(id);
    else error.value = errorText(e, 'Building the case');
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
    await runOnce(id, { list: listCases, save: updateJob }, async (current, report) =>
      runCase(current, {
        gateway: await gateway(),
        pdf: (s) => fileBytes(`pdf:${id}:${s}`),
        image: (s, p, size = 'view') => fileBytes(`${size}:${id}:${s}:${p}`),
        ...report,
      }),
      stageName,
    );
  } catch (e) {
    error.value = errorText(e, 'Running the case');
  } finally {
    busy.value = undefined;
  }
}

const preview = (view: 'student' | 'tutor') => job.value && openPage(caseUrl(job.value, view));

/** One web page file at a time. The page is made at once, so the guard holds for a moment after the save: a double click saves one file. */
const saving = ref(false);
async function downloadPage(view: 'student' | 'tutor') {
  if (!job.value || printLock.value || saving.value) return;
  saving.value = true;
  error.value = undefined;
  try {
    download(`${caseRepoName(job.value)}${view === 'tutor' ? '-tutor' : ''}.html`, casePage(job.value, view), 'text/html');
    await new Promise((done) => setTimeout(done, 1000));
  } catch (e) {
    error.value = errorText(e, 'Saving the web page');
  } finally {
    saving.value = false;
  }
}

// Hand-in PDF dialog: presenter details live only in ephemeral component state, never saved into CaseJob or published.
const pdfDialog = ref<HTMLDialogElement>();
const presenterName = ref('');
const presenterId = ref('');
const presenterGroup = ref('');
const limitMb = ref<string | number>(10);
const pdfFile = ref<File>();
const pdfError = ref<string>();
const sizeCheck = computed(() => (pdfFile.value ? checkCasePdfSize(pdfFile.value.size, Number(limitMb.value)) : undefined));

function openPdfDialog() {
  if (!job.value || printLock.value) return;
  pdfError.value = undefined;
  pdfDialog.value?.showModal();
}

const pickSavedPdf = (event: Event) => {
  pdfFile.value = (event.target as HTMLInputElement).files?.[0];
};

async function printHandIn() {
  if (!job.value || printLock.value || printing.value) return;
  printing.value = true;
  pdfError.value = undefined;
  try {
    await printCasePdf(casePdfHtml(job.value, { name: presenterName.value, id: presenterId.value, group: presenterGroup.value }));
  } catch (e) {
    pdfError.value = errorText(e, 'Printing the hand-in PDF');
  } finally {
    printing.value = false;
  }
}

const publishDialog = ref<InstanceType<typeof PublishDialog>>();
const repo = ref('');
const publishBusy = ref<string>();
const publishError = ref<string>();
const stillBuilding = ref(false);

function openPublish() {
  if (!job.value || publishLock.value) return;
  repo.value = caseRepoName(job.value);
  publishError.value = undefined;
  publishDialog.value?.open();
}

async function publishPages() {
  const current = job.value;
  if (!current || publishLock.value || publishBusy.value || !repo.value) return;
  const targetRepo = repo.value;
  publishError.value = undefined;
  try {
    publishBusy.value = 'Signing in to GitHub…';
    const owner = await githubLogin(publishing.token);
    const url = pagesUrl(owner, targetRepo, '');
    publishBusy.value = 'Building the presentation…';
    const status = await publishToPages(
      publishing.token,
      { owner, repo: targetRepo, description: 'Interactive case presentation made with Knowsis', files: caseSiteFiles({ ...current, published: { url, at: new Date().toISOString() } }) },
      (text) => (publishBusy.value = text),
    );
    const latest = (await listCases()).find((c) => c.id === current.id) ?? current;
    const saved: CaseJob = { ...latest, published: { url, at: new Date().toISOString() } };
    await updateJob(saved);
    if (job.value?.id === current.id) {
      stillBuilding.value = status === 'building';
      job.value = saved;
      publishDialog.value?.close();
    }
  } catch (e) {
    publishError.value = errorText(e, 'Publishing the case');
  } finally {
    publishBusy.value = undefined;
  }
}

function downloadZip() {
  const current = job.value;
  if (!current || publishLock.value) return;
  publishError.value = undefined;
  try {
    download(`${caseRepoName(current)}.zip`, new Blob([siteZip(caseSiteFiles(current), 'case').slice()], { type: 'application/zip' }));
  } catch (e) {
    publishError.value = errorText(e, 'Packing the case ZIP');
  }
}
</script>

<template>
  <header class="head">
    <div>
      <p class="crumbs"><span>Case presentation</span></p>
      <h1>{{ job?.plan?.title ?? 'Case presentation' }}</h1>
      <p class="lede">Turn a case and your course files into an interactive slide deck with a tutor view, per-slide QR codes and a checked sources list.</p>
      <p v-if="job?.done.includes('slides')" class="lede">
        {{ COURSE_NOTICE }}<template v-if="!job.published"> The QR codes and the address in the file work once the case is published, so publish before you save it.</template>
      </p>
      <p v-if="numbers" class="lede">{{ numbers }}</p>
      <p v-if="job?.published" class="lede live" role="status">
        Published at <a :href="job.published.url" target="_blank" rel="noopener">{{ job.published.url }}</a> (<a :href="tutorLiveUrl" target="_blank" rel="noopener">tutor view</a>)<template v-if="stillBuilding">; GitHub Pages is still building, so the link works in a few minutes</template>.
      </p>
    </div>
    <div class="actions">
      <button v-if="job?.done.includes('slides')" class="btn" type="button" @click="preview('student')">Preview student deck</button>
      <button v-if="job?.done.includes('slides')" class="btn" type="button" @click="preview('tutor')">Preview tutor view</button>
      <button v-if="job?.done.includes('slides')" class="btn" type="button" :disabled="Boolean(printLock) || running || printing" :title="printLock" @click="openPdfDialog">Hand-in PDF</button>
      <button v-if="job?.done.includes('slides')" class="btn" type="button" :disabled="Boolean(printLock) || running || saving" :title="printLock" @click="downloadPage('student')">Download student web page</button>
      <button v-if="job?.done.includes('slides')" class="btn" type="button" :disabled="Boolean(printLock) || running || saving" :title="printLock" @click="downloadPage('tutor')">Download tutor web page</button>
      <button v-if="job?.done.includes('slides')" class="btn btn-primary" type="button" :disabled="Boolean(publishLock) || running || Boolean(publishBusy)" :title="publishLock" @click="openPublish">{{ publishBusy ?? 'Publish' }}</button>
      <RouterLink v-if="job?.done.includes('factcheck') && job.flags.length" class="btn" :to="{ path: '/case/review', query: { job: job.id } }">
        {{ openFlags ? `Review ${openFlags} flag${openFlags === 1 ? '' : 's'}` : 'See the Review' }}
      </RouterLink>
      <RunControls v-if="job" :name="job.plan?.title ?? job.course" :turn="halting(job.id)" :next="next && !running ? STAGE_TEXT[next][0] : undefined" :stopped="stoppedByYou(job)" :says="SAYS.screen" @pause="haltRun(job!.id, 'pause')" @stop="haltRun(job!.id, 'stop')" @continue="run" />
      <button v-if="job && !starting" class="btn" type="button" :disabled="running || Boolean(publishBusy)" @click="starting = true">New case</button>
      <RouterLink v-if="job && !starting" class="btn btn-quiet" :to="{ path: '/library', query: { delete: job.id } }">Delete</RouterLink>
    </div>
  </header>

  <p v-if="job?.done.includes('factcheck') && publishLock" class="inset lock" role="status">{{ publishLock }}</p>

  <section v-if="!job || starting" class="sheet pad start" aria-labelledby="case-start-h" @input="acted = true">
    <h2 id="case-start-h">Start from your case and course files</h2>
    <p class="muted">Each PDF is drawn in this browser.
      <template v-if="knowsisClaudeRuns">With Knowsis’s Claude the PDFs and their pages {{ HOSTED_ROUTE }}. Personal details are never entered here.</template>
      <template v-else-if="hosted.state !== 'checking'">The files stay on this device; personal details are never entered here.</template>
    </p>
    <label class="field"><span>Course or activity</span><input v-model="course" class="select" placeholder="CVS I · Case 4" :disabled="running" /></label>
    <label class="field"><span>Case text (verbatim)</span><textarea v-model="caseText" class="select area" rows="4" placeholder="Paste the case exactly as assigned" :disabled="running"></textarea></label>
    <label class="field"><span>Course files (PDF)</span><input type="file" multiple accept="application/pdf" :disabled="running" @change="pick" /></label>
    <span v-if="files.length" class="meta">{{ files.length }} file{{ files.length === 1 ? '' : 's' }} chosen</span>
    <label class="field"><span>Target duration in minutes (optional)</span><input v-model="minutes" class="select" type="number" min="1" step="0.5" placeholder="e.g. 5" :disabled="running" /></label>
    <div class="actions">
      <button class="btn btn-primary" type="button" :disabled="!files.length || !course.trim() || !caseText.trim() || running" @click="start">Build the case</button>
      <button v-if="job" class="btn btn-quiet" type="button" @click="starting = false">Cancel</button>
      <RunControls v-if="reading && reading !== job?.id" name="reading the files" :turn="halting(reading)" stop-only :says="SAYS.read" @stop="haltRun(reading!, 'stop')" />
    </div>
  </section>

  <p v-if="error" class="inset err" role="alert">{{ error }}</p>

  <div v-if="job" class="cols">
    <section class="col-narrow sheet" aria-labelledby="case-stages-h">
      <h2 id="case-stages-h" class="pad stages-h">Stages</h2>
      <ol class="steps">
        <li v-for="(stage, i) in CASE_STAGES" :key="stage" :class="stageClass(stage)">
          <span class="dot">{{ i + 1 }}</span><span class="t">{{ STAGE_TEXT[stage][0] }}</span><span class="d">{{ stageNote(stage) }}</span>
        </li>
      </ol>
    </section>

    <div class="col-wide">
      <RunProgress v-if="busy" :step="busy" :fraction="progress" />

      <section class="section" aria-labelledby="case-files-h">
        <div class="section-h"><h2 id="case-files-h">Sources</h2><span class="muted">{{ job.course }}</span></div>
        <div class="sheet rows">
          <div v-for="source in job.sources" :key="source.id" class="row"><div class="what"><b>{{ source.name }}</b><span class="meta">{{ source.pageCount }} pages</span></div></div>
          <div v-for="page in job.opened" :key="page.url" class="row"><div class="what"><b>{{ page.title || page.url }}</b><span class="meta">Opened web page · {{ page.url }}</span></div></div>
        </div>
      </section>

      <section v-if="job.plan" class="section" aria-labelledby="case-plan-h">
        <div class="section-h"><h2 id="case-plan-h">Slide plan</h2><span class="muted">{{ job.plan.slides.length }} slides</span></div>
        <div class="sheet scroll">
          <table class="table">
            <thead><tr><th scope="col">ID</th><th scope="col">Tag</th><th scope="col">Kind</th><th scope="col">Time</th><th scope="col">State</th></tr></thead>
            <tbody>
              <tr v-for="(slide, i) in job.plan.slides" :key="slide.id">
                <td class="mono num">{{ slide.id }}</td>
                <td><b>{{ slide.tag }}</b><br /><span class="muted small">{{ slide.idea }}</span></td>
                <td>{{ slide.kind }}<template v-if="slide.bonus"> · bonus</template></td>
                <td class="mono num">{{ slide.t }}s</td>
                <td>{{ job.slides[i] ? 'Written' : 'Pending' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section v-if="job.issues.length" class="section" aria-labelledby="case-issues-h">
        <div class="section-h"><h2 id="case-issues-h">Checks still failing</h2><span class="muted">After two repair rounds</span></div>
        <ul class="sheet pad issues">
          <li v-for="(issue, i) in job.issues" :key="i">{{ issue.slide === 'flow' ? 'Flowchart' : `Slide ${issue.slide}` }}: {{ issue.message }}</li>
        </ul>
      </section>
    </div>
  </div>

  <MadeWith v-if="!job || starting" kind="case" />

  <dialog v-if="job" ref="pdfDialog" class="sheet pad modal" aria-labelledby="case-pdf-h">
    <div class="stack">
      <h2 id="case-pdf-h">Hand-in PDF</h2>
      <p class="muted small">Every answer prints open. Your details go only on this PDF’s cover and are never saved in Knowsis or published.</p>
      <label class="field"><span>Presenter name (PDF cover only)</span><input v-model="presenterName" class="select" placeholder="Optional" /></label>
      <label class="field"><span>Student ID (PDF cover only)</span><input v-model="presenterId" class="select" placeholder="Optional" /></label>
      <label class="field"><span>Group (PDF cover only)</span><input v-model="presenterGroup" class="select" placeholder="Optional" /></label>
      <button class="btn btn-primary" type="button" :disabled="printing || Boolean(printLock)" :title="printLock" @click="printHandIn">{{ printing ? 'Preparing PDF…' : 'Print hand-in PDF' }}</button>
      <p v-if="pdfError" class="inset err" role="alert">{{ pdfError }}</p>
      <h3>Check course size limit</h3>
      <label class="field"><span>Course size limit (MB)</span><input v-model="limitMb" class="select" type="number" min="0.1" step="0.5" /></label>
      <label class="field"><span>Saved hand-in PDF</span><input class="pick" type="file" accept="application/pdf" @change="pickSavedPdf" /></label>
      <p v-if="sizeCheck" class="inset" :class="{ err: !sizeCheck.ok }" :role="sizeCheck.ok ? 'status' : 'alert'">{{ sizeCheck.message }}</p>
      <div class="actions"><button class="btn btn-quiet" type="button" @click="pdfDialog?.close()">Close</button></div>
    </div>
  </dialog>

  <PublishDialog
    v-if="job"
    :key="job.id"
    ref="publishDialog"
    v-model:repo="repo"
    heading="Publish this case"
    repo-label="Repository for this case"
    :confirm="`This presentation uses my course files (${job.sources.map((s) => s.name).join(', ')}). I have permission to put it on a public website, and I understand no personal details are included.`"
    zip-note="The student presentation (with per-slide QR codes), the tutor view and the steps to publish them yourself, in one ZIP. No personal details are included."
    :lock="publishLock"
    :busy="publishBusy"
    :error="publishError"
    @publish="publishPages"
    @zip="downloadZip"
  >
    <p class="muted small">Publishes <span class="mono">index.html</span> (with per-slide QR codes pointing to this site) and <span class="mono">tutor.html</span> to a public repository. Personal details are never published.</p>
  </PublishDialog>
</template>

<style scoped>
.start, .stack { display: flex; flex-direction: column; gap: 10px; }
.start { margin-bottom: 20px; }
.field { display: flex; flex-direction: column; gap: 6px; }
.area { font: inherit; line-height: 1.5; padding: 10px; }
.small { font-size: 13px; }
.lock { color: var(--warn); }
.err { color: var(--bad); }
.live { overflow-wrap: anywhere; }
.pick { max-width: 100%; }
.modal { width: min(560px, calc(100vw - 32px)); border: 1px solid var(--rule); }
.modal::backdrop { background: rgb(15 20 30 / 0.35); }
.issues { margin: 0; padding-left: 36px; display: flex; flex-direction: column; gap: 6px; }
</style>
