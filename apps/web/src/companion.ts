import type { Segment } from '@knowsis/pipelines';
import { COMPANION, runCompanionJob } from '@knowsis/pipelines/companion';
import { computed, reactive } from 'vue';
import { APP_DOWNLOAD } from './app-download.ts';

export interface Capabilities {
  gpus: string[];
  /** null when no speech-to-text backend is installed. */
  auto: string | null;
  whisperCpp: string[];
  /** Browsers whose sign-in the Companion can borrow to fetch a link; absent on a Companion that cannot fetch links. */
  cookieBrowsers?: string[];
}

/** What the browser says when it stands between this page and the Companion (#61): it is asking the person, or it refused. */
type Reach = 'asking' | 'blocked';

export const local = reactive<{ checked: boolean; version?: string; capabilities?: Capabilities; reach?: Reach }>({ checked: false });

/** This Studio is the one the Knowsis App serves at its own address (`pnpm build:app`), not Knowsis Web. */
export const IN_APP = import.meta.env.MODE === 'app';

/**
 * The first Knowsis App that answers a ChatGPT plan's request in full: 0.1.2 returns an empty answer for it (fixed in
 * 0.1.3, #449), which a Stage reads as an answer in the wrong shape. Only the plan needs it; transcribing on this
 * computer works with any App. Compared number by number, so 0.1.10 is newer than 0.1.3. A version that is not three
 * numbers, such as a Companion run from source, is not called old.
 */
const PLAN_MIN_VERSION = '0.1.3';
const numbers = (version: string) => (/^(\d+)\.(\d+)\.(\d+)/.exec(version) ?? []).slice(1).map(Number);

/** Why the plan is set aside, in one sentence, while the Knowsis App is too old for it; absent while it is new enough, and while none answers. */
export const oldAppCause = computed(() => {
  const [have, need] = [numbers(local.version ?? ''), numbers(PLAN_MIN_VERSION)];
  const at = have.findIndex((n, i) => n !== need[i]);
  if (at < 0 || have[at]! > need[at]!) return undefined;
  return `The Knowsis App on this computer is version ${local.version}, and making material on a ChatGPT plan needs ${PLAN_MIN_VERSION} or newer.`;
});

/** What to tell a person whose Knowsis App is too old for the plan, in the order they do it: the cause, then the steps. */
export const oldApp = computed(() => {
  if (!oldAppCause.value) return undefined;
  const { words, firstRun, steps } = APP_DOWNLOAD;
  // A system with numbered steps has them listed under the message; one without has what it asks of a person in a sentence.
  return `${oldAppCause.value} Quit the Knowsis App and remove any older copy of it from this computer, so the new one is the one that opens. ${words}.${steps.length ? '' : ` ${firstRun}`} Then reload this page.`;
});

/**
 * What the website says where no Knowsis App answers and a person wants to sign in with ChatGPT: the sign-in, and the
 * work on that plan, happen in the App's own window (ADR 0007).
 */
export const GET_THE_APP = `The ChatGPT sign-in happens in the Knowsis App, which shows Knowsis Studio in a window of its own. ${APP_DOWNLOAD.words}, then sign in there. ${APP_DOWNLOAD.firstRun}`;

/** What every screen says in place of how to get the Knowsis App while the browser stands in the way. */
export const REACH: Record<Reach, string> = {
  asking: 'Your browser is asking whether this page may reach apps on this computer. Choose Allow so this page can reach the Knowsis App.',
  blocked:
    'Your browser is blocking this page from reaching the Knowsis App on this computer. To allow it in Chrome, click the icon at the left ' +
    'of the address bar, choose Site settings, and set Apps on device (Local network access in an older Chrome) to Allow.',
};

/**
 * Chrome asks a person before a page from the internet reaches an app on their own computer: newer versions call the
 * permission `loopback-network`, older ones `local-network-access`, and Firefox and Safari have neither. Read once, it
 * follows every later answer, and each answer has the Companion looked for again, so Allow finds it with no reload.
 */
let permission: Promise<PermissionStatus | undefined> | undefined;
async function queryPermission() {
  for (const name of ['loopback-network', 'local-network-access']) {
    try {
      const status = await navigator.permissions.query({ name: name as PermissionName });
      status.addEventListener('change', () => void detectCompanion());
      return status;
    } catch {}
  }
}

