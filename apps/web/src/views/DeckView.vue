<script setup lang="ts">
import { checkPublishGate } from '@knowsis/core';
import { type DeckPdfKind, deckPdfFile, deckSlug } from '@knowsis/engines';
import { DECK_STAGES, type DeckJob, type DeckStage, type LectureSource, jobNumbers, newDeckJob, nextDeckStage, runDeck } from '@knowsis/pipelines';
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import HowItWorks from '../components/HowItWorks.vue';
import PublishDialog from '../components/PublishDialog.vue';
import RunControls from '../components/RunControls.vue';
import RunProgress from '../components/RunProgress.vue';
import MadeWith from '../components/MadeWith.vue';
import SampleDecks from '../components/SampleDecks.vue';
import { gateway, knowsisClaudeRuns } from '../ai.ts';
import { checkDeckPdfName, deckPage, deckPdfHtml, deckRepoName, deckSiteFiles, deckUrl } from '../decks.ts';
import { errorText } from '../errors.ts';
import { SLIDES_NOTICE, download, openPage, printDeckPdf } from '../files.ts';
import { SAYS } from '../halt-words.ts';
import { discardFiles, fileBytes, listDecks, opened, putFile, saveDeck, showing, updateJob } from '../jobs.ts';
import { HOSTED_ROUTE, hosted } from '../hosted.ts';
import { numbersLine } from '../numbers.ts';
import { pickedPapers, readPaperFiles } from '../papers.ts';
import { renderPdf } from '../pdf.ts';
import { githubLogin, pagesUrl, publishToPages, publishing, siteZip } from '../publish.ts';
import { followRun, haltRun, halting, inHand, newRun, readDone, runOnce } from '../runs.ts';
import { type Sample, loadSample } from '../samples.ts';
import { stoppedByYou } from '../status.ts';

const stageName = (j: DeckJob) => {
  const stage = nextDeckStage(j);
  return stage && `${STAGE_TEXT[stage][0]}…`;
};
const STAGE_TEXT: Record<DeckStage, [string, string]> = {
  plan: ['Section plan', 'One section per lecture and per lab'],
  cards: ['Concept cards', 'Short cards with whole slides and 3–8 blanks'],
  papers: ['Past papers', 'Items placed after the card they test'],
  answers: ['Answers', 'Key, handout, textbook, else uncertain'],
  layers: ['Thai and tutor layers', 'Key points, explanations, SAY lines, tutor notes'],
  factcheck: ['Fact-check', 'Every line checked blind against its slides'],
};

const route = useRoute();
const job = ref<DeckJob>();
showing(job);
const starting = ref(false);
const files = ref<File[]>([]);
const paperFiles = ref<File[]>([]);
const course = ref('');
const brand = ref('Peer support');
const busy = ref<string>();
const progress = ref(0);
const error = ref<string>();
/** The new deck this screen started reading, or found being read when it opened on no deck. */
const reading = ref<string>();
// A screen with no deck shows that read to its end, its Job or why it stopped; a form open over a deck shows a read only while it is in hand.
followRun(job, busy, progress, error, () => (!job.value ? reading.value : starting.value ? inHand('deck') : undefined));
const running = computed(() => Boolean(busy.value));
const printing = ref(false);
const next = computed(() => (job.value ? nextDeckStage(job.value) : undefined));
// Shown once the Studio has nothing left to run: the Review of its Flags comes next.
const numbers = computed(() => (job.value && !next.value ? numbersLine(jobNumbers(job.value)) : undefined));
const cardCount = computed(() => (job.value?.cards ?? []).reduce((n, c) => n + (c?.length ?? 0), 0));
const openFlags = computed(() => job.value?.flags.filter((f) => !job.value!.reviews.some((r) => r.flagId === f.id)).length ?? 0);
/** Both printing and publishing wait for the fact-check and for every high-severity flag to have a decision. */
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
/** How many past-paper items sit after a card of each section; the pool numbers cards in deck order. */
const questionsPerSection = computed(() => {
  const current = job.value;
  if (!current) return [];
  const sectionOf = current.cards.flatMap((cards, i) => (cards ?? []).map(() => i));
  return current.cards.map((_, i) => current.pool.filter((item) => sectionOf[item.topic - 1] === i).length);
});

// Set once the person starts a deck here or types or picks anything in its form, so the saved decks read as the screen
// opens never replace what they began.
let acted = false;

