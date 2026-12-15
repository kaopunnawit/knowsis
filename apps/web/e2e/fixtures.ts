import { inflateSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type Browser, type BrowserContext, type Fixtures, type Page, type PlaywrightTestArgs, type PlaywrightTestOptions, test as base } from '@playwright/test';

/** What App.vue keeps in sessionStorage once a tab chooses to look around without an AI (#411). */
export const LOOKING = 'knowsis.lookAround';

/** Every page `context` opens is a tab that already chose to look around without an AI, as a person's would be. */
export const lookAround = (context: BrowserContext) =>
  context.addInitScript((key) => {
    try {
      sessionStorage.setItem(key, 'true');
    } catch {
      // A page with no storage of its own, such as about:blank, is no screen of the Studio.
    }
  }, LOOKING);

/**
 * The screen tests' `test`. With no AI connected, every screen but Home and For MDCU asks how to connect one on arrival
 * (#411). Each test's tab has already chosen to look around, so a test opens the screens it tests as it did before; a
 * test of the question itself says `test.use({ lookedAround: false })`. A context a test makes itself is a new visit,
 * which asks: `lookAround` tells it otherwise.
 */
export const test = base.extend<{ lookedAround: boolean }>({
  lookedAround: [true, { option: true }],
  context: async ({ context, lookedAround }, use) => {
    if (lookedAround) await lookAround(context);
    await use(context);
  },
});

/** A landscape lecture deck: a title page with no number, then slides 2–4 and 6–9 (slide 5 was hidden before export). */
export const DECK = [
  { printed: null, title: 'Heme metabolism', body: 'Hematology · Year 2' },
  { printed: '2', title: 'Heme structure', body: 'Iron in a protoporphyrin ring' },
  { printed: '3', title: 'Roles of heme', body: 'Hemoglobin, myoglobin, cytochromes' },
  { printed: '4', title: 'ALA synthase', body: 'Rate-limiting step; needs vitamin B6' },
  { printed: '6', title: 'ALA dehydratase', body: 'Inhibited by lead' },
  { printed: '7', title: 'Porphyrias', body: 'Acute intermittent porphyria · porphyria cutanea tarda' },
  { printed: '8', title: 'Lead poisoning', body: 'Basophilic stippling' },
  { printed: '9', title: 'References', body: 'Textbook chapters' },
];

export async function deckPdf(browser: Browser): Promise<Buffer> {
  const page = await browser.newPage();
  const slides = DECK.map(
    (s) => `<section><h1>${s.title}</h1><p>${s.body}</p>${s.printed ? `<span class="n">${s.printed}</span>` : ''}</section>`,
  ).join('');
  await page.setContent(`<style>@page{size:254mm 143mm;margin:0}body{margin:0;font-family:Arial}
section{position:relative;width:254mm;height:143mm;padding:18mm;box-sizing:border-box;break-after:page}
h1{font-size:30pt;margin:0 0 8mm}p{font-size:18pt}.n{position:absolute;right:10mm;bottom:8mm;font-size:16pt}</style>${slides}`);
  const pdf = await page.pdf({ width: '254mm', height: '143mm', printBackground: true });
  await page.close();
  return pdf;
}

/** On a phone the sidebar folds under a Menu button, and closes when a screen opens: this opens it. A wide screen has no button. */
export async function openMenu(page: Page) {
  await page.getByRole('complementary', { name: 'Knowsis' }).waitFor();
  const menu = page.getByRole('button', { name: 'Menu' });
  if ((await menu.isVisible()) && (await menu.getAttribute('aria-expanded')) === 'false') await menu.click();
}

/** AI connections folds its API keys, local models, Presets and Roles under Advanced, which starts open only when something in it is the person's own. */
export const advanced = (page: Page) => page.locator('details.advanced');
export async function openAdvanced(page: Page) {
  const open = await advanced(page).evaluate((el) => (el as HTMLDetailsElement).open);
  if (!open) await advanced(page).locator('summary').click();
}

