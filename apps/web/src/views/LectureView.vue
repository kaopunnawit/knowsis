<script setup lang="ts">
import { describeChoice } from '@knowsis/ai/catalog';
import type { Flag } from '@knowsis/core';
import { isStandIn } from '@knowsis/factcheck';
import {
  FETCH_ON_THIS_COMPUTER,
  LECTURE_STAGES,
  type LectureJob,
  checkAgainstHandout,
  checkLectureLink,
  fileLectureJob,
  handoutTerms,
  jobNumbers,
  lectureDescription,
  newLectureJob,
  notesHtml,
  notesMarkdown,
  reviewLectureFlag,
  runLecture,
  stamp,
  toVtt,
  transcribedBy,
  youtubeId,
} from '@knowsis/pipelines';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import BuildIntoPlayer from '../components/BuildIntoPlayer.vue';
import RunProgress from '../components/RunProgress.vue';
import HowItWorks from '../components/HowItWorks.vue';
import RunControls from '../components/RunControls.vue';
import { appTranscribes, gateway, knowsisClaudeRuns, roles } from '../ai.ts';
import { APP_DOWNLOAD } from '../app-download.ts';
import { APP, DIGESTED } from '../brand.ts';
import { download, printDocument } from '../files.ts';
import { REACH, detectCompanion, local, splitBrowsers, transcribeFile, transcribeLink } from '../companion.ts';
import { hosted } from '../hosted.ts';
import { label, numbersLine } from '../numbers.ts';
import { SAYS } from '../halt-words.ts';
import { fileBytes, listJobs, listLectures, loadJob, opened, saveLecture, showing, unlessDeleted, updateJob } from '../jobs.ts';
import { followRun, haltRun, halting, runOnce } from '../runs.ts';
import { stoppedByYou } from '../status.ts';
import { type Ended, type Transcript, stopTranscription, takeEnd, transcribe, transcription } from '../transcription.ts';
import { type VideoPlayer, filePlayer, youtubePlayer } from '../youtube-player.ts';

const route = useRoute();
const link = ref('');
const job = ref<LectureJob>();
showing(job);
const starting = ref(false);
const checked = ref<{ videoId: string; url: string; title?: string; channel?: string }>();
const error = ref<string>();
/** The step of the run of the Job on screen. */
const runStep = ref<string>();
const progress = ref(0);
followRun(job, runStep, progress, error);
/** The transcription on this computer while it runs, whichever Lecture screen started it. */
const fetching = computed(() => (transcription.value && 'step' in transcription.value ? transcription.value : undefined));
/** From a Stop until the Knowsis App says the transcription has ended, which is at the end of its current step. */
const stopping = computed(() => Boolean(fetching.value?.halt.signal.aborted));
/** What the screen is doing: the transcription, else the run of the Job on screen. */
const busy = computed(() => fetching.value?.step ?? runStep.value);
const tab = ref<'transcript' | 'summary' | 'glossary' | 'quiz' | 'flags' | 'kit'>('transcript');
const showDescription = ref(false);
const quizAt = ref(0);
const picked = ref<Record<string, string>>({});
const playerEl = ref<HTMLElement>();
const localFile = ref<File>();
/** How a transcription here ended after a Stop: stopped at the Knowsis App, or going on there, as one that cannot stop it. */
const halted = ref<'stopped' | 'goes on'>();
// The line belongs to the transcription it tells of: whatever the screen moves on to takes it away.
watch([job, checked, localFile, link, busy, error], () => (halted.value = undefined), { flush: 'sync' });
// The first list's choice: none, one of the common browsers, or OTHER, which opens the second list.
const browser = ref('');
const otherBrowser = ref('');
// Not a name a browser could have, so no browser a Companion names can be taken for it.
const OTHER = '*';
const browsers = computed(() => splitBrowsers(local.capabilities?.cookieBrowsers));
/** The browser whose sign-in the fetch uses; undefined while "Other browsers…" has no browser chosen. */
const signIn = computed(() => (browser.value === OTHER ? otherBrowser.value || undefined : browser.value));
watch(browser, () => (otherBrowser.value = ''));
const handouts = ref<Array<{ id: string; title: string; terms: string[] }>>([]);
const handoutId = ref('');
const sources = ref<Array<{ id: string; title: string }>>([]);
const checkWith = ref('');
let player: VideoPlayer | undefined;

