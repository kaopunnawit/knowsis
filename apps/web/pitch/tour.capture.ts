import { readFileSync } from 'node:fs';
import { type Locator, type Page, expect } from '@playwright/test';
import { connect } from '../e2e/fixtures.ts';
import { shot, test } from './shots.ts';

// Pictures of every screen of the live Knowsis Studio that needs no Job: Home, For MDCU, Examples, the Guide,
// Miscellaneous, "How this works", "Made with this", and an address with no screen. AI connections and the question of
// how to connect are in connections.capture.ts. Content comes from the Studio itself and from data/gallery.json; the
// examples are opened in a second tab and closed again.

type Example = { id: string; kind: string; title: string; url: string; term: string; course: string };
const DATA = JSON.parse(readFileSync(new URL('../../../data/gallery.json', import.meta.url), 'utf8')) as {
  collections: Array<{ id: string; title: string; url: string }>;
  examples: Example[];
};
const example = (id: string) => DATA.examples.find((e) => e.id === id)!;
const status = (page: Page) => page.locator('.hero .status');

/** Nothing answers the Knowsis App's address, as on a computer without it. */
const noApp = (page: Page) => page.route('http://127.0.0.1:8780/**', (route) => route.abort('connectionrefused'));

type Stored = { connections?: object; ai?: object };
/** Starts a person with these Connections and choices, set once so a reload keeps what the screen saved. */
async function startWith(page: Page, { connections, ai }: Stored = {}) {
  await page.addInitScript(
    ([c, a]) => {
      if (c && !localStorage.getItem('synapse.connections')) localStorage.setItem('synapse.connections', c);
      if (a && !localStorage.getItem('synapse.ai')) localStorage.setItem('synapse.ai', a);
    },
    [connections && JSON.stringify(connections), ai && JSON.stringify(ai)] as const,
  );
}

/** Replaces what the person has connected and chosen, and opens Home again, as a person who changed it on AI connections would find it. */
async function restart(page: Page, { connections, ai }: Stored) {
  await page.evaluate(([c, a]) => {
    localStorage.setItem('synapse.connections', c);
    localStorage.setItem('synapse.ai', a);
  }, [JSON.stringify(connections ?? {}), JSON.stringify(ai ?? {})] as const);
  await page.reload();
}