/** Anthropic and Google keys, with the Best quality Preset: these screens' recorded replies are keyed to its models. Automatic has its own tests (automatic.spec.ts). */
export async function connect(page: Page) {
  await page.addInitScript(() => {
    if (!localStorage.getItem('synapse.ai')) localStorage.setItem('synapse.ai', JSON.stringify({ preset: 'best' }));
    if (!localStorage.getItem('synapse.connections')) {
      localStorage.setItem('synapse.connections', JSON.stringify({ anthropic: { apiKey: 'sk-ant-e2e' }, google: { apiKey: 'AIza-e2e' } }));
    }
  });
}

/** Model calls that never come back, for a test that ends before any Stage's reply would matter. */
export const silenceModels = (page: Page) => page.route(/^https:\/\/(api\.anthropic\.com|generativelanguage\.googleapis\.com)\//, () => {});

/**
 * Holds one of the app's IndexedDB databases the way a stalled disk does, so a test can act before a screen's first read
 * of it lands. The test keeps a connection open and asks for a newer version, and every open the app makes waits behind
 * that request. The store is made first, holding `seed`. The function returned lets the database go and resolves once
 * the reads the app had waiting on it have landed. Each hold keeps its connection under its database's name, so a test
 * can hold two databases and let them go one at a time.
 */
export async function holdDatabase(page: Page, name: string, store: string, seed: Record<string, unknown> = {}): Promise<() => Promise<void>> {
  await page.addInitScript((db) => {
    if (window !== window.top) return;
    const held = indexedDB.open(db.name, 1);
    held.onupgradeneeded = () => {
      const objects = held.result.createObjectStore(db.store);
      for (const [key, value] of Object.entries(db.seed)) objects.put(value, key);
    };
    held.onsuccess = () => Object.assign(window, { [`held ${db.name}`]: held.result });
    indexedDB.open(db.name, 2);
  }, { name, store, seed });
  return () =>
    page.evaluate(async (db) => {
      (window as unknown as Record<string, IDBDatabase>)[`held ${db.name}`]!.close();
      const open = indexedDB.open(db.name);
      const connection = await new Promise<IDBDatabase>((done) => (open.onsuccess = () => done(open.result)));
      // A write starts only once every transaction made before it has finished. The app's first read of the store exists
      // by the time this later open succeeds, and the reads made from its answer exist by the time a first write ends.
      for (let i = 0; i < 2; i++) await new Promise((done) => (connection.transaction(db.store, 'readwrite').oncomplete = done));
      connection.close();
    }, { name, store });
}

/**
 * Holds one store of an IndexedDB database the page already has open, the way another tab's long write does: from a
 * connection of its own, a readwrite transaction on the store keeps asking for a key until it is let go. Every read or
 * write the app starts on that store meanwhile waits behind it. The function returned lets the store go.
 */
export async function holdStore(page: Page, name: string, store: string): Promise<() => Promise<void>> {
  await page.evaluate(async (db) => {
    const open = indexedDB.open(db.name);
    const connection = await new Promise<IDBDatabase>((done) => (open.onsuccess = () => done(open.result)));
    const hold = connection.transaction(db.store, 'readwrite');
    const objects = hold.objectStore(db.store);
    const flags = window as unknown as Record<string, unknown>;
    const ask = () => {
      if (!flags[`let go ${db.name}`]) objects.get('held').onsuccess = ask;
    };
    ask();
    flags[`held ${db.name}`] = new Promise((done) => (hold.oncomplete = hold.onabort = () => (connection.close(), done(undefined))));
  }, { name, store });
  return () =>
    page.evaluate(async (name) => {
      const flags = window as unknown as Record<string, unknown>;
      flags[`let go ${name}`] = true;
      await flags[`held ${name}`];
    }, name);
}

/**
 * Watches the page's main region from the first paint on, so a test can show that a screen never showed `text`, not even
 * for a moment that a later check would miss. The function returned says whether it ever showed.
 */
export async function everShown(page: Page, text: string): Promise<() => Promise<boolean>> {
  await page.addInitScript((text) => {
    if (window !== window.top) return;
    new MutationObserver(() => {
      if (document.querySelector('main')?.textContent?.includes(text)) Object.assign(window, { [`shown ${text}`]: true });
    }).observe(document, { subtree: true, childList: true, characterData: true });
  }, text);
  return () => page.evaluate((text) => (window as unknown as Record<string, boolean | undefined>)[`shown ${text}`] === true, text);
}

// The four families' files, the ones the Studio serves itself (#326).
const FONTSOURCE = fileURLToPath(new URL('../node_modules/@fontsource/', import.meta.url));

/** The @fontsource stylesheets a Google Fonts address asks for: "IBM Plex Sans:ital,wght@0,400;1,400" is ibm-plex-sans/400.css and 400-italic.css. */
const fontSheets = (url: URL) =>
  url.searchParams.getAll('family').flatMap((family) => {
    const [name, spec = ''] = family.split(':');
    const [axes, values = '400'] = spec.split('@');
    const pkg = name!.toLowerCase().replaceAll(' ', '-');
    return values.split(';').map((value) => {
      const parts = value.split(',');
      return { pkg, file: `${parts.at(-1)}${axes === 'ital,wght' && parts[0] === '1' ? '-italic' : ''}.css` };
    });
  });

/**
 * For `test.use` in a spec whose result depends on the real font faces, such as a count of printed pages. A document
 * that links Google's fonts gets the same families from this machine's own files: the test answers both font hosts
 * itself, so it waits on no server, and the config's proxy still refuses those hosts to every request it does not answer.
 * A face the packages do not hold fails the test with the missing file's name.
 */
export const realFonts: Fixtures<object, object, PlaywrightTestArgs & PlaywrightTestOptions> = {
  page: async ({ page }, use) => {
    await page.route('https://fonts.googleapis.com/**', (route) =>
      route.fulfill({
        contentType: 'text/css',
        body: fontSheets(new URL(route.request().url()))
          .map(({ pkg, file }) => readFileSync(`${FONTSOURCE}${pkg}/${file}`, 'utf8').replaceAll('url(./files/', `url(https://fonts.gstatic.com/${pkg}/`))
          .join('\n'),
      }),
    );
    await page.route('https://fonts.gstatic.com/**', (route) => {
      const [pkg, file] = new URL(route.request().url()).pathname.split('/').slice(1);
      return route.fulfill({ path: `${FONTSOURCE}${pkg}/files/${file}`, headers: { 'access-control-allow-origin': '*' } });
    });
    await use(page);
  },
};

export const geminiJson = (data: unknown) => ({
  candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify(data) }] }, finishReason: 'STOP' }],
  usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, totalTokenCount: 120 },
  modelVersion: 'gemini-4-neon',
});

