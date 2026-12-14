import { type Page, expect } from '@playwright/test';
import { test } from './fixtures.ts';

// In judge mode the AI runs through Knowsis's /api functions, so the start screens must not say the files stay on this
// device. The dev server has no /api/session, so a route stands in for it.
const ROUTE = 'go through Knowsis’s server to Anthropic and Google; Knowsis does not keep or log them';
const SCREENS = [
  {
    name: 'Handout',
    hash: '#/handout',
    before: 'Knowsis draws each page in this browser, reads the printed slide numbers, and plans one topic per handout page in the lecturer’s order.',
    outside: 'The PDF and its pages stay on this device; only the models in your Preset see them.',
    judge: `In judge mode the PDF and its pages ${ROUTE}.`,
  },
  {
    name: 'Deck',
    hash: '#/tutoring',
    before: 'Each PDF is drawn in this browser.',
    outside: 'The files and their pages stay on this device; only the models in your Preset see them.',
    judge: `In judge mode the PDFs and their pages ${ROUTE}.`,
  },
  {
    name: 'Case',
    hash: '#/case',
    before: 'Each PDF is drawn in this browser.',
    outside: 'The files stay on this device; personal details are never entered here.',
    judge: `In judge mode the PDFs and their pages ${ROUTE}. Personal details are never entered here.`,
  },
  {
    name: 'Spot test',
    hash: '#/spot',
    before: 'Each PDF is read in this browser.',
    outside: 'The files stay on this device.',
    judge: `In judge mode the pages ${ROUTE}.`,
  },
];

type Session = { status: number; json: object };

async function open(page: Page, hash: string, session: Session) {
  await page.route('**/api/session', (route) => route.fulfill(session));
  const checked = page.waitForResponse('**/api/session');
  await page.goto(hash);
  await checked;
}

for (const screen of SCREENS) {
  test(`${screen.name} start screen tells a judge the pages go through Knowsis’s server`, async ({ page }) => {
    await open(page, screen.hash, { status: 200, json: { role: 'judge' } });
    const start = page.locator('.start');
    await expect(start).toContainText(`${screen.before} ${screen.judge}`);
    await expect(start).not.toContainText('stay on this device');
  });

  test(`${screen.name} start screen keeps its sentence outside judge mode`, async ({ page }) => {
    await open(page, screen.hash, { status: 401, json: { error: 'No session.' } });
    const start = page.locator('.start');
    await expect(start).toContainText(`${screen.before} ${screen.outside}`);
    await expect(start).not.toContainText('judge mode');
  });
}

// The first request to /api/session takes a round trip. Until it answers, the Studio does not know which sentence is true.
for (const screen of SCREENS) {
  for (const [who, session, sentence] of [
    ['a judge', { status: 200, json: { role: 'judge' } }, screen.judge],
    ['no session', { status: 401, json: { error: 'No session.' } }, screen.outside],
  ] as const) {
    test(`${screen.name} start screen says nothing about the files until the session answers, then tells ${who}`, async ({ page }) => {
      let answer!: (session: Session) => void;
      const held = new Promise<Session>((done) => (answer = done));
      await page.route('**/api/session', async (route) => route.fulfill(await held));
      const asked = page.waitForRequest('**/api/session');
      await page.goto(screen.hash);
      await asked;
      const start = page.locator('.start');
      await expect(start).toContainText(screen.before);
      await expect(start).not.toContainText('stay on this device');
      await expect(start).not.toContainText('judge mode');
      answer(session);
      await expect(start).toContainText(`${screen.before} ${sentence}`);
    });
  }
}