const lecture = computed(() => job.value?.lecture);
const flags = computed(() => lecture.value?.flags ?? []);
const reviewOf = (f: Flag) => job.value?.reviews.find((r) => r.flagId === f.id);
/** The statements of the handout check that no model judged: their Verdicts are stand-ins. */
const unchecked = computed(() => new Set((job.value?.check?.verdicts ?? []).filter(isStandIn).map((v) => v.claimId)));
const kindOf = (f: Flag) => (unchecked.value.has(f.claimId ?? '') ? 'Not checked by any model' : (KIND[f.kind] ?? f.kind));
const flagsAt = (start: number) => flags.value.filter((f) => f.locator?.kind === 'time' && f.locator.start === start);
const undecided = computed(() => flags.value.filter((f) => !reviewOf(f)).length);
const description = computed(() => (job.value ? lectureDescription(job.value) : ''));
const question = computed(() => lecture.value?.quiz[quizAt.value]);
const t = (sec: number) => stamp(Math.floor(sec));
/** Whether the Knowsis App's fetch is offered: it says it can fetch a link, or it is the transcriber, which a link goes to. */
const canFetch = computed(() => !!local.capabilities?.cookieBrowsers || appTranscribes.value);
/**
 * What the Knowsis App does, said where it does not answer. With the transcriber Role empty, it is one of two ways to
 * fill it, or the only one on Knowsis's Claude; until the site has said which this is, no key is asked for, as on Home.
 */
const appWay = computed(() =>
  roles.value.transcriber || hosted.state === 'checking'
    ? `A lecture file, or a link that needs your sign-in, is transcribed on this computer by the ${APP}.`
    : knowsisClaudeRuns.value
      ? `A lecture link or file needs the ${APP}, which transcribes on this computer.`
      : `To transcribe a lecture, add a Google Gemini key in AI connections, or use the ${APP}, which transcribes on this computer.`,
);
const browserName = (name: string) => name[0]!.toUpperCase() + name.slice(1);

// Set once the person types or picks anything in the form, checks a link, has the Companion fetch one here or a transcript
// is analysed here, so the saved lectures read as the screen opens never replace what they started, nor its video.
let acted = false;

onMounted(async () => {
  void detectCompanion();
  const saved = await listJobs();
  sources.value = saved.map((j) => ({ id: j.id, title: j.plan?.lecture?.title ?? j.title }));
  handouts.value = sources.value.map((s, i) => ({ ...s, terms: handoutTerms(saved[i]!) })).filter((h) => h.terms.length);
  const lectures = await listLectures();
  if (!acted) {
    // How a Stop ended, taken as this screen appeared, is not what the saved lecture opened here moves on from.
    const said = halted.value;
    job.value = opened(lectures, route.query.job);
    halted.value = said;
  }
  // The handout a check already ran against comes first, so reopening the screen never starts that check over by default.
  checkWith.value = saved.find((j) => j.source.id === job.value?.check?.sourceId)?.id ?? job.value?.handout?.id ?? sources.value[0]?.id ?? '';
  if (!acted && job.value?.videoId) await mountPlayer(job.value.videoId);
});

function attachFile(file: File | undefined) {
  if (!file || !playerEl.value) return;
  player?.destroy();
  const host = document.createElement('div');
  playerEl.value.replaceChildren(host);
  player = filePlayer(host, URL.createObjectURL(file));
}

function pickFile(event: Event) {
  acted = true;
  localFile.value = (event.target as HTMLInputElement).files?.[0];
  checked.value = undefined;
  job.value = undefined;
  starting.value = false;
  nextTick(() => attachFile(localFile.value));
}

/** The Knowsis App: the Companion transcribes the file on this computer, then the writer analyses it as usual. */
function startFile() {
  const file = localFile.value;
  if (!file) return;
  // The file's own player: by the time the transcript is back, the screen may show another video, or be gone.
  const playing = player;
  error.value = undefined;
  // The Companion's transcription is the lecture's first Stage, done before its Job is saved.
  void transcribe('Sending the file to the Companion…', async (report, signal) => {
    const segments = await transcribeFile(file, (fraction, message) => report(`Transcribing on this computer: ${message}`, fraction / LECTURE_STAGES.length), signal);
    return { name: file.name, durationSec: playing?.duration() || Math.max(1, ...segments.map((s) => s.end)), segments };
  });
}