export const claudeJson = (data: unknown, model = 'claude-opus-5-5') => ({
  id: 'msg_e2e', type: 'message', role: 'assistant', model,
  content: [{ type: 'text', text: JSON.stringify(data) }],
  stop_reason: 'end_turn', stop_details: null, usage: { input_tokens: 1000, output_tokens: 200 },
});

export const CORS = { 'access-control-allow-origin': '*' };
/** The Companion's answer to who is signed in with ChatGPT, which the Studio asks once a Companion answers. */
export const SIGNED_OUT = { signedIn: false, email: null, planUsage: false };

/** A 40-slide lecture: title, 38 content slides (some with Thai notes), references. Every slide prints its number. */
export const LONG_DECK = Array.from({ length: 40 }, (_, i) => {
  const n = i + 1;
  if (n === 1) return { printed: null, title: 'Physiology of GI secretion', body: 'GI I · Year 2' };
  if (n === 40) return { printed: '40', title: 'References', body: 'Guyton and Hall, chapter 65' };
  return { printed: String(n), title: `Secretion topic ${Math.ceil((n - 1) / 2)}, part ${n % 2 ? 2 : 1}`, body: n % 3 ? 'Gastrin from G cells raises acid' : 'การหลั่งกรดในกระเพาะอาหาร (gastric acid secretion)' };
});

