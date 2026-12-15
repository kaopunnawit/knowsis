import { type UserContent, generateText } from 'ai';
import { CHECK_VERSION, type Connections, type ModelCheck, type ModelChoice, PRESETS, type ProviderId } from './catalog.ts';
import { type Problem, explain, languageModel, ollamaContext, providerOptions, sliderLabel, widenContext, widerContext } from './gateway.ts';

export type ConnectionTest =
  | { ok: true; model: string; ms: number; models?: string[] }
  | { ok: false; problem: Problem; message: string; models?: string[]; context?: number };

// The cheapest current model per provider, so a test costs a fraction of a cent.
const PROBE_MODEL = {
  anthropic: 'claude-haiku-5-5',
  google: 'gemini-3.5-flash-lite',
  openai: 'gpt-6-luna',
  openrouter: 'openai/gpt-6-luna',
} as const;

/** The ChatGPT plan is not tested with a request: its sign-in is the Companion's, and a test would spend the plan. */
export type TestableProvider = Exclude<ProviderId, 'companion' | 'chatgpt'>;

/** Sends one tiny request through a Connection and reports which model answered, or why it failed. */
export async function testConnection(
  provider: TestableProvider,
  connections: Connections,
  options: { fetch?: typeof globalThis.fetch; prefer?: string } = {},
): Promise<ConnectionTest> {
  const started = Date.now();
  let model: string;
  let models: string[] | undefined;
  if (provider === 'local') {
    const listed = await listLocalModels(connections, options.fetch);
    if (!listed.ok) return listed;
    models = listed.models;
    model = options.prefer && models.includes(options.prefer) ? options.prefer : models[0]!;
  } else {
    model = PROBE_MODEL[provider];
  }
  const choice = { provider, model };
  try {
    const result = await generateText({
      model: languageModel(choice, connections, options.fetch),
      prompt: 'Reply with the single word OK.',
      maxOutputTokens: 64,
      maxRetries: 0,
    });
    const context = provider === 'local' ? await ollamaContext(connections.local!.baseURL, model, options.fetch) : undefined;
    if (context && context < MIN_CONTEXT) {
      return { ok: false, problem: 'small-context', message: `${model} answered, but Ollama reads only ${context.toLocaleString('en')} tokens at a time, too few for a lecture. ${widenContext(context)}`, context, ...(models ? { models } : {}) };
    }
    return { ok: true, model: result.response.modelId || model, ms: Date.now() - started, ...(models ? { models } : {}) };
  } catch (error) {
    const { problem, message } = explain(error, choice);
    // The server did list its models, so what it lacks can still be named.
    return { ok: false, problem, message, ...(models ? { models } : {}) };
  }
}

/** The most models one round of model checks asks on a Connection, so a long list costs a bounded few requests. */
export const CHECK_MAX = 6;
/** How long each question of a model check may take: a model on the computer may first load from disk. */
const CHECK_WAIT = 90_000;
const CHECK_SYSTEM = 'Answer in as few words as you are asked for.';
/** The colours a test picture is drawn in, and other plain words for them. */
const COLOURS = ['red', 'green', 'blue', 'yellow', 'black', 'white'] as const;
type Colour = (typeof COLOURS)[number];
const SAID: Record<string, Colour> = { ...Object.fromEntries(COLOURS.map((c) => [c, c])), crimson: 'red', scarlet: 'red', lime: 'green', navy: 'blue' };
const COLOUR_WORD = new RegExp(`\\b(${Object.keys(SAID).join('|')})\\b`, 'g');
/** Every left and right half of two different colours: thirty pictures. */
const PAIRS = COLOURS.flatMap((left) => COLOURS.filter((right) => right !== left).map((right) => [left, right] as const));
type Pair = (typeof PAIRS)[number];