// Only the newest check writes what it found: a request the browser held while it asked can end, out of time, after a
// later check has already found the Companion. A check that was overtaken ends when the newest does.
let checks = 0;
let newest: Promise<void> | undefined;

/**
 * Asks the Companion whether it is running; quietly answers Knowsis Web when nothing listens. It ends once the health
 * check and the ChatGPT plan are read. What the Companion can transcribe with follows into `local.capabilities`: the
 * Knowsis App's first answer to that can take seconds, and nothing that asks how to connect an AI waits for it (#431).
 */
export const detectCompanion = (): Promise<void> => (newest = detect(++checks));

async function detect(check: number): Promise<void> {
  const was = local.version;
  try {
    const health = await fetch(`${COMPANION}/health`, { signal: AbortSignal.timeout(1500) });
    if (!health.ok) throw new Error(String(health.status));
    const body = (await health.json()) as { version: string };
    if (check !== checks) return newest;
    local.version = body.version;
    delete local.reach;
  } catch (error) {
    // In the Knowsis App this page came from the App, so the App is there: a check that failed (a busy moment) is tried
    // again, and no screen says to get the App or to let the browser reach it.
    if (IN_APP) return void setTimeout(() => check === checks && void detectCompanion(), 2000);
    const state = (await (permission ??= queryPermission()))?.state;
    if (check !== checks) return newest;
    delete local.version;
    delete local.capabilities;
    // Chrome holds the request while its question waits for an answer, so the check runs out of time; a refusal, a
    // page on this computer (never asked about) and no App listening all end it at once.
    if (state === 'denied') local.reach = 'blocked';
    else if (state === 'prompt' && error instanceof DOMException && error.name === 'TimeoutError') local.reach = 'asking';
    else delete local.reach;
  }
  if (check === checks) local.checked = true;
  if (local.version) void readCapabilities();
  // The ChatGPT plan is the Companion's: read when one answers, and read again, which forgets it, when that one is gone.
  // The check ends once it is read, so a person signed in with ChatGPT is not asked to connect an AI meanwhile (#411).
  if (local.version || was) await import('./chatgpt.ts').then(({ readPlan }) => readPlan()).catch(() => undefined);
}

/** Kept only while a Companion still answers, so a late answer does not outlive it. */
async function readCapabilities() {
  try {
    const capabilities = (await (await fetch(`${COMPANION}/capabilities`)).json()) as Capabilities;
    if (local.version) local.capabilities = capabilities;
  } catch {}
}

/** Sends a lecture file to the Companion's local speech-to-text and waits for its segments. */
export async function transcribeFile(file: File, onProgress: (fraction: number, message: string) => void, signal?: AbortSignal): Promise<Segment[]> {
  const form = new FormData();
  form.append('file', file);
  return (await runCompanionJob(form, onProgress, { start: 'The Companion could not start: ', fail: 'Local transcription failed: ' }, signal)).segments;
}

/**
 * Asks the Companion to fetch a lecture link (Drive, MDCU E-Learning, HLS, a media file or YouTube) and transcribe it.
 * `browser` names the browser whose sign-in the Companion may use; the cookies never leave it. A failure carries the
 * Companion's own plain sentence, which the screen shows as it is.
 */
export async function transcribeLink(link: string, browser: string | undefined, onProgress: (fraction: number, message: string) => void, signal?: AbortSignal) {
  const form = new FormData();
  form.append('link', link);
  if (browser) form.append('browser', browser);
  const { segments, title, durationSec } = await runCompanionJob(form, onProgress, undefined, signal);
  return { segments, title: title ?? undefined, durationSec: durationSec ?? undefined };
}

/** The browsers most people use, in the order the Lecture screen offers them. */
const COMMON_BROWSERS = ['chrome', 'firefox', 'safari'];

/** A Companion's browsers in two lists: the common ones it can read, and its others, which sit behind "Other browsers…". */
export function splitBrowsers(all: string[] = []): { common: string[]; others: string[] } {
  return { common: COMMON_BROWSERS.filter((b) => all.includes(b)), others: all.filter((b) => !COMMON_BROWSERS.includes(b)) };
}