/** The Knowsis App: the Companion fetches the link (Drive, MDCU E-Learning, HLS, a file, a YouTube video you can watch signed in) and transcribes it. */
function startLink() {
  acted = true;
  error.value = undefined;
  checked.value = undefined;
  void transcribe('Asking the Companion to fetch the link…', async (report, signal) => {
    const got = await transcribeLink(link.value.trim(), signIn.value || undefined, (fraction, message) => report(message, fraction / LECTURE_STAGES.length), signal);
    const title = got.title ?? 'Lecture';
    return { name: title, title, durationSec: got.durationSec ?? Math.max(1, ...got.segments.map((s) => s.end)), segments: got.segments };
  });
}

/** A transcription on this computer has ended: its lecture is analysed on this screen, or the screen says how a Stop ended it, or why it failed. */
function ended(end: Ended) {
  if ('transcript' in end) void analyseHere(end.transcript).catch((e: unknown) => (error.value = e instanceof Error ? e.message : String(e)));
  else if ('halted' in end) halted.value = end.halted;
  else error.value = end.error;
}
// The Lecture screen in view takes the end, whichever screen started the transcription: a transcript that came back while
// none was shown is analysed only now, where its Job shows with Pause and Stop.
watch(transcription, () => {
  const end = takeEnd();
  if (end) ended(end);
}, { immediate: true });

async function analyseHere(transcript: Transcript) {
  acted = true;
  starting.value = false;
  localFile.value = undefined;
  job.value = fileLectureJob({ id: `l-${Date.now().toString(36)}`, ...transcript, backend: local.capabilities?.auto ?? 'local Whisper' });
  await saveLecture(job.value);
  await run();
}

async function printNotes() {
  if (!lecture.value) return;
  error.value = undefined;
  try {
    await printDocument(notesHtml(lecture.value));
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  }
}
onBeforeUnmount(() => player?.destroy());

async function mountPlayer(videoId: string) {
  player?.destroy();
  await nextTick();
  if (!playerEl.value) return;
  const host = document.createElement('div');
  playerEl.value.replaceChildren(host);
  player = await youtubePlayer(host, videoId);
}