onMounted(async () => {
  // A deck being read is the newest deck but not saved yet, so a screen that names no deck shows that read, and then its Job.
  reading.value = route.query.job ? undefined : inHand('deck');
  if (reading.value) return;
  const decks = await listDecks();
  if (!acted) job.value = opened(decks, route.query.job);
});

function stageClass(stage: DeckStage) {
  if (job.value?.done.includes(stage)) return 'step done';
  if (running.value && next.value === stage) return 'step now';
  return 'step';
}

function stageNote(stage: DeckStage): string {
  const current = job.value;
  if (current?.done.includes(stage)) {
    if (stage === 'plan') return `${current.plan?.sections.length ?? 0} sections`;
    if (stage === 'cards') return `${cardCount.value} cards`;
    if (stage === 'papers') return current.papers.length ? `${current.pool.length} items from ${current.paperReport?.read.length ?? 0} files` : 'No past papers given';
    if (stage === 'answers') {
      const lines = current.answers.flatMap((a) => a ?? []);
      const unsure = lines.filter((a) => a.basis === 'uncertain').length;
      return `${lines.length - unsure} answered${unsure ? `, ${unsure} uncertain` : ''}`;
    }
    if (stage === 'layers') {
      const videos = current.videoPlan?.videos.length ?? 0;
      return `${videos} video${videos === 1 ? '' : 's'} planned`;
    }
    const high = current.flags.filter((f) => f.severity === 'high').length;
    return `${current.flags.length} flag${current.flags.length === 1 ? '' : 's'}, ${high} high`;
  }
  return running.value && next.value === stage && busy.value ? busy.value : STAGE_TEXT[stage][1];
}

const pickPapers = (event: Event) => {
  paperFiles.value = [...paperFiles.value, ...pickedPapers(event)];
};

const pick = (event: Event) => {
  files.value = [...((event.target as HTMLInputElement).files ?? [])].filter((f) => f.type === 'application/pdf');
};

async function start(sample?: Sample) {
  const name = sample?.title ?? course.value.trim();
  if ((!sample && !files.value.length) || !name) return;
  acted = true;
  error.value = undefined;
  const id = `d-${Date.now().toString(36)}`;
  // The read is the deck's run from its first step, so a deck screen opened meanwhile shows it and takes no second sample.
  const read = newRun(id, 'deck', sample ? `Loading the ${sample.label} sample…` : 'Reading the files…');
  reading.value = id;
  let failed: string | undefined;
  try {
    const sources: LectureSource[] = [];
    for (const [n, file] of (sample ? [await loadSample(sample)] : files.value).entries()) {
      const sourceId = `f${n + 1}`;
      read.step = `Reading ${file.name}`;
      const bytes = new Uint8Array(await file.arrayBuffer());
      const pages = await renderPdf(bytes, (done, total) => Object.assign(read, { step: `Rendering ${file.name}: page ${done} of ${total}`, fraction: done / total }), read.halt?.signal);
      await putFile(`pdf:${id}:${sourceId}`, bytes);
      for (const p of pages) {
        await putFile(`full:${id}:${sourceId}:${p.info.page}`, p.full);
        await putFile(`view:${id}:${sourceId}:${p.info.page}`, p.view);
      }
      sources.push({ id: sourceId, name: file.name, pageCount: pages.length, pages: pages.map((p) => p.info) });
    }
    const papers = await readPaperFiles(id, paperFiles.value, (text) => (read.step = text), undefined, read.halt?.signal);
    readDone(read);
    job.value = newDeckJob(id, sources, { course: name, brand: brand.value.trim() || 'Peer support', papers });
    starting.value = false;
    files.value = [];
    paperFiles.value = [];
    pdfs.value = {};
    publishError.value = undefined;
    stillBuilding.value = false;
    await saveDeck(job.value);
    await run();
  } catch (e) {
    // A read the person stopped made no Job, and its files go.
    if (read.halt?.signal.aborted) await discardFiles(id);
    else failed = read.error = errorText(e, 'Building the deck');
  } finally {
    // The first turn has taken the run over by now, or never started: either way the read is over.
    read.step = undefined;
    // A form open over a deck lets go of the read as it ends and shows that deck's last turn again, so the screen that
    // started the read says why it failed after that.
    if (failed) error.value = failed;
  }
}