/** A 64 by 32 PNG whose left half is one plain colour and right half another, drawn by the browser. */
async function twoHalves(left: Colour, right: Colour): Promise<Uint8Array> {
  const canvas = new OffscreenCanvas(64, 32);
  const pen = canvas.getContext('2d')!;
  pen.fillStyle = left;
  pen.fillRect(0, 0, 32, 32);
  pen.fillStyle = right;
  pen.fillRect(32, 0, 32, 32);
  return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
}

/**
 * Whether an answer names a picture's colours: left then right, or each with its side ("green on the right, red on the
 * left"). An answer maps to one left and one right at most, so sides and plain other words let no guess pass more often.
 */
function namesBoth(answer: string, [left, right]: Pair): boolean {
  const said = answer.replace(/\bleft to right\b/g, '');
  const colours = (said.match(COLOUR_WORD) ?? []).map((word) => SAID[word]);
  if (colours.length !== 2) return false;
  if (!/\b(left|right)\b/.test(said)) return colours[0] === left && colours[1] === right;
  const sides = said.split(/[,;.\n]|\band\b|\bwhile\b/).flatMap((part) => {
    const [colour, ...more] = part.match(COLOUR_WORD) ?? [];
    const [side, ...other] = part.match(/\b(left|right)\b/g) ?? [];
    return colour && side && !more.length && !other.length ? [[side, SAID[colour]] as const] : [];
  });
  const of = Object.fromEntries(sides);
  return sides.length === 2 && of.left === left && of.right === right;
}

/** What one model check found: the check to keep, the requests it took, and whether the browser could draw its picture. */
export type CheckFound = { check: ModelCheck; asked: number; drawn: boolean };
type CheckOptions = { fetch?: typeof globalThis.fetch; signal?: AbortSignal; before?: ModelCheck | undefined; picture?: typeof twoHalves; random?: () => number; now?: Date; wait?: number };

/**
 * Asks a model the catalog does not know its model check (ADR 0004), the way a Job's request goes (the plan through the
 * Knowsis App): one word of text, then, while it answers right, the colours of two pictures, each of another pair than the
 * one before; four when its last check (`before`) did not see it read one, so a lucky check never undoes another. The same
 * answer each time never passes; a random one passes two in 900, four in 810,000. A question with no answer in time
 * (`late`), or an error, is not passed. A cancel throws.
 */