export async function longDeckPdf(browser: Browser): Promise<Buffer> {
  const page = await browser.newPage();
  const slides = LONG_DECK.map(
    (s) => `<section><h1>${s.title}</h1><p>${s.body}</p>${s.printed ? `<span class="n">${s.printed}</span>` : ''}</section>`,
  ).join('');
  await page.setContent(`<style>@page{size:254mm 143mm;margin:0}body{margin:0;font-family:Arial,Thonburi,"Noto Sans Thai",sans-serif}
section{position:relative;width:254mm;height:143mm;padding:18mm;box-sizing:border-box;break-after:page}
h1{font-size:28pt;margin:0 0 8mm}p{font-size:18pt}.n{position:absolute;right:10mm;bottom:8mm;font-size:16pt}</style>${slides}`);
  const pdf = await page.pdf({ width: '254mm', height: '143mm', printBackground: true });
  await page.close();
  return pdf;
}

/** A one-page recalled AC paper, typed the way the AC drive's MCQ files are. */
export async function paperPdf(browser: Browser, heading: string, items: Array<{ n: number; stem: string; options: string[] }>): Promise<Buffer> {
  const page = await browser.newPage();
  const body = items
    .map((i) => `<p>${i.n}. ${i.stem}</p>${i.options.map((o, k) => `<p>${'ABCDE'[k]}. ${o}</p>`).join('')}`)
    .join('');
  await page.setContent(`<style>body{font:12pt Arial,Thonburi,sans-serif;margin:20mm}p{margin:0 0 2mm}</style><h3>${heading}</h3>${body}`);
  const pdf = await page.pdf({ format: 'A4' });
  await page.close();
  return pdf;
}

// A made-up key: a cover, a station with a picture, one whose picture is missing, one whose picture lies behind its text, and two more that read.
const SPOT_KEY = `<style>@page { size: 960px 540px; margin: 0 } body { margin: 0; font: 22px Arial } section { position: relative; width: 960px; height: 540px; break-after: page } p { position: absolute; margin: 0 } svg { position: absolute; left: 500px; top: 60px }</style>
<section><p style="left:300px;top:240px">DEMO SPOT</p></section>
<section><p style="left:40px;top:30px">Station 2</p>
  <p style="left:60px;top:90px">1. Identify structure A</p><p style="left:90px;top:130px">a. First placeholder</p><p style="left:90px;top:170px;color:#e8463a">b. Second placeholder</p>
  <p style="left:60px;top:210px">2. Identify structure B</p><p style="left:90px;top:250px;color:#e8463a">a. Third placeholder</p><p style="left:90px;top:290px">b. Fourth placeholder</p>
  <svg width="400" height="400"><rect x="100" y="100" width="200" height="200" fill="#4a90d9"/><path d="M10 10L150 150" stroke="#00a000" stroke-width="10"/><text x="360" y="390" font-size="40" fill="#8000c0">B</text></svg></section>
<section><p style="left:40px;top:30px">Station 3</p><p style="left:880px;top:500px">3</p><p style="left:60px;top:90px">3. A question with no picture</p><p style="left:90px;top:130px;color:#e8463a">a. Yes</p><p style="left:90px;top:170px">b. No</p></section>
<section><p style="left:40px;top:30px">Station 4</p><svg width="400" height="400" style="left:120px;top:60px"><rect width="400" height="400" fill="#f4d9d9"/></svg><p style="left:60px;top:90px">4. A question over its picture</p><p style="left:90px;top:130px;color:#e8463a">a. Yes</p><p style="left:90px;top:170px">b. No</p></section>
${[5, 6].map((n) => `<section><p style="left:40px;top:30px">Station ${n}</p><p style="left:60px;top:90px">${n}. Identify structure C</p><p style="left:90px;top:130px;color:#e8463a">a. Placeholder ${n}</p><p style="left:90px;top:170px">b. Another</p><svg width="400" height="400"><rect width="200" height="200" fill="#4a90d9"/></svg></section>`).join('')}`;