async function run() {
  const id = job.value?.id;
  if (!id) return;
  error.value = undefined;
  try {
    busy.value = 'Starting…';
    await runOnce(id, { list: listDecks, save: updateJob }, async (current, report) =>
      runDeck(current, {
        gateway: await gateway(),
        pdf: (s) => fileBytes(`pdf:${id}:${s}`),
        image: (s, p, size = 'view') => fileBytes(`${size}:${id}:${s}:${p}`),
        paperImage: (fileId, page) => fileBytes(`paper:${id}:${fileId}:${page}`),
        ...report,
      }),
      stageName,
    );
  } catch (e) {
    error.value = errorText(e, 'Running the deck');
  } finally {
    busy.value = undefined;
  }
}

/** One PDF at a time: a second click while the first is being laid out would open a second print dialog. */
async function printPdf(kind: DeckPdfKind) {
  if (!job.value || printLock.value || printing.value) return;
  printing.value = true;
  error.value = undefined;
  try {
    await printDeckPdf(await deckPdfHtml(job.value, kind));
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    printing.value = false;
  }
}

/** One web page file at a time: a second click while the first is being made would save it twice. */
const saving = ref(false);
async function downloadPage(view: 'student' | 'tutor') {
  if (!job.value || printLock.value || saving.value) return;
  saving.value = true;
  error.value = undefined;
  try {
    download(`${deckSlug(job.value.course) || 'deck'}-deck${view === 'tutor' ? '-tutor' : ''}.html`, await deckPage(job.value, view), 'text/html');
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    saving.value = false;
  }
}

async function preview(view: 'student' | 'tutor') {
  if (job.value) openPage(await deckUrl(job.value, view));
}

const publishDialog = ref<InstanceType<typeof PublishDialog>>();
const repo = ref('');
const pdfs = ref<Partial<Record<DeckPdfKind, File>>>({});
const publishBusy = ref<string>();
const publishError = ref<string>();
const stillBuilding = ref(false);

const expectedPdf = computed(() => {
  const name = job.value?.course ?? '';
  return { ac: deckPdfFile(name, 'ac'), tutor: deckPdfFile(name, 'tutor') };
});
const pdfError = computed(() => {
  const name = job.value?.course ?? '';
  return {
    ac: pdfs.value.ac ? checkDeckPdfName(pdfs.value.ac.name, name, 'ac') : undefined,
    tutor: pdfs.value.tutor ? checkDeckPdfName(pdfs.value.tutor.name, name, 'tutor') : undefined,
  };
});
const dialogLock = computed(() =>
  pdfError.value.ac ?? pdfError.value.tutor ?? (!pdfs.value.ac || !pdfs.value.tutor ? 'Choose both saved PDFs before publishing.' : ''),
);

function pickPdf(kind: DeckPdfKind, event: Event) {
  pdfs.value = { ...pdfs.value, [kind]: (event.target as HTMLInputElement).files?.[0] };
}

function openPublish() {
  if (!job.value || publishLock.value) return;
  repo.value = deckRepoName(job.value);
  publishError.value = undefined;
  publishDialog.value?.open();
}

const pdfBytes = async () => ({
  ac: new Uint8Array(await pdfs.value.ac!.arrayBuffer()),
  tutor: new Uint8Array(await pdfs.value.tutor!.arrayBuffer()),
});

async function publishPages() {
  const current = job.value;
  if (!current || publishLock.value || dialogLock.value || !repo.value) return;
  publishError.value = undefined;
  try {
    publishBusy.value = 'Signing in to GitHub…';
    const owner = await githubLogin(publishing.token);
    // The start card's QR codes point at the published Pages address, so it is fixed before the decks render.
    const next: DeckJob = { ...current, published: { url: pagesUrl(owner, repo.value, ''), at: new Date().toISOString() } };
    publishBusy.value = 'Building the decks…';
    const files = await deckSiteFiles(next, await pdfBytes());
    const status = await publishToPages(
      publishing.token,
      { owner, repo: repo.value, description: 'Peer-tutoring deck made with Knowsis', files },
      (text) => (publishBusy.value = text),
    );
    stillBuilding.value = status === 'building';
    job.value = next;
    await updateJob(next);
    publishDialog.value?.close();
  } catch (e) {
    publishError.value = e instanceof Error ? e.message : String(e);
  } finally {
    publishBusy.value = undefined;
  }
}

