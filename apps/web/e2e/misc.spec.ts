import { readFileSync } from 'node:fs';
import { type Page, expect } from '@playwright/test';
import { openMenu, test } from './fixtures.ts';

const SHARE = 'https://github.com/kaopunnawit/knowsis/issues/new?template=share.yml';
const HEAD =
  "Pages that students chose to share. The maintainer opened each page's link when it was listed, but the page is the student's own and can change. Knowsis has not checked any of it fact by fact, so check any medical content yourself.";
// Made-up students and pages.
const heart = { id: 'fx-heart', kind: 'handout', title: 'Heart handouts', line: 'Follow-along handouts for the heart block.', url: 'https://mali-example.github.io/heart/', term: 'Y1_1', course: '3000266 CVS SYS I', by: 'Mali Example', added: '2026-12-14', pdf: 'https://mali-example.github.io/heart/heart.pdf' };
const SHARED = [
  { ...heart, id: 'fx-nerve', kind: 'game', title: 'Nerve quiz', term: 'Y1_2', course: '3000278 NEUROSCIENCE', by: 'Chai Example', pdf: undefined, url: 'https://chai-example.github.io/nerve/' },
  heart,
  { ...heart, id: 'fx-valves', kind: 'deck', title: 'Valves deck', by: 'Chai Example', added: '2026-12-15', pdf: undefined, url: 'https://chai-example.github.io/valves/' },
];

type Example = { id: string; kind: string; title: string; url: string; term: string; course: string };
const DATA = JSON.parse(readFileSync(new URL('../../../data/gallery.json', import.meta.url), 'utf8')) as { examples: Example[] };
// The Gallery is bundled, so each test serves the data file with the shared list it needs (and a picture for each made-up entry), and the real list may hold any number of entries.
const THUMB = readFileSync(new URL('../public/gallery/cvs-peer-tutoring.jpg', import.meta.url));
async function serve(page: Page, shared: unknown[]) {
  await page.route('**/data/gallery.json?import*', (route) => route.fulfill({ contentType: 'text/javascript', body: `export default ${JSON.stringify({ ...DATA, shared })}` }));
  await page.route('**/gallery/fx-*.jpg', (route) => route.fulfill({ contentType: 'image/jpeg', body: THUMB }));
}
// What the screen holds, worked out here from the data file: cases, games and flashcards, by term, then by course.
const MISC = DATA.examples.filter((e) => ['case', 'game', 'flashcard'].includes(e.kind));
const terms = [...new Set(MISC.map((e) => e.term))].sort();
const courses = (term: string) => [...new Set(MISC.filter((e) => e.term === term).map((e) => e.course))].sort();
const label = (term: string) => `Year ${term[1]} · Semester ${term[3]}`;

test('Examples lists the cases, games and flashcards under their year and semester, then their subject', async ({ page }) => {
  expect(terms.length).toBeGreaterThan(1);
  await serve(page, []);
  await page.goto('#/misc');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Examples');
  await expect(page.getByRole('heading', { level: 2 })).toHaveText([...terms.map(label), 'Shared by students']);
  await expect(page.getByRole('heading', { level: 3 })).toHaveText(terms.flatMap(courses));
  for (const term of terms) {
    const section = page.getByRole('region', { name: label(term) });
    for (const course of courses(term)) {
      const group = section.getByRole('group', { name: course });
      const mine = MISC.filter((e) => e.term === term && e.course === course);
      await expect(group.locator('a.shot')).toHaveCount(mine.length);
      for (const e of mine) await expect(group.locator(`a.shot[href="${e.url}"]`)).toHaveAttribute('target', '_blank');
    }
  }
  await expect(page.locator('a.shot')).toHaveCount(MISC.length);
  // The flashcards are their own kind, and no handout or deck is here.
  const cards = page.locator('a.shot', { hasText: 'NS I recap flashcards' });
  await expect(cards.locator('.tag')).toHaveText('Flashcards');
  await expect(page.locator('a.shot .tag')).not.toContainText(['Handout']);
  await expect(page.locator('a.shot .tag')).not.toContainText(['Deck']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('Shared by students says what it holds and, with nothing listed yet, how to share one, in place of an empty box', async ({ page }) => {
  await serve(page, []);
  await page.goto('#/misc');
  const shared = page.getByRole('region', { name: 'Shared by students' });
  await expect(shared.getByRole('heading', { level: 2 })).toHaveText('Shared by students');
  await expect(shared).toContainText(HEAD);
  await expect(shared).toContainText('No student has shared anything yet.');
  await expect(shared.locator('a.shot')).toHaveCount(0);
  const ask = shared.getByRole('link', { name: 'Share with other students' });
  await expect(ask).toHaveAttribute('href', SHARE);
  await expect(ask).toHaveAttribute('target', '_blank');
  await expect(ask).toHaveAttribute('rel', /\bnoopener\b/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('Shared by students lists what students shared by year, semester and subject, with who shared it and a PDF where there is one', async ({ page }) => {
  await serve(page, SHARED);
  await page.goto('#/misc');
  const shared = page.getByRole('region', { name: 'Shared by students' });
  await expect(shared).toContainText(HEAD);
  await expect(shared).not.toContainText('No student has shared anything yet.');
  await expect(shared.getByRole('heading', { level: 3 })).toHaveText(['Year 1 · Semester 1 · 3000266 CVS SYS I', 'Year 1 · Semester 2 · 3000278 NEUROSCIENCE']);
  const cvs = shared.getByRole('group', { name: 'Year 1 · Semester 1 · 3000266 CVS SYS I' });
  await expect(cvs.locator('a.shot h4')).toHaveText(['Heart handouts', 'Valves deck']);
  const card = (title: string) => shared.getByRole('listitem').filter({ has: page.getByRole('heading', { name: title }) });
  const heartCard = card('Heart handouts');
  await expect(heartCard.locator('a.shot')).toHaveAttribute('href', heart.url);
  await expect(heartCard.locator('a.shot')).toHaveAttribute('target', '_blank');
  await expect(heartCard).toContainText('Shared by Mali Example, 2026-12-14');
  const pdf = heartCard.getByRole('link', { name: 'PDF of Heart handouts (opens in a new tab)' });
  await expect(pdf).toHaveAttribute('href', heart.pdf);
  await expect(pdf).toHaveAttribute('target', '_blank');
  await expect(pdf).toHaveAttribute('rel', /\bnoopener\b/);
  await expect(card('Valves deck')).toContainText('Shared by Chai Example, 2026-12-15');
  await expect(card('Valves deck').getByRole('link', { name: /^PDF/ })).toHaveCount(0);
  await expect(shared.locator('a.shot')).toHaveCount(3);
  const ask = shared.getByRole('link', { name: 'Share with other students' });
  await expect(ask).toHaveAttribute('href', SHARE);
  await expect(ask).toHaveAttribute('rel', /\bnoopener\b/);
  // The owner's own examples above are untouched, and the shared entries are not among them.
  await expect(page.locator('a.shot')).toHaveCount(MISC.length + 3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('a name with no spaces, at its longest, wraps inside its card at phone width', async ({ page }) => {
  await serve(page, [{ ...heart, by: 'N'.repeat(60) }]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('#/misc');
  await expect(page.getByRole('region', { name: 'Shared by students' })).toContainText(`Shared by ${'N'.repeat(60)}`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('the menu opens Examples', async ({ page }) => {
  await page.goto('#/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await openMenu(page);
  await page.getByRole('navigation', { name: 'Main' }).getByText('Miscellaneous', { exact: true }).click();
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Examples' }).click();
  await expect(page).toHaveURL(/#\/misc$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Examples');
});