export async function spotKeyPdf(browser: Browser): Promise<Buffer> {
  const page = await browser.newPage();
  await page.setContent(SPOT_KEY);
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  await page.close();
  return pdf;
}

/**
 * Answers every Gemini call the handout makes: slide numbers from the deck, and the verifier's Verdicts.
 * Claims whose text contains `contradict` come back contradicted with a suggested fix; the rest are supported.
 */
export function geminiRouter(deck: Array<{ printed: string | null }>) {
  return async (route: import('@playwright/test').Route) => {
    const body = route.request().postDataJSON() as { contents: Array<{ parts: Array<{ text?: string }> }> };
    const texts = body.contents.flatMap((c) => c.parts).map((p) => p.text ?? '');
    const all = texts.join('\n');
    if (all.includes('Return one verdict for every claim')) {
      const claims = [...all.matchAll(/^- claim ([\w.-]+)[^:]*: (.*)$/gm)].map((m) => ({ id: m[1]!, text: m[2]! }));
      const verdicts = claims.map((c) => c.text.includes('contradict')
        ? { claim: c.id, verdict: 'contradicted', rationale: 'The cited page says the opposite.', quote: null, fix: 'The corrected wording from the page.' }
        : c.text.includes('unsupported-claim')
          ? { claim: c.id, verdict: 'unsupported', rationale: 'The cited page does not say this.', quote: null, fix: null }
          : { claim: c.id, verdict: 'supported', rationale: 'The cited page states it.', quote: null, fix: null });
      return route.fulfill({ json: geminiJson({ verdicts }), headers: CORS });
    }
    const asked = texts.flatMap((t) => [...t.matchAll(/^PDF page (\d+):$/gm)].map((m) => Number(m[1])));
    return route.fulfill({ json: geminiJson({ pages: asked.map((n) => ({ page: n, printed: deck[n - 1]!.printed })) }), headers: CORS });
  };
}

/** The planner's answer for the 8-page heme DECK. */
export const HEME_PLAN = {
  lecture: { title: 'Heme metabolism', course: 'Hematology · Year 2', lecturer: null, date: null },
  topics: [
    { title: 'Heme structure and roles', from: 2, to: 3 },
    { title: 'Synthesis and its rate-limiting step', from: 4, to: 5 },
    { title: 'Porphyrias and lead poisoning', from: 6, to: 7 },
  ],
  skipped: [{ page: 1, reason: 'Title page' }, { page: 8, reason: 'References' }],
};

/** Answers the planner and writer for the 8-page heme DECK, with bullets the tests can steer through `bullets`. */
export function anthropicRouter(bullets: Record<number, string> = {}, checkOptions?: string[]) {
  const plan = HEME_PLAN;
  const page = (n: number) => ({
    sections: [{ heading: `Part ${n}`, bullets: [{ text: bullets[n] ?? `Point ${n} with [[term ${n}]] and [[cue ${n}]].`, contrast: null, pages: [plan.topics[n - 1]!.from] }] }],
    mnemonic: null, lookalike: null, usmle: null, diagram: null,
    checks: [{ stem: `Check ${n}?`, options: checkOptions ?? null, answer: checkOptions ? 'B' : `Answer ${n}`, explanation: 'From the slide.', pages: [plan.topics[n - 1]!.from] }],
    acKey: [],
  });
  return async (route: import('@playwright/test').Route) => {
    const raw = route.request().postData() ?? '';
    let reply: unknown;
    if (raw.includes('planning a follow-along lecture handout')) reply = plan;
    else if (raw.includes('writing the Summary pages')) {
      reply = { pages: [{ title: 'Summary', sections: page(1).sections, quiz: [
        { stem: 'Quiz: One?', options: null, answer: 'One', explanation: 'Slide.', pages: [2] },
        { stem: 'Think: Two?', options: null, answer: 'Two', explanation: 'Slide.', pages: [3] },
      ] }] };
    } else if (raw.includes('Netflix-based learning')) reply = { hooks: [] };
    else reply = page(Number(/Write the page for topic (\d+)/.exec(raw)?.[1] ?? 1));
    return route.fulfill({ json: claudeJson(reply), headers: CORS });
  };
}