function seek(sec: number) {
  player?.seek(sec);
  playerEl.value?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

async function check() {
  acted = true;
  error.value = undefined;
  checked.value = undefined;
  if (canFetch.value && !youtubeId(link.value)) {
    error.value = FETCH_ON_THIS_COMPUTER;
    return;
  }
  const result = await checkLectureLink(link.value);
  if (!result.ok) {
    error.value = result.message;
    return;
  }
  checked.value = result;
  job.value = undefined;
  starting.value = false;
  await mountPlayer(result.videoId);
}

async function start() {
  if (!checked.value || !player) return;
  const durationSec = player.duration();
  if (!durationSec) {
    error.value = 'The player has not read the video’s length yet. Wait a moment and press Start again.';
    return;
  }
  const handout = handouts.value.find((h) => h.id === handoutId.value);
  job.value = newLectureJob({
    id: `l-${Date.now().toString(36)}`,
    url: checked.value.url,
    videoId: checked.value.videoId,
    title: checked.value.title ?? 'Lecture',
    ...(checked.value.channel ? { channel: checked.value.channel } : {}),
    durationSec,
    ...(handout ? { handout } : {}),
  });
  // As the first read does for a saved lecture: the handout picked for it is the one offered to check it against, or the newest when none was picked.
  checkWith.value = handout?.id ?? sources.value[0]?.id ?? '';
  checked.value = undefined;
  await saveLecture(job.value);
  await run();
}

async function run() {
  const id = job.value?.id;
  if (!id) return;
  error.value = undefined;
  try {
    runStep.value = 'Starting…';
    await runOnce(id, { list: listLectures, save: updateJob }, async (current, report) => runLecture(current, { gateway: await gateway(), ...report }));
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    runStep.value = undefined;
  }
}

/** Checks what the tutor says against a handout's own pages (#47); its Flags join the lecture's, for the same Review and pin. */
async function checkHandout() {
  const id = job.value?.id;
  const handout = sources.value.find((h) => h.id === checkWith.value);
  if (!id || !handout) return;
  error.value = undefined;
  try {
    runStep.value = 'Starting…';
    const saved = await loadJob(handout.id);
    if (!saved) throw new Error('That handout is no longer saved in this browser.');
    await runOnce(id, { list: listLectures, save: updateJob }, async (current, report) =>
      checkAgainstHandout(current, saved.source, { gateway: await gateway(), image: (page) => fileBytes(`full:${handout.id}:${page}`), ...report }),
    );
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    runStep.value = undefined;
  }
}

async function decide(flag: Flag, decision: 'approve' | 'reject') {
  if (!job.value) return;
  const reviewer = localStorage.getItem('synapse.reviewer') || 'Tutor';
  job.value = reviewLectureFlag(job.value, { flagId: flag.id, decision, reviewer, at: new Date().toISOString() });
  await updateJob(job.value).catch(unlessDeleted);
}

function answer(option: number) {
  const q = question.value;
  if (!q) return;
  picked.value = { ...picked.value, [q.item.id]: 'ABCDE'[option]! };
}

const copied = ref<string>();
async function copyDescription() {
  try {
    await navigator.clipboard.writeText(description.value);
    copied.value = description.value;
  } catch {
    document.querySelector<HTMLTextAreaElement>('#yt-text')?.select();
  }
}

const KIND: Record<string, string> = {
  factual_error: 'Factual error',
  misspoken: 'Misspoken',
  unclear: 'Unclear',
  oversimplified: 'Oversimplified',
  inconsistent: 'Inconsistent',
  possible_asr_error: 'Check the audio',
  contradicted: 'Not what the handout says',
  uncertain: 'The handout does not settle it',
};
const page = (f: Flag) => (f.evidence?.kind === 'page' ? ` · handout page ${f.evidence.page}` : '');
// A Lecture has no Verdicts, and its Flags are those of its Lecture Format file. The Companion transcribes outside the
// Stages, so such a transcript has no time: the line then gives none, where the analysis alone would read far too short.
const numbers = computed(() => {
  const j = job.value;
  if (!j || !LECTURE_STAGES.every((s) => j.done.includes(s))) return undefined;
  return numbersLine(jobNumbers({ ...j, flags: flags.value, spent: j.spent.transcribe === undefined ? {} : j.spent }));
});
/** Who transcribed the lecture: the models its log names, else the transcriber Role's model, which will. */
const transcribers = computed(() => {
  const named = job.value ? transcribedBy(job.value) : [];
  return named.length ? named.map(label).join(', ') : roles.value.transcriber && describeChoice(roles.value.transcriber);
});
const resumable = computed(() => job.value && !job.value.done.includes('analyze') && !busy.value);
const turn = computed(() => (job.value ? halting(job.value.id) : { running: false }));
</script>

<template>
  <header class="head">
    <div>
      <p class="crumbs"><span>{{ DIGESTED }}</span><template v-if="job"><span>/</span><span>{{ job.channel ?? (job.source === 'file' ? 'Companion' : 'YouTube') }}</span></template></p>
      <h1>{{ lecture?.source.title ?? job?.title ?? DIGESTED }}</h1>
      <p class="lede">
        <template v-if="job">
          <template v-if="job.source === 'file'">{{ job.url }} · {{ t(job.durationSec) }} · transcribed on this computer by the Companion</template>
          <template v-else>
            {{ job.channel ? `${job.channel} on YouTube` : 'YouTube' }} · {{ t(job.durationSec) }} · Thai with English terms<template v-if="transcribers"> ·
            transcribed by {{ transcribers }}</template><template v-if="job.handout">
              · {{ job.handout.terms.length }} key terms from “{{ job.handout.title }}” as spelling hints</template>
          </template>
        </template>
        <template v-else>Paste a public YouTube lecture to get a transcript, chapters, a summary, a quiz that jumps to its moment and flagged errors.</template>
      </p>
      <p v-if="numbers" class="lede">{{ numbers }}</p>
    </div>
    <div v-if="job" class="actions">
      <template v-if="lecture">
        <button class="btn" type="button" @click="download(`${job!.videoId ?? job!.id}.vtt`, toVtt(lecture.segments), 'text/vtt')">Download captions</button>
        <button class="btn" type="button" :aria-pressed="showDescription" @click="showDescription = !showDescription">YouTube description</button>
        <button class="btn" type="button" @click="download(`${job!.videoId ?? job!.id}.lecture.json`, JSON.stringify(lecture, null, 2), 'application/json')">Lecture Format</button>
        <button class="btn" type="button" @click="download(`${job!.videoId ?? job!.id}.notes.md`, notesMarkdown(lecture), 'text/markdown')">Download notes (Markdown)</button>
        <button class="btn" type="button" @click="printNotes">Print notes to PDF</button>
        <button class="btn" type="button" @click="download(`${job!.videoId ?? job!.id}.notes.html`, notesHtml(lecture), 'text/html')">Download notes (web page)</button>
      </template>
      <button v-if="!starting" class="btn" type="button" :disabled="!!busy" @click="starting = true">New lecture</button>
      <RouterLink v-if="job && !starting" class="btn btn-quiet" :to="{ path: '/library', query: { delete: job.id } }">Delete</RouterLink>
    </div>
  </header>

  <HowItWorks v-if="!job || starting || checked || localFile" pillar="lecture" :open="!job" />
  <!-- Check link serves a model that watches the link. Where the App transcribes, its own Start fetches the link, and Enter starts nothing. -->
  <form v-if="!job || starting || checked || localFile" class="sheet pad start" @submit.prevent="appTranscribes || check()" @input="acted = true">
    <label class="field">
      <span>{{ canFetch ? 'YouTube link, or any lecture link' : 'YouTube link' }}</span>
      <input v-model="link" class="select" type="url" inputmode="url" placeholder="https://www.youtube.com/watch?v=…" required />
    </label>
    <label v-if="handouts.length" class="field">
      <span>Handout, for spelling hints (optional)</span>
      <select v-model="handoutId" class="select">
        <option value="">None</option>
        <option v-for="h in handouts" :key="h.id" :value="h.id">{{ h.title }} · {{ h.terms.length }} key terms</option>
      </select>
      <span class="muted small">For a YouTube lecture, its key terms go to the transcriber, so English terms are spelled as the handout spells them. A lecture the Companion transcribes does not use them.</span>
    </label>
    <div class="actions">
      <button v-if="!appTranscribes" class="btn" type="submit">Check link</button>
      <button v-if="checked" class="btn btn-primary" type="button" @click="start">Start: transcribe and analyse</button>
      <button v-if="job" class="btn btn-quiet" type="button" @click="starting = false">Cancel</button>
    </div>
    <p v-if="checked" class="muted small">{{ checked.title }}{{ checked.channel ? ` · ${checked.channel}` : '' }}</p>
    <div v-if="canFetch" class="field local">
      <span v-if="appTranscribes">The {{ APP }} fetches the link above and transcribes it on this computer</span>
      <span v-else>Or let the Companion fetch the link above on this computer ({{ APP }})</span>
      <span class="muted small">It reads Google Drive, MDCU E-Learning, an HLS stream, a video file link, or a YouTube video, public or one you can watch while signed in.</span>
      <label class="field">
        <span>Sign-in to use</span>
        <select v-model="browser" class="select">
          <option value="">None: the link is public</option>
          <option v-for="b in browsers.common" :key="b" :value="b">Use my {{ browserName(b) }} sign-in</option>
          <option v-if="browsers.others.length" :value="OTHER">Other browsers…</option>
        </select>
        <span class="muted small">For a video that plays only while you are signed in. The Companion reads that browser’s sign-in on this computer and never sends it anywhere else.</span>
      </label>
      <div v-if="browser === OTHER" class="field">
        <span id="other-browsers">Other browsers</span>
        <select v-model="otherBrowser" class="select" aria-labelledby="other-browsers" aria-describedby="other-browsers-hint">
          <option value="" disabled>Choose a browser</option>
          <option v-for="b in browsers.others" :key="b" :value="b">Use my {{ browserName(b) }} sign-in</option>
        </select>
        <span id="other-browsers-hint" class="muted small">Choose the browser you are signed in with. Start waits until you do.</span>
      </div>
      <button class="btn btn-primary" type="button" :disabled="!link.trim() || !!busy || signIn === undefined" @click="startLink">Start: fetch and transcribe on this computer</button>
    </div>
    <div v-if="local.version" class="field local">
      <span>Or a lecture file, transcribed on this computer ({{ APP }})</span>
      <input type="file" accept="video/*,audio/*" aria-label="Lecture file" @change="pickFile" />
      <span class="muted small">The Companion {{ local.version }} runs Whisper with {{ local.capabilities?.auto ?? 'the best backend it finds' }}; the file never leaves this computer.</span>
      <button v-if="localFile" class="btn btn-primary" type="button" :disabled="!!busy" @click="startFile">Start: transcribe on this computer</button>
    </div>
    <p v-if="local.reach" class="muted small">{{ appWay }} {{ REACH[local.reach] }}</p>
    <p v-else-if="local.checked && !local.version" class="muted small">
      {{ appWay }}
      <a :href="APP_DOWNLOAD.href">{{ APP_DOWNLOAD.words }}</a>, then reload this page. {{ APP_DOWNLOAD.firstRun }}
    </p>
    <template v-if="local.checked && !local.version && !local.reach && APP_DOWNLOAD.steps.length">
      <p class="muted small"><b>{{ APP_DOWNLOAD.stepsTitle }}</b></p>
      <ol class="muted small first-run"><li v-for="step in APP_DOWNLOAD.steps" :key="step">{{ step }}</li></ol>
    </template>
  </form>
  <p v-if="job?.source === 'file' && !busy" class="muted small">
    To play the recording beside the transcript, choose the file again:
    <input type="file" accept="video/*,audio/*" aria-label="Play the lecture file" @change="attachFile(($event.target as HTMLInputElement).files?.[0])" />
  </p>

  <p v-if="error" class="inset err" role="alert">{{ error }}</p>
  <p v-if="halted === 'stopped'" class="inset" role="status">Stopped. The Knowsis App ended the transcription on this computer.</p>
  <p v-else-if="halted" class="inset" role="status">
    Stopped on this screen only: this Knowsis App cannot stop a transcription it has started. It goes on transcribing on this computer to the end,
    unless you close the Knowsis App; nothing from it is analysed. Knowsis App 0.1.2 and later can stop one. <a :href="APP_DOWNLOAD.href">{{ APP_DOWNLOAD.words }}</a>.
  </p>
  <RunProgress v-if="busy" :step="busy" :fraction="fetching?.fraction ?? progress" />
  <p v-if="busy && stopping" class="muted small">The Knowsis App ends the transcription at the end of its current step, which can take a few minutes on this computer.</p>
  <!-- The screen's own lines say how a transcription here ended, so this Stop says nothing itself. -->
  <div v-if="busy && fetching && !stopping" class="actions"><RunControls name="the transcription on this computer" :turn="{ running: true }" stop-only :says="{ pause: '', stop: '' }" @stop="stopTranscription" /></div>
  <div v-if="job && (resumable || turn.running || turn.why)" class="actions">
    <RunControls :name="lecture?.source.title ?? job.title" :turn="turn" :next="resumable ? '' : undefined" :stopped="stoppedByYou(job)" :says="lecture ? SAYS.check : SAYS.screen" @pause="haltRun(job!.id, 'pause')" @stop="haltRun(job!.id, 'stop')" @continue="run" />
  </div>

  <div class="cols">
    <div class="col-wide">
      <div class="stack">
        <div ref="playerEl" class="video-frame" :hidden="!job && !checked && !localFile"></div>
        <div v-if="lecture" class="timeline" role="img" :aria-label="`${flags.length} flagged moments`">
          <span class="track"></span>
          <span v-for="f in flags" :key="f.id" class="mark" :style="{ left: `${((f.locator as { start: number }).start / lecture.source.durationSec) * 100}%` }"></span>
        </div>
        <p v-if="lecture && flags.length" class="muted small">Amber marks: {{ flags.length }} flagged {{ flags.length === 1 ? 'moment' : 'moments' }}, {{ undecided }} still to decide.</p>
      </div>

      <section v-if="lecture" class="sheet pad stack" aria-labelledby="ch-h">
        <h2 id="ch-h">Chapters</h2>
        <ul class="chapters">
          <li v-for="c in lecture.chapters" :key="c.start">
            <button class="ts num link" type="button" @click="seek(c.start)">{{ t(c.start) }}</button><span>{{ c.title }}</span>
          </li>
        </ul>
      </section>

      <section v-if="question" class="sheet pad stack" aria-labelledby="quiz-h">
        <div class="section-h"><h2 id="quiz-h">Quiz</h2><span class="mono muted num">Question {{ quizAt + 1 }} of {{ lecture!.quiz.length }}</span></div>
        <p class="q">{{ question.item.stem }}</p>
        <div class="opts">
          <button
            v-for="(o, i) in question.item.options"
            :key="o"
            class="opt"
            type="button"
            :class="{ right: picked[question.item.id] && 'ABCDE'[i] === question.item.answer, wrong: picked[question.item.id] === 'ABCDE'[i] && 'ABCDE'[i] !== question.item.answer }"
            @click="answer(i)"
          >
            <span class="l">{{ 'ABCDE'[i] }}</span><span>{{ o }}</span>
          </button>
        </div>
        <p v-if="picked[question.item.id]" class="small">{{ question.item.explanation }}</p>
        <p class="muted small">
          Taught at <button class="link mono" type="button" @click="seek(question.anchor.start)">{{ t(question.anchor.start) }}</button>. The answer jumps the video to that moment.
        </p>
        <div class="actions">
          <button class="btn" type="button" :disabled="quizAt === 0" @click="quizAt--">Previous</button>
          <button class="btn" type="button" :disabled="quizAt >= lecture!.quiz.length - 1" @click="quizAt++">Next question</button>
        </div>
      </section>

      <section v-if="showDescription && lecture" class="sheet pad stack" aria-labelledby="yt-h">
        <div class="section-h"><h2 id="yt-h">YouTube description</h2><span class="muted">Starts at 0:00, no &lt; or &gt;, under 5,000 characters</span></div>
        <textarea id="yt-text" aria-labelledby="yt-h" class="select yt" readonly :value="description" rows="12"></textarea>
        <div class="actions"><button class="btn" type="button" @click="copyDescription">{{ copied === description ? 'Copied' : 'Copy' }}</button></div>
      </section>
    </div>

    <section v-if="lecture" class="sheet tx-panel" aria-labelledby="tx-h">
      <h2 id="tx-h" class="pad tx-h">Transcript</h2>
      <div class="tabs tx-tabs" role="group" aria-label="Lecture panels">
        <button type="button" :aria-pressed="tab === 'transcript'" @click="tab = 'transcript'">Transcript</button>
        <button type="button" :aria-pressed="tab === 'summary'" @click="tab = 'summary'">Summary</button>
        <button v-if="lecture.glossary" type="button" :aria-pressed="tab === 'glossary'" @click="tab = 'glossary'">Glossary {{ lecture.glossary.length }}</button>
        <button type="button" :aria-pressed="tab === 'quiz'" @click="tab = 'quiz'">Quiz</button>
        <button type="button" :aria-pressed="tab === 'flags'" @click="tab = 'flags'">Flags {{ flags.length }}</button>
        <button type="button" :aria-pressed="tab === 'kit'" @click="tab = 'kit'">Build this into your player</button>
      </div>
      <div v-if="tab === 'transcript'" class="tx">
        <div v-for="s in lecture.segments" :key="s.start" class="tx-line" :class="{ flagged: flagsAt(s.start).length }">
          <button class="ts num link" type="button" :aria-label="`Play from ${t(s.start)}`" @click="seek(s.start)">{{ t(s.start) }}</button>
          <span lang="th" class="said" @click="seek(s.start)">{{ s.text }}</span>
          <div v-for="f in flagsAt(s.start)" :key="f.id" class="fix">
            <span class="top"><span class="v v-warn">{{ kindOf(f) }}</span><span class="sev">{{ f.severity }}{{ page(f) }}</span></span>
            <p lang="th">{{ f.suggestion ?? f.message }}</p>
            <div v-if="!reviewOf(f)" class="actions">
              <button v-if="f.suggestion" class="btn btn-primary" type="button" @click="decide(f, 'approve')">Approve and pin</button>
              <button class="btn" type="button" @click="decide(f, 'reject')">Dismiss</button>
            </div>
            <span v-else class="v v-ok">{{ reviewOf(f)!.decision === 'reject' ? 'Dismissed' : 'Pinned to the description' }}</span>
          </div>
        </div>
      </div>
      <BuildIntoPlayer v-else-if="tab === 'kit'" @download="download('lecture.json', JSON.stringify(lecture, null, 2), 'application/json')" />
      <div v-else-if="tab === 'summary'" class="pad stack">
        <p lang="th">{{ lecture.summary.overview }}</p>
        <ul class="plain">
          <li v-for="b in lecture.summary.bullets" :key="b.text">
            <button v-if="b.start !== undefined" class="link mono" type="button" @click="seek(b.start)">{{ t(b.start) }}</button> <span lang="th">{{ b.text }}</span>
          </li>
        </ul>
      </div>
      <div v-else-if="tab === 'glossary'" class="pad stack">
        <div v-for="g in lecture.glossary" :key="g.term" class="qrow">
          <p><b>{{ g.term }}</b> <button class="link mono" type="button" @click="seek(g.start)">{{ t(g.start) }}</button></p>
          <p lang="th" class="small">{{ g.definition }}</p>
        </div>
      </div>
      <div v-else-if="tab === 'quiz'" class="pad stack">
        <div v-for="(q, i) in lecture.quiz" :key="q.item.id" class="qrow">
          <p><b>{{ i + 1 }}.</b> {{ q.item.stem }} <span class="muted">({{ q.item.answer }})</span></p>
          <p class="small muted">{{ q.item.explanation }} <button class="link mono" type="button" @click="seek(q.anchor.start)">{{ t(q.anchor.start) }}</button></p>
        </div>
      </div>
      <div v-else class="pad stack">
        <div v-if="sources.length" class="field">
          <span>Check what is said against a handout</span>
          <div class="actions">
            <select v-model="checkWith" class="select" aria-label="Handout to check against">
              <option v-for="h in sources" :key="h.id" :value="h.id">{{ h.title }}</option>
            </select>
            <button class="btn" type="button" :disabled="!checkWith || !!busy" @click="checkHandout">Check against this handout</button>
          </div>
          <span class="muted small">The verifier sees each statement with only the handout pages that cover it. Another handout starts the check over.</span>
          <span v-if="job?.check" class="muted small">Checked {{ job.check.verdicts.length - unchecked.size }} of the {{ job.check.statements.filter((s) => s.pages.length).length }} statements the handout covers.</span>
          <span v-if="unchecked.size" class="muted small">{{ unchecked.size }} {{ unchecked.size === 1 ? 'statement' : 'statements' }} not checked by any model.</span>
        </div>
        <div v-for="f in flags" :key="f.id" class="qrow">
          <p><button class="link mono" type="button" @click="seek((f.locator as { start: number }).start)">{{ t((f.locator as { start: number }).start) }}</button> <span class="v v-warn">{{ kindOf(f) }}</span> {{ f.severity }}{{ page(f) }}</p>
          <p lang="th" class="small">{{ f.message }}</p>
          <p v-if="f.suggestion" lang="th" class="small"><b>Fix:</b> {{ f.suggestion }}</p>
          <span v-if="reviewOf(f)" class="v v-ok">{{ reviewOf(f)!.decision === 'reject' ? 'Dismissed' : 'Pinned' }}</span>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.start { display: flex; flex-direction: column; gap: 12px; max-width: 72ch; }
.field { display: flex; flex-direction: column; gap: 6px; font-weight: 600; font-size: 14px; }
.stack { display: flex; flex-direction: column; gap: 10px; }
.small { font-size: 13.5px; }
.err { color: var(--bad); }
.video-frame { aspect-ratio: 16 / 9; width: 100%; border-radius: 8px; overflow: hidden; background: #1b2230; }
.video-frame :deep(iframe), .video-frame :deep(div), .video-frame :deep(video) { width: 100%; height: 100%; border: 0; }
.local { border-top: 1px solid var(--rule); padding-top: 12px; font-weight: 600; }
.link { padding: 0; border: 0; background: none; color: var(--accent); font: inherit; cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
.chapters li { align-items: baseline; }
.q { font-weight: 500; }
.opt.wrong { border-color: var(--bad); background: var(--bad-soft); }
.tx-panel { flex: 1 1 400px; min-width: 0; display: flex; flex-direction: column; max-height: 90vh; }
.tx-h { padding-bottom: 0; }
.tx-tabs { padding: 0 12px; }
.tx { overflow-y: auto; }
.said { cursor: pointer; }
.plain { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 6px; }
.qrow { display: flex; flex-direction: column; gap: 4px; padding-bottom: 10px; border-bottom: 1px solid var(--rule); }
.yt { width: 100%; padding: 10px; font: 13px/1.5 var(--f-mono); min-height: 220px; }
</style>
