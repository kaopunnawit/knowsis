import { type Page, expect } from '@playwright/test';
import { test } from './fixtures.ts';

// On Knowsis's Claude the AI runs through Knowsis's /api functions, so the start screens must not say the files stay on
// this device. The dev server has no /api/hosted, so a route stands in for it.
const ROUTE = 'go through Knowsis’s server to Anthropic; Knowsis does not keep or log them';
const SCREENS = [
  {
    name: 'Handout',
    hash: '#/handout',
    before: 'Knowsis draws each page in this browser, reads the printed slide numbers, and plans one topic per handout page in the lecturer’s order.',
    outside: 'The PDF and its pages stay on this device; only the models in your Preset see them.',
    hosted: `With Knowsis’s Claude the PDF and its pages ${ROUTE}.`,
  },
  {
    name: 'Deck',
    hash: '#/tutoring',
    before: 'Each PDF is drawn in this browser.',
    outside: 'The files and their pages stay on this device; only the models in your Preset see them.',
    hosted: `With Knowsis’s Claude the PDFs and their pages ${ROUTE}.`,
  },
  {
    name: 'Case',
    hash: '#/case',
    before: 'Each PDF is drawn in this browser.',
    outside: 'The files stay on this device; personal details are never entered here.',
    hosted: `With Knowsis’s Claude the PDFs and their pages ${ROUTE}. Personal details are never entered here.`,
  },
  {
    name: 'Spot test',
    hash: '#/spot',
    before: 'Each PDF is read in this browser.',
    outside: 'The files stay on this device.',
    hosted: `With Knowsis’s Claude the pages ${ROUTE}.`,
  },
];

type Answer = { status: number; json?: object; body?: string; contentType?: string };
const ON: Answer = { status: 200, json: { provider: 'anthropic' } };
const NOT_HERE: Answer = { status: 200, contentType: 'text/html', body: '<!doctype html><title>Knowsis</title>' };

async function open(page: Page, hash: string, answer: Answer) {
  await page.route('**/api/hosted', (route) => route.fulfill(answer));
  const checked = page.waitForResponse('**/api/hosted');
  await page.goto(hash);
  await checked;
}

for (const screen of SCREENS) {
  test(`${screen.name} start screen tells everyone on the website the pages go through Knowsis’s server`, async ({ page }) => {
    await open(page, screen.hash, ON);
    const start = page.locator('.start');
    await expect(start).toContainText(`${screen.before} ${screen.hosted}`);
    await expect(start).not.toContainText('stay on this device');
    await expect(start).not.toContainText(/judge/i);
  });

  test(`${screen.name} start screen keeps its sentence where Claude does not run on Knowsis’s account`, async ({ page }) => {
    await open(page, screen.hash, NOT_HERE);
    const start = page.locator('.start');
    await expect(start).toContainText(`${screen.before} ${screen.outside}`);
    await expect(start).not.toContainText('With Knowsis’s Claude');
  });
}

// The first request to /api/hosted takes a round trip. Until it answers, the Studio does not know which sentence is true.
for (const screen of SCREENS) {
  for (const [where, answer, sentence] of [
    ['the website', ON, screen.hosted],
    ['a site without it', NOT_HERE, screen.outside],
  ] as const) {
    test(`${screen.name} start screen says nothing about the files until /api/hosted answers, then tells ${where}`, async ({ page }) => {
      let release!: (answer: Answer) => void;
      const held = new Promise<Answer>((done) => (release = done));
      await page.route('**/api/hosted', async (route) => route.fulfill(await held));
      const asked = page.waitForRequest('**/api/hosted');
      await page.goto(screen.hash);
      await asked;
      const start = page.locator('.start');
      await expect(start).toContainText(screen.before);
      await expect(start).not.toContainText('stay on this device');
      await expect(start).not.toContainText('With Knowsis’s Claude');
      release(answer);
      await expect(start).toContainText(`${screen.before} ${sentence}`);
    });
  }
}