async function downloadZip() {
  const current = job.value;
  if (!current || publishLock.value || dialogLock.value) return;
  publishError.value = undefined;
  publishBusy.value = 'Packing the deck…';
  try {
    const files = await deckSiteFiles(current, await pdfBytes());
    download(`${deckSlug(current.course) || 'deck'}-deck.zip`, new Blob([siteZip(files, 'deck').slice()], { type: 'application/zip' }));
  } catch (e) {
    publishError.value = e instanceof Error ? e.message : String(e);
  } finally {
    publishBusy.value = undefined;
  }
}
</script>

<template>
  <header class="head">
    <div>
      <p class="crumbs"><span>Peer Tutoring Studio</span></p>
      <h1>Deck builder</h1>
      <p class="lede">Lecture handouts and lab manuals become a question-first deck: short concept cards built on whole slides, with cloze blanks on the ideas the exam tests.</p>
      <p v-if="job?.done.includes('cards')" class="lede">{{ SLIDES_NOTICE }}</p>
      <p v-if="numbers" class="lede">{{ numbers }}</p>
      <p v-if="job?.published" class="lede live" role="status">
        Published at <a :href="job.published.url" target="_blank" rel="noopener">{{ job.published.url }}</a> (<a :href="tutorLiveUrl" target="_blank" rel="noopener">tutor deck</a>)<template v-if="stillBuilding">; GitHub Pages is still building, so the link works in a few minutes</template>.
      </p>
    </div>
    <div class="actions">
      <button v-if="job?.done.includes('cards')" class="btn" type="button" @click="preview('student')">Preview student deck</button>
      <button v-if="job?.done.includes('cards')" class="btn" type="button" @click="preview('tutor')">Preview tutor deck</button>
      <button v-if="job?.done.includes('cards')" class="btn" type="button" :disabled="Boolean(printLock) || running || printing" :title="printLock" @click="printPdf('ac')">Print AC-based learning PDF</button>
      <button v-if="job?.done.includes('cards')" class="btn" type="button" :disabled="Boolean(printLock) || running || printing" :title="printLock" @click="printPdf('tutor')">Print Tutor PDF</button>
      <button v-if="job?.done.includes('cards')" class="btn" type="button" :disabled="Boolean(printLock) || running || saving" :title="printLock" @click="downloadPage('student')">Download student web page</button>
      <button v-if="job?.done.includes('cards')" class="btn" type="button" :disabled="Boolean(printLock) || running || saving" :title="printLock" @click="downloadPage('tutor')">Download tutor web page</button>
      <button v-if="job?.done.includes('cards')" class="btn btn-primary" type="button" :disabled="Boolean(publishLock) || running || Boolean(publishBusy)" :title="publishLock" @click="openPublish">{{ publishBusy ?? 'Publish' }}</button>
      <RouterLink v-if="job?.done.includes('factcheck') && job.flags.length" class="btn" :to="{ path: '/tutoring/review', query: { deck: job.id } }">
        {{ openFlags ? `Review ${openFlags} flag${openFlags === 1 ? '' : 's'}` : 'See the Review' }}
      </RouterLink>
      <RunControls v-if="job" :name="job.course" :turn="halting(job.id)" :next="next && !running ? STAGE_TEXT[next][0] : undefined" :stopped="stoppedByYou(job)" :says="SAYS.screen" @pause="haltRun(job!.id, 'pause')" @stop="haltRun(job!.id, 'stop')" @continue="run" />
      <button v-if="job && !starting" class="btn" type="button" :disabled="running || Boolean(publishBusy)" @click="starting = true">New deck</button>
      <RouterLink v-if="job && !starting" class="btn btn-quiet" :to="{ path: '/library', query: { delete: job.id } }">Delete</RouterLink>
    </div>
  </header>

  <p v-if="job?.done.includes('factcheck') && publishLock" class="inset lock" role="status">{{ publishLock }}</p>

  <p v-if="busy && !job" class="inset" role="status">{{ busy }}</p>
  <HowItWorks v-if="!job || starting" pillar="deck" :open="!job" />
  <section v-if="!job || starting" class="sheet pad start" aria-labelledby="deck-start-h" @input="acted = true">
    <h2 id="deck-start-h">Start from your course files</h2>
    <p class="muted">Each PDF is drawn in this browser.
      <template v-if="knowsisClaudeRuns">With Knowsis’s Claude the PDFs and their pages {{ HOSTED_ROUTE }}.</template>
      <template v-else-if="hosted.state !== 'checking'">The files and their pages stay on this device; only the models in your Preset see them.</template>
    </p>
    <label class="field">
      <span>Course or block</span>
      <input v-model="course" class="select" placeholder="CVS I · Regulation and labs" :disabled="running" />
    </label>
    <label class="field">
      <span>Branding line</span>
      <input v-model="brand" class="select" :disabled="running" />
    </label>
    <label class="field">
      <span>Lecture handouts and lab manuals (PDF)</span>
      <input type="file" multiple accept="application/pdf" :disabled="running" @change="pick" />
    </label>
    <span v-if="files.length" class="meta">{{ files.length }} file{{ files.length === 1 ? '' : 's' }} chosen</span>
    <SampleDecks :disabled="running" @pick="start" />
    <div class="field">
      <span id="deck-papers-l">Past papers and answer keys (optional)</span>
      <p class="muted small">PDFs or photos. Choose files, or a course folder from the AC drive so its MDCU year folders give each paper its year.</p>
      <div class="actions">
        <label class="btn">Choose files<input class="sr" type="file" multiple accept="application/pdf,image/*" aria-describedby="deck-papers-l" :disabled="running" @change="pickPapers" /></label>
        <label class="btn">Choose a folder<input class="sr" type="file" webkitdirectory aria-describedby="deck-papers-l" :disabled="running" @change="pickPapers" /></label>
      </div>
      <span v-if="paperFiles.length" class="meta">{{ paperFiles.length }} past-paper file{{ paperFiles.length === 1 ? '' : 's' }} chosen</span>
    </div>
    <div class="actions">
      <button class="btn btn-primary" type="button" :disabled="!files.length || !course.trim() || running" @click="start()">Build the deck</button>
      <button v-if="job" class="btn btn-quiet" type="button" @click="starting = false">Cancel</button>
      <RunControls v-if="reading && reading !== job?.id" name="reading the files" :turn="halting(reading)" stop-only :says="SAYS.read" @stop="haltRun(reading!, 'stop')" />
    </div>
  </section>

  <p v-if="error" class="inset err" role="alert">{{ error }}</p>

  <div v-if="job" class="cols">
    <section class="col-narrow sheet" aria-labelledby="deck-stages-h">
      <h2 id="deck-stages-h" class="pad stages-h">Stages</h2>
      <ol class="steps">
        <li v-for="(stage, i) in DECK_STAGES" :key="stage" :class="stageClass(stage)">
          <span class="dot">{{ i + 1 }}</span><span class="t">{{ STAGE_TEXT[stage][0] }}</span><span class="d">{{ stageNote(stage) }}</span>
        </li>
      </ol>
    </section>

    <div class="col-wide">
      <RunProgress v-if="busy" :step="busy" :fraction="progress" />

      <section class="section" aria-labelledby="deck-files-h">
        <div class="section-h"><h2 id="deck-files-h">Files</h2><span class="muted">{{ job.course }}</span></div>
        <div class="sheet rows">
          <div v-for="source in job.sources" :key="source.id" class="row">
            <div class="what"><b>{{ source.name }}</b><span class="meta">{{ source.pageCount }} pages</span></div>
          </div>
        </div>
      </section>

      <section v-if="job.plan" class="section" aria-labelledby="deck-plan-h">
        <div class="section-h"><h2 id="deck-plan-h">Section plan</h2><span class="muted">One per lecture and per lab</span></div>
        <div class="sheet scroll">
          <table class="table">
            <thead>
              <tr><th scope="col">ID</th><th scope="col">Section</th><th scope="col">Kind</th><th scope="col">File and pages</th><th scope="col">Cards</th><th scope="col">AC items</th></tr>
            </thead>
            <tbody>
              <tr v-for="(section, i) in job.plan.sections" :key="section.id">
                <td class="mono num">{{ section.id }}</td>
                <td><b>{{ section.short }}</b><br /><span class="muted small">{{ section.title }}</span></td>
                <td>{{ section.kind }}</td>
                <td class="small">{{ job.sources.find((s) => s.id === section.source)?.name }}, p. {{ section.from }}–{{ section.to }}</td>
                <td class="mono num">{{ job.cards[i]?.length ?? '–' }}</td>
                <td class="mono num">{{ job.done.includes('papers') ? questionsPerSection[i] : '–' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section v-if="job.paperReport && job.papers.length" class="section" aria-labelledby="deck-papers-h">
        <div class="section-h"><h2 id="deck-papers-h">Past papers</h2><span class="muted">{{ job.pool.length }} item{{ job.pool.length === 1 ? '' : 's' }}, {{ job.paperReport.merged }} repeat{{ job.paperReport.merged === 1 ? '' : 's' }} merged</span></div>
        <div class="sheet rows">
          <div v-for="r in job.paperReport.read" :key="r.file" class="row">
            <div class="what"><b>{{ r.file }}</b><span class="meta">{{ r.year }} · {{ r.kind === 'key' ? 'answer key' : 'paper' }} · {{ r.kept }} item{{ r.kept === 1 ? '' : 's' }} kept</span></div>
          </div>
          <div v-for="s in job.paperReport.skipped" :key="s.file" class="row">
            <div class="what"><b>{{ s.file }}</b><span class="meta">Skipped: {{ s.reason }}</span></div>
          </div>
        </div>
        <ul v-if="job.paperReport.dropped.length" class="muted small dropped">
          <li v-for="d in job.paperReport.dropped" :key="`${d.file}-${d.number}`">{{ d.file }}, item {{ d.number }}: left out because {{ d.reason }}.</li>
        </ul>
      </section>

      <section v-if="job.issues.length" class="section" aria-labelledby="deck-issues-h">
        <div class="section-h"><h2 id="deck-issues-h">Checks still failing</h2><span class="muted">After two repair rounds</span></div>
        <ul class="sheet pad issues">
          <li v-for="(issue, i) in job.issues" :key="i">{{ issue.section ? `Section ${issue.section}: ` : '' }}{{ issue.message }}</li>
        </ul>
      </section>
    </div>
  </div>

  <MadeWith v-if="!job || starting" kind="deck" />

  <PublishDialog
    v-if="job"
    :key="job.id"
    ref="publishDialog"
    v-model:repo="repo"
    heading="Publish this deck"
    repo-label="Repository for this deck"
    :confirm="`This deck shows the lecturers’ slides (${job.sources.map((s) => s.name).join(', ')}). I have permission to put them on a public website.`"
    zip-note="The student deck, the tutor deck, both PDFs, the slide images and the steps to publish them yourself, in one ZIP."
    :lock="dialogLock"
    :busy="publishBusy"
    :error="publishError"
    @publish="publishPages"
    @zip="downloadZip"
  >
    <template #files>
      <p class="muted small">Save both PDFs with the Print buttons first, then choose them here so their names match the links on the site.</p>
      <label class="field">
        <span class="expected">AC-based learning PDF (<span class="mono">{{ expectedPdf.ac }}</span>)</span>
        <input class="pick" type="file" accept="application/pdf" :disabled="Boolean(publishBusy)" @change="pickPdf('ac', $event)" />
        <span v-if="pdfError.ac" class="small lock" role="alert">{{ pdfError.ac }}</span>
      </label>
      <label class="field">
        <span class="expected">Tutor PDF (<span class="mono">{{ expectedPdf.tutor }}</span>)</span>
        <input class="pick" type="file" accept="application/pdf" :disabled="Boolean(publishBusy)" @change="pickPdf('tutor', $event)" />
        <span v-if="pdfError.tutor" class="small lock" role="alert">{{ pdfError.tutor }}</span>
      </label>
    </template>
    <p class="muted small">Publishes <span class="mono">index.html</span> (with QR codes for the deck and AC-based learning PDF), <span class="mono">tutor.html</span>, both PDFs and the slide images to a public repository.</p>
  </PublishDialog>
</template>

<style scoped>
.start { display: flex; flex-direction: column; gap: 12px; margin-bottom: 20px; }
.field { display: flex; flex-direction: column; gap: 6px; }
.small { font-size: 13px; }
.lock { color: var(--warn); }
.live, .expected { overflow-wrap: anywhere; }
.pick { max-width: 100%; }
.issues { margin: 0; padding-left: 36px; display: flex; flex-direction: column; gap: 6px; }
.dropped { margin: 8px 0 0; padding-left: 20px; overflow-wrap: anywhere; }
</style>