/** The pictures of finished examples load as they scroll into view, so a full-page picture would show empty frames. */
async function loaded(page: Page) {
  for (const img of await page.locator('img[loading="lazy"]').all()) {
    await img.scrollIntoViewIfNeeded();
    await expect(img).toHaveJSProperty('complete', true);
    expect(await img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  }
  await page.evaluate(() => scrollTo(0, 0));
}

/** Brings an element to the top of the window, so a picture of the window shows it and what follows. */
async function bring(target: Locator, block: ScrollLogicalPosition = 'start') {
  await target.evaluate((el, at) => el.scrollIntoView({ block: at, behavior: 'instant' }), block);
  await target.page().evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

/** Opens a link that goes to a second tab, photographs that tab, and closes it again. */
async function opens(page: Page, link: Locator, name: string) {
  const [tab] = await Promise.all([page.waitForEvent('popup'), link.click()]);
  await tab.waitForLoadState('load');
  await expect(tab.locator('body')).not.toBeEmpty();
  await tab.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => undefined);
  await shot(tab, name);
  await tab.close();
}

// --- Home ------------------------------------------------------------------------------------------------------------

test('Home on a first visit says the first step is to connect an AI', async ({ page }) => {
  await noApp(page);
  await page.goto('#/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('What do you want to make today?');
  await expect(status(page)).toContainText(/First step\s*No AI is connected yet\. Connect an AI with a key or a local model\./);
  await expect(page.getByRole('region', { name: 'Continue' })).toHaveCount(0);
  await expect(page.locator('.hero .try')).toHaveCount(0);
  await loaded(page);
  await shot(page, 'home/01-first-visit');
  await shot(page, 'home/02-first-visit-whole-page', { fullPage: true });
  await shot(page, 'home/03-status-first-step', { of: page.locator('.hero') });
});

test('Home says One more step when a provider is not connected, or no connected model fills a Role', async ({ page }) => {
  await noApp(page);
  // A named Preset writes with Claude and checks with Gemini; only Gemini has a key here.
  await startWith(page, { connections: { google: { apiKey: 'AIza-e2e' } }, ai: { preset: 'best' } });
  await page.goto('#/');
  await expect(status(page)).toContainText(/One more step\s*Your models run on Anthropic, which is not connected\./);
  await expect(status(page)).not.toContainText('Ready');
  await expect(page.locator('.hero .try')).toHaveCount(0);
  await shot(page, 'home/04-status-one-more-step-provider-not-connected', { of: page.locator('.hero') });

  // A model server that lists no model Knowsis knows: Automatic can fill nothing.
  await restart(page, { connections: { local: { baseURL: 'http://localhost:11434/v1' } } });
  await expect(status(page)).toContainText(/One more step\s*Nothing you connected can fill the planner, writer, verifier and vision\./);
  await expect(page.locator('.hero .try')).toHaveCount(0);
  await shot(page, 'home/05-status-one-more-step-nothing-fills-the-roles', { of: page.locator('.hero') });
});

test('Home says Ready, offers three sample handouts, and shows the pillars, the tools and finished examples', async ({ page }) => {
  await noApp(page);
  await connect(page);
  await page.goto('#/');
  await expect(status(page)).toContainText(/Ready\s*Claude Opus 5\.5 · high effort writes, Gemini 4 Carbon · high effort checks\./);
  // No Job has been made, so there is nothing to continue.
  await expect(page.getByRole('region', { name: 'Continue' })).toHaveCount(0);
  const tries = page.locator('.hero .try');
  await expect(tries.locator('.btn')).toHaveText(['Biology', 'Medicine', 'Physics']);
  await loaded(page);
  await shot(page, 'home/07-ready');
  await shot(page, 'home/09-ready-whole-page', { fullPage: true });
  await shot(page, 'home/11-ready-with-sample-handouts', { of: page.locator('.hero') });

  const cards = page.locator('.pillar');
  await expect(cards.locator('h3')).toHaveText(['Lecture Digested™', 'Peer Tutoring Studio', 'Handout ProMax™']);
  await shot(page, 'home/10-pillars', { of: page.locator('ul.pillars') });
  await shot(page, 'home/12-more-tools', { of: page.getByRole('region', { name: 'More tools' }) });
  const strip = page.getByRole('region', { name: 'Finished examples' });
  await expect(strip.locator('.shot .tag')).toHaveText(['Handout', 'Deck', 'Case', 'Game']);
  await shot(page, 'home/13-finished-examples', { of: strip });

  // One key: the same family writes and checks, and a Lecture link has no transcriber yet.
  await restart(page, { connections: { anthropic: { apiKey: 'sk-ant-e2e' } } });
  await expect(status(page)).toContainText(/Ready\s*Claude Sonnet 5\.5 writes, Claude Sonnet 5\.5 checks\. No transcriber yet: a Lecture link needs a Google Gemini key\./);
  await shot(page, 'home/08-ready-one-key-no-transcriber', { of: page.locator('.hero') });
});

test('Home continues the newest Job', async ({ page }) => {
  await noApp(page);
  await connect(page);
  await page.goto('#/library');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Library');
  // A stored lecture Job, as the Lecture screen saves one before its first Stage (e2e/home.spec.ts). Its title is the
  // lecture the specs use throughout, CVS EP.1.
  await page.evaluate(async () => {
    const open = indexedDB.open('synapse-lectures');
    open.onupgradeneeded = () => open.result.createObjectStore('lectures');
    const db = await new Promise<IDBDatabase>((done) => (open.onsuccess = () => done(open.result)));
    const store = db.transaction('lectures', 'readwrite').objectStore('lectures');
    store.put({ kind: 'lecture', id: 'l0', createdAt: '2026-12-10T00:00:00.000Z', title: 'CVS EP.1', source: 'youtube', url: 'https://youtu.be/QYNaUkXtS-E', durationSec: 60, context: [], done: [], cost: [] }, 'l0');
    await new Promise((done) => (store.transaction.oncomplete = done));
  });
  await page.goto('#/');
  const rows = page.getByRole('region', { name: 'Continue' }).locator('.row');
  await expect(rows.locator('b')).toHaveText(['CVS EP.1']);
  await expect(rows.first()).toContainText('Lecture');
  await loaded(page);
  await shot(page, 'home/14-continue-a-job-whole-page', { fullPage: true });
  await shot(page, 'home/17-continue-row', { of: page.getByRole('region', { name: 'Continue' }) });
});

// --- For MDCU --------------------------------------------------------------------------------------------------------

test('For MDCU holds two doors to Google Drive, and the old Gallery address opens it', async ({ page }) => {
  await noApp(page);
  await page.goto('#/gallery');
  await expect(page).toHaveURL(/#\/mdcu$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('For MDCU');
  const doors = page.locator('a.door');
  await expect(doors.locator('h2')).toHaveText(['Handout ProMax™', 'AC-based learning']);
  await expect(doors.locator('[lang="th"]')).toHaveText(['ใช้ตอนเรียน', 'ใช้ทวนก่อนสอบ']);
  for (const [i, c] of DATA.collections.entries()) {
    await expect(doors.nth(i)).toHaveAttribute('href', c.url);
    await expect(doors.nth(i)).toHaveAttribute('target', '_blank');
  }
  await shot(page, 'for-mdcu/01-top');
  await shot(page, 'for-mdcu/02-whole-page', { fullPage: true });
  await shot(page, 'for-mdcu/03-door-handout-promax', { of: doors.nth(0) });
  await shot(page, 'for-mdcu/04-door-ac-based-learning', { of: doors.nth(1) });
  await opens(page, doors.nth(0), 'for-mdcu/05-opens-the-handout-folder-on-google-drive');
  await opens(page, doors.nth(1), 'for-mdcu/06-opens-the-ac-learning-folder-on-google-drive');
});

// --- Examples --------------------------------------------------------------------------------------------------------

const MISC = DATA.examples.filter((e) => ['case', 'game', 'flashcard'].includes(e.kind));

test('Examples lists the cases, games and flashcards by year, semester and subject, and each opens its live site', async ({ page }) => {
  await noApp(page);
  await page.goto('#/misc');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Examples');
  await expect(page.locator('a.shot')).toHaveCount(MISC.length);
  await loaded(page);
  await shot(page, 'examples/01-top');
  await shot(page, 'examples/02-whole-page', { fullPage: true });
  const cards = ['acute-limb-ischemia', 'idiopathic-pulmonary-fibrosis', 'pft-labyrinth-escape', 'nsi-recap-flashcards'];
  expect(MISC.map((e) => e.id).sort()).toEqual([...cards].sort());
  for (const [i, id] of cards.entries()) {
    const link = page.locator(`a.shot[href="${example(id).url}"]`);
    await expect(link).toHaveAttribute('target', '_blank');
    await link.scrollIntoViewIfNeeded();
    await shot(page, `examples/${String(3 + i).padStart(2, '0')}-card-${id}`, { of: link });
  }
  for (const [i, id] of cards.entries()) {
    await page.locator(`a.shot[href="${example(id).url}"]`).scrollIntoViewIfNeeded();
    await opens(page, page.locator(`a.shot[href="${example(id).url}"]`), `examples/${String(7 + i).padStart(2, '0')}-opens-${id}`);
  }
});

test('Home’s “See an example” links open a finished handout and a finished deck', async ({ page }) => {
  await noApp(page);
  await page.goto('#/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('What do you want to make today?');
  const handout = example('gi-1-handouts');
  const deck = example('cvs-peer-tutoring');
  const cards = page.locator('.pillar');
  await expect(cards.nth(2).getByRole('link', { name: /See an example/ })).toHaveAttribute('href', handout.url);
  await expect(cards.nth(1).getByRole('link', { name: /See an example/ })).toHaveAttribute('href', deck.url);
  await opens(page, cards.nth(2).getByRole('link', { name: /See an example/ }), 'examples/11-opens-gi-i-handouts');
  await opens(page, cards.nth(1).getByRole('link', { name: /See an example/ }), 'examples/12-opens-cvs-i-peer-tutoring-deck');
});

const STARTS = [
  ['handout', '#/handout', 'Handout ProMax™', ['handout'], 13],
  ['peer-tutoring', '#/tutoring', 'Deck builder', ['deck'], 14],
  ['case', '#/case', 'Case presentation', ['case'], 15],
  ['playground', '#/playground', 'Playground', ['game', 'flashcard'], 16],
] as const;
for (const [name, address, heading, kinds, n] of STARTS) {
  test(`the ${heading} start screen shows what was made with it`, async ({ page }) => {
    await noApp(page);
    await page.goto(address);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
    const made = page.getByRole('region', { name: 'Made with this' });
    await expect(made.locator('a.shot h3')).toHaveText(DATA.examples.filter((e) => kinds.includes(e.kind as never)).map((e) => e.title));
    await made.scrollIntoViewIfNeeded();
    await loaded(page);
    await shot(page, `examples/${n}-made-with-this-${name}`, { of: made });
  });
}

// --- Guide -----------------------------------------------------------------------------------------------------------

test('Home’s “See how Knowsis works” opens the Guide, with its five steps and how each pillar works', async ({ page }) => {
  await noApp(page);
  await page.goto('#/');
  await page.getByRole('link', { name: 'New here? See how Knowsis works' }).click();
  await expect(page).toHaveURL(/#\/guide$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Guide' })).toBeVisible();
  await shot(page, 'guide/01-top');
  await shot(page, 'guide/02-whole-page', { fullPage: true });

  const start = page.getByRole('region', { name: 'Start here' });
  await expect(start.locator('ol > li')).toHaveCount(5);
  await expect(start.locator('ol > li')).toContainText(['Anthropic', 'Handout ProMax', 'Stages', 'high-severity', 'Anki']);
  await shot(page, 'guide/03-start-here', { of: start });

  const pillars = page.getByRole('region', { name: 'How each pillar works' });
  await expect(pillars.getByRole('heading', { level: 3 })).toHaveText(['Lecture Digested™', 'Peer Tutoring Studio', 'Handout ProMax™']);
  await shot(page, 'guide/04-how-each-pillar-works', { of: pillars });
  for (const [i, name] of ['lecture-digested', 'peer-tutoring-studio', 'handout-promax'].entries()) {
    const group = pillars.locator('section').nth(i);
    await expect(group.locator('li')).toHaveCount(4);
    await shot(page, `guide/${String(5 + i).padStart(2, '0')}-pillar-${name}`, { of: group });
  }
});

// What a person without a Job sees on each pillar's start screen: the How this works block, open (e2e/how.spec.ts).
for (const [name, address, heading, n] of [
  ['lecture', '#/lecture', 'Lecture', 8],
  ['peer-tutoring', '#/tutoring', 'Deck builder', 9],
  ['handout', '#/handout', 'Handout ProMax™', 10],
] as const) {
  test(`${name}: the How this works block is open with its four steps`, async ({ page }) => {
    await noApp(page);
    await page.goto(address);
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    const how = page.locator('details.how');
    await expect(how.locator('summary')).toHaveText('How this works');
    await expect(how).toHaveJSProperty('open', true);
    await expect(how.locator('ol > li b')).toHaveText(['You give', 'Knowsis does', 'You check', 'You get']);
    await shot(page, `guide/${String(n).padStart(2, '0')}-how-this-works-${name}`, { of: how });
  });
}

// --- Miscellaneous, the sidebar and addresses with no screen ---------------------------------------------------------

test('the sidebar opens Miscellaneous onto Case presentation, Spot test, Playground and Examples', async ({ page }) => {
  await noApp(page);
  await page.goto('#/');
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link')).toHaveCount(5);
  await nav.getByText('Miscellaneous', { exact: true }).click();
  await expect(nav.getByRole('link')).toHaveCount(9);
  await expect(nav.locator('details.more a')).toHaveText([/Case presentation\s*Preview/, /Spot test\s*Preview/, /Playground\s*Preview/, 'Examples']);
  await shot(page, 'misc/01-sidebar-miscellaneous-open');
  await shot(page, 'misc/02-sidebar-menu-closeup', { of: nav });

  // New material is one button: it opens Handout ProMax™, the screen most people start from.
  const create = page.getByRole('complementary', { name: 'Knowsis' }).getByRole('link', { name: 'New material' });
  await expect(create).toHaveAttribute('href', /#\/handout$/);
  await create.click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Handout ProMax™');
  await shot(page, 'misc/03-new-material-opens-handout-promax');

  for (const [i, [label, address, heading, name]] of [
    ['Case presentation', '#/case', 'Case presentation', 'case-presentation'],
    ['Spot test', '#/spot', 'Spot test', 'spot-test'],
    ['Playground', '#/playground', 'Playground', 'playground'],
  ].entries()) {
    await nav.getByRole('link', { name: new RegExp(`^${label}`) }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading!);
    await expect(page).toHaveURL(new RegExp(`${address}$`));
    await expect(page.getByRole('navigation', { name: 'Main' }).locator('details.more')).toHaveJSProperty('open', true);
    await shot(page, `misc/${String(4 + i).padStart(2, '0')}-${name}`);
  }
});

test('the Lecture Kit’s README is a page of the Studio, and the Skill Pack link goes to its repository', async ({ page }) => {
  await noApp(page);
  await page.goto('/lecture-kit.html');
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await shot(page, 'misc/07-lecture-kit-readme');
  await shot(page, 'misc/08-lecture-kit-readme-whole-page', { fullPage: true });

  await page.goto('#/connections');
  await opens(page, page.getByRole('link', { name: 'Get the Skill Pack' }), 'misc/09-skill-pack-opens-its-repository');
});

test('an address with no screen says so, keeps the address, and offers Home', async ({ page }) => {
  await noApp(page);
  await page.goto('#/nope');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('No screen at this address');
  await expect(page.getByRole('main').locator('code')).toHaveText('#/nope');
  await shot(page, 'misc/10-no-screen-at-this-address');

  const long = `#/${'a'.repeat(300)}`;
  await page.goto(long);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('No screen at this address');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await shot(page, 'misc/11-no-screen-long-address');

  await page.getByRole('main').getByRole('link', { name: 'Go to Home' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('What do you want to make today?');
});