export async function checkModel(
  choice: ModelChoice,
  connections: Connections,
  { fetch, signal, before, picture = twoHalves, random = Math.random, now = new Date(), wait = CHECK_WAIT }: CheckOptions = {},
): Promise<CheckFound> {
  let asked = 0;
  let late = false;
  let drawn = true;
  const saw = (reads: ModelCheck['reads']): CheckFound => ({ check: { reads, on: now.toISOString(), ...(late ? { late } : {}), v: CHECK_VERSION }, asked, drawn });
  const ask = async (content: UserContent): Promise<string> => {
    signal?.throwIfAborted();
    const timeout = AbortSignal.timeout(wait);
    asked += 1;
    try {
      const { text } = await generateText({
        model: languageModel(choice, connections, fetch),
        ...(choice.provider === 'chatgpt' ? {} : { system: CHECK_SYSTEM }),
        messages: [{ role: 'user', content }],
        providerOptions: providerOptions(choice, CHECK_SYSTEM),
        maxOutputTokens: 2048,
        maxRetries: 0,
        abortSignal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      return text.toLowerCase();
    } catch (error) {
      if (signal?.aborted) throw error;
      late = timeout.aborted;
      return '';
    }
  };
  if (!/\bready\b/.test(await ask('Reply with the single word: ready'))) return saw('nothing');
  let pair: Pair | undefined;
  for (let n = before?.v === CHECK_VERSION && before.reads !== 'images' ? 4 : 2; n > 0; n--) {
    const others = PAIRS.filter((p) => p !== pair);
    pair = others[Math.floor(random() * others.length)]!;
    const data = await picture(...pair).catch(() => undefined);
    drawn = !!data;
    if (!data) return saw('text');
    const said = await ask([
      { type: 'text', text: 'This picture is two halves of plain colour. Name the colour of the left half, then of the right half: two words.' },
      { type: 'file', data, mediaType: 'image/png' },
    ]);
    if (!namesBoth(said, pair)) return saw('text');
  }
  return saw('images');
}

// What widenContext asks for: the text of a long lecture runs past 16,000 tokens.
const MIN_CONTEXT = 32_768;

async function listLocalModels(
  connections: Connections,
  fetch: typeof globalThis.fetch = globalThis.fetch,
): Promise<{ ok: true; models: string[] } | { ok: false; problem: Problem; message: string }> {
  const baseURL = connections.local?.baseURL;
  if (!baseURL) return { ok: false, problem: 'missing-key', message: 'Enter the address of your model server first.' };
  const url = `${baseURL.replace(/\/+$/, '')}/models`;
  const refuses = {
    ok: false as const,
    problem: 'not-allowed' as const,
    message: "A model server is running at that address, but it does not let this page talk to it. For Ollama, add this page's address to OLLAMA_ORIGINS and start Ollama again.",
  };
  let response: Response;
  try {
    response = await fetch(url);
  } catch {
    // A browser hides a refusal as a failed request. A request that asks to read nothing is answered by any server
    // that is up, so it tells a server that refuses this page from an address where nothing listens.
    if (await fetch(url, { mode: 'no-cors' }).then(() => true, () => false)) return refuses;
    return {
      ok: false,
      problem: 'not-running',
      message: 'No model server answered at that address. Install Ollama and start it, or start the server you use. If your browser asks whether this page may reach your local network, allow it.',
    };
  }
  // Ollama answers 403 to a page whose address OLLAMA_ORIGINS does not name.
  if (response.status === 403) return refuses;
  const body = response.ok ? ((await response.json().catch(() => undefined)) as { data?: Array<{ id?: unknown }> } | undefined) : undefined;
  if (!Array.isArray(body?.data)) {
    // Something else answers there, or the address lacks its path: Ollama lists its models under /v1.
    return { ok: false, problem: 'unknown', message: `Something answered at that address, but not with a list of models (HTTP ${response.status}). Check the address: for Ollama it ends in /v1.` };
  }
  const models = body.data.map((m) => m.id).filter((id): id is string => typeof id === 'string');
  if (models.length === 0) {
    return { ok: false, problem: 'no-model', message: 'The server is running but has no models yet. Download one, then test again.' };
  }
  return { ok: true, models };
}

export interface SetupStep {
  text: string;
  link?: { href: string; text: string };
  /** Lines to copy one at a time: commands for a terminal, and on Linux the lines for the file the first one opens. */
  commands: string[];
  /** Models Knowsis can download itself, through the server that answered, so no terminal is needed. */
  pull?: string[];
}

const SETTERS = {
  windows: { set: (name: string, value: string) => `setx ${name} "${value}"`, how: 'run in PowerShell, then quit Ollama from the taskbar and start it again' },
  mac: { set: (name: string, value: string) => `launchctl setenv ${name} "${value}"`, how: 'run in Terminal, then quit Ollama and open it again' },
  linux: { set: (name: string, value: string) => `Environment="${name}=${value}"`, how: 'run the first line, put the next lines in the file it opens, save, then run the last line' },
  // A phone or tablet: the settings belong to the computer that runs Ollama, whatever its system.
  other: { set: (name: string, value: string) => `${name}=${value}`, how: 'set these on the computer that runs Ollama, then start Ollama again' },
};
export type System = keyof typeof SETTERS;

/**
 * What a computer still needs before the Fully local Preset runs on it with Ollama, read from the local Connection's
 * last test: Ollama itself, the Preset's models the server lacks, and Ollama's two settings. Empty when nothing is
 * missing, and for a failure these steps would not fix.
 */
export function localSetup(test: ConnectionTest, page: { origin: string; system: System }): SetupStep[] {
  // A server that listed its models and then failed is there, whatever the failure was called.
  const nothing = !test.ok && test.problem === 'not-running' && !test.models;
  const refused = !test.ok && test.problem === 'not-allowed';
  const small = !test.ok && test.problem === 'small-context';
  if (!test.ok && !refused && !small && test.problem !== 'not-running' && test.problem !== 'no-model') return [];
  const steps: SetupStep[] = [];
  if (nothing) {
    // Only Ollama's desktop app, on Windows and Mac, opens a window.
    steps.push({
      text:
        page.system === 'windows' || page.system === 'mac'
          ? 'Install Ollama and open it. Its window offers to sign in and lists other apps: models on your computer need neither, so close the window. Ollama keeps running.'
          : 'Install Ollama and start it.',
      link: { href: 'https://ollama.com/download', text: 'Download Ollama' },
      commands: [],
    });
  }
  if (!refused) {
    const wanted = new Map<string, string[]>();
    for (const [role, choice] of Object.entries(PRESETS.find((p) => p.id === 'local')!.roles)) {
      if (choice.provider === 'local') wanted.set(choice.model, [...(wanted.get(choice.model) ?? []), role]);
    }
    const missing = [...wanted].filter(([model]) => !test.models?.includes(model));
    // Ollama answered, so Knowsis can ask it for the models; until then they can only be named.
    const answered = test.ok || test.problem === 'no-model' || test.models !== undefined;
    if (missing.length) {
      steps.push({
        text: `Download the models the Fully local Preset uses: ${missing.map(([model, roles]) => `${model} (${roles.join(', ')})`).join('; ')}. ${answered ? 'Knowsis can download them, or' : 'Once Ollama answers, Knowsis can download them, or'} run these in a terminal:`,
        commands: missing.map(([model]) => `ollama pull ${model}`),
        ...(answered ? { pull: missing.map(([model]) => model) } : {}),
      });
    }
  }
  // Ollama answers a page on this computer without being told to.
  const loopback = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(page.origin);
  const origins = refused || (nothing && !loopback);
  const context = widerContext(test.ok ? 0 : test.context);
  // Ollama's own window sets its context length; only the address of a page it allows is set outside it.
  const slider = sliderLabel(context);
  if ((page.system === 'windows' || page.system === 'mac') && slider && (origins || nothing || small)) {
    if (origins && page.system === 'windows') {
      steps.push({
        text: 'Let this page talk to Ollama: open Start, search for “environment variables” and choose “Edit environment variables for your account”. Choose New, enter the name and the value below, and choose OK twice. Then quit Ollama from its icon by the clock and open it again. A value already there is replaced; to keep it, write both with a comma between.',
        commands: ['OLLAMA_ORIGINS', page.origin],
      });
    } else if (origins) {
      steps.push({
        text: `Let this page talk to Ollama: ${SETTERS.mac.how}. This replaces any address Ollama allowed before; to allow more than one, write them with commas between.`,
        commands: [SETTERS.mac.set('OLLAMA_ORIGINS', page.origin)],
      });
    }
    steps.push({ text: `Give Ollama room for a whole lecture: in Ollama, open Settings and set Context length to ${slider}.`, commands: [] });
    return steps;
  }
  if (origins || nothing || small) {
    const { set, how } = SETTERS[page.system];
    const lines = [...(origins ? [set('OLLAMA_ORIGINS', page.origin)] : []), set('OLLAMA_CONTEXT_LENGTH', String(context))];
    steps.push({
      text: origins
        ? `Let this page talk to Ollama, and give Ollama room for a whole lecture: ${how}. This replaces any address Ollama allowed before; to allow more than one, write them with commas between.`
        : `Give Ollama room for a whole lecture: ${how}.`,
      commands: page.system === 'linux' ? ['sudo systemctl edit ollama.service', '[Service]', ...lines, 'sudo systemctl daemon-reload && sudo systemctl restart ollama'] : lines,
    });
  }
  return steps;
}