/**
 * The keys of the files this browser holds for Jobs: pages, PDFs and papers. Before the Studio has stored any, there is no
 * database to read, and opening one would make it with no store: the Studio would then fail to store its first page.
 */
export const storedKeys = (page: Page) =>
  page.evaluate(async () => {
    if (!(await indexedDB.databases()).some((db) => db.name === 'synapse-files')) return [];
    return new Promise<string[]>((done) => {
      const open = indexedDB.open('synapse-files');
      open.onerror = () => done([]);
      open.onsuccess = () => {
        const db = open.result;
        if (!db.objectStoreNames.contains('files')) return done([]);
        const keys = db.transaction('files').objectStore('files').getAllKeys();
        keys.onsuccess = () => (db.close(), done(keys.result.map(String)));
      };
    });
  });

/** How many files this browser holds for Jobs. */
export const storedFiles = async (page: Page) => (await storedKeys(page)).length;

/**
 * What a model that reads the model check's picture would name: the colours of its left and right halves, read from the
 * PNG the browser drew (a data URL), so a screen test proves the picture shows what the check asks about.
 */
export function pictureHalves(dataUrl: string): [string, string] {
  const png = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
  const width = png.readUInt32BE(16);
  const bytes = { 2: 3, 6: 4 }[png[25] as 2 | 6];
  let at = 8;
  const idat: Buffer[] = [];
  while (at < png.length) {
    const length = png.readUInt32BE(at);
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT') idat.push(png.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  // The first row, unfiltered: with no row above it, Up is None and Paeth is Sub.
  const raw = inflateSync(Buffer.concat(idat));
  const filter = raw[0]!;
  const row = Array.from(raw.subarray(1, 1 + width * bytes));
  for (let i = bytes; i < row.length; i++) row[i] = (row[i]! + (filter === 1 || filter === 4 ? row[i - bytes]! : filter === 3 ? row[i - bytes]! >> 1 : 0)) & 255;
  const COLOURS: Record<string, number[]> = { red: [255, 0, 0], green: [0, 128, 0], blue: [0, 0, 255], yellow: [255, 255, 0], black: [0, 0, 0], white: [255, 255, 255] };
  const named = (x: number) => {
    const rgb = row.slice(x * bytes, x * bytes + 3);
    return Object.entries(COLOURS).sort(([, a], [, b]) => a.reduce((d, v, i) => d + (v - rgb[i]!) ** 2, 0) - b.reduce((d, v, i) => d + (v - rgb[i]!) ** 2, 0))[0]![0];
  };
  return [named(Math.floor(width / 4)), named(Math.floor((3 * width) / 4))];
}

/** OpenAI's reply to a plan request, as the Companion passes it on. */
export const planSays = (data: unknown) => ({
  id: 'resp_1', object: 'response', created_at: 1, status: 'completed', model: 'm',
  output: [{ type: 'message', id: 'm1', status: 'completed', role: 'assistant', content: [{ type: 'output_text', text: typeof data === 'string' ? data : JSON.stringify(data), annotations: [] }] }],
  usage: { input_tokens: 5, output_tokens: 1, total_tokens: 6 },
});
