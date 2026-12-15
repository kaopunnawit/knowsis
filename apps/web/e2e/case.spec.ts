import { expect, type Page } from '@playwright/test';
import { test } from './fixtures.ts';

const url = (view: 'student' | 'tutor', extra = '') => `e2e/case/fixture.html?view=${view}${extra}`;

/** What each slide shows, in order: the stage's markup, the tutor's line, the position and the tabs. Links read as the browser resolves them, and QR codes are left out (the reference page has none). */
async function read(page: Page) {
  return page.evaluate(() => {
    const w = window as unknown as { ALI: { slides: Array<{ id: string }> }; Deck: { go(id: string): void } };
    return w.ALI.slides.map(({ id }) => {
      w.Deck.go(id);
      const stage = document.getElementById('stage')!.cloneNode(true) as HTMLElement;
      stage.querySelectorAll('a').forEach((a) => a.setAttribute('href', a.href));
      stage.querySelectorAll('.bigqrbtn svg').forEach((svg) => svg.remove());
      const text = (selector: string) => (document.querySelector(selector) as HTMLElement | null)?.innerText ?? '';
      return { id, stage: stage.innerHTML, say: text('#say'), position: text('#pos'), tabs: text('#tabs') };
    });
  });
}

// The source repo's own page, with its own slides.js, is the reference. ?pdf=1 is the Engine's static view with every answer open.
for (const [view, extra] of [['student', '&pdf=1'], ['tutor', '']] as const) {
  test(`the ${view} page reads like the source repo's, slide by slide`, async ({ page }) => {
    await page.goto(url(view, `${extra}&reference=1`));
    const source = await read(page);
    await page.goto(url(view, extra));
    const mine = await read(page);
    expect(mine.map((s) => s.id)).toEqual(source.map((s) => s.id));
    expect(mine).toHaveLength(24);
    expect(mine.filter((s) => s.stage.includes('isans') || s.stage.includes('ph ok'))).toHaveLength(14);
    expect(mine).toEqual(source);
  });
}

test('answers, saved state and the tutor view work, and each case keeps its own', async ({ page, context }) => {
  await page.goto(url('student', '#q2'));
  await expect(page.locator('#stage .opt')).toHaveCount(4);
  await expect(page.locator('#stage .explain.on')).toHaveCount(0);
  await page.locator('#stage .opt', { hasText: 'Left atrial appendage' }).click();
  await expect(page.locator('#stage .explain.on')).toContainText('Answer C · Left atrial appendage');
  expect(await page.evaluate(() => Object.keys(localStorage).sort())).toEqual(['ali-case4:pos', 'ali-case4:rev', 'ali-case4:sel']);

  // Next never crosses from the talk into More practice; the references slide opens it, and the tutor view follows.
  await page.goto(url('student', '#refs'));
  await expect(page.locator('#next')).toBeHidden();
  const tutor = await context.newPage();
  await tutor.goto(url('tutor'));
  await expect(tutor.locator('#follow')).toBeChecked();
  await page.locator('#morePractice').click();
  await expect(page.locator('#pos')).toContainText('More practice');
  await expect(tutor.locator('#pos')).toContainText('More practice');
  await expect(tutor.locator('#stage .opt.isans')).toContainText('Arterial occlusion');
  await expect(tutor.locator('#say')).toContainText('Contrast with the venous occlusion step');
  await expect(tutor.locator('#railqr svg')).toHaveCount(1);
});

test('hostile text in every field never becomes markup or runs', async ({ page }) => {
  for (const view of ['student', 'tutor'] as const) {
    await page.goto(url(view, `&hostile=1${view === 'student' ? '&pdf=1' : ''}`));
    const found = await page.evaluate(() => {
      const w = window as unknown as { pwned?: number; ALI: { slides: Array<{ id: string }> }; Deck: { go(id: string): void } };
      return w.ALI.slides.map(({ id }) => {
        w.Deck.go(id);
        return { id, markup: document.querySelectorAll('#stage img[src="x"], #stage script, #stage [onerror]').length, text: (document.getElementById('stage') as HTMLElement).innerText.includes('<img src=x') };
      }).concat([{ id: 'pwned', markup: w.pwned ? 1 : 0, text: true }]);
    });
    expect(found.filter((s) => s.markup)).toEqual([]);
    expect(found.filter((s) => s.text).length).toBeGreaterThan(15);
  }
});

test('the live room is off, even when the page is asked for it', async ({ page }) => {
  const sockets: string[] = [];
  const scripts: string[] = [];
  page.on('websocket', (socket) => sockets.push(socket.url()));
  page.on('request', (request) => request.resourceType() === 'script' && scripts.push(request.url()));
  await page.goto(url('student', '&host=1&relay=ws://127.0.0.1:9'));
  await expect(page.locator('#stage')).toContainText('Acute limb ischemia');
  await expect(page.locator('#livebox')).toBeHidden();
  expect(sockets.filter((socket) => socket.includes('127.0.0.1'))).toEqual([]);
  expect(scripts.filter((src) => /mqtt|live/.test(src))).toEqual([]);
  // The cover carries no presenter details; the PDF's cover fills them in.
  await expect(page.locator('.presenter')).toHaveCount(0);
});

test('the cover, a figure slide and the flowchart fit at this width', async ({ page }) => {
  for (const id of ['start', 'q2', 'f5', 'refs']) {
    await page.goto(url('student', `#${id}`));
    await expect(page.locator('#stage .card')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  }
  await page.goto(url('student', '#q2'));
  await expect(page.locator('#stage .cxrlab')).toHaveCount(8);
  await expect(page.locator('#railqr svg, #qrthumb svg').first()).toBeAttached();
});

test('delimiters in attributes, medical inequalities and end slides without bonus slides render cleanly', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  for (const view of ['student', 'tutor'] as const) {
    await page.goto(url(view, '&edge=1#c1'));
    expect(await page.title()).toContain('SpO2 < 90% and HR > 100');
    const c1 = await page.evaluate(() => {
      const img = document.querySelector('#stage img')!;
      const link = document.querySelector('#stage a')!;
      const badAttrs = [...img.attributes, ...link.attributes].map((a) => a.name).filter((n) => /["<>]|^cz$|^ok$|^data-step$|^data-p$/.test(n));
      return {
        alt: img.getAttribute('alt'),
        href: link.getAttribute('href'),
        linkText: link.textContent,
        cz: document.querySelector('#stage figcaption .cz')?.textContent,
        badAttrs,
      };
    });
    expect(c1).toEqual({
      alt: 'SpO2 < 90% and HR > 100 {{secret}}',
      href: 'https://example.com/{{blank}}',
      linkText: 'https://example.com/{{blank}}',
      cz: 'secret',
      badAttrs: [],
    });

    await page.goto(url(view, '&edge=1#tap1'));
    const tap1 = await page.evaluate(() => {
      const link = document.querySelector('#stage a')!;
      const badAttrs = [...link.attributes].map((a) => a.name).filter((n) => /["<>]|^ok$|^data-p$/.test(n));
      return {
        href: link.getAttribute('href'),
        linkText: link.textContent,
        okCount: document.querySelectorAll('#stage .ph.ok').length,
        badAttrs,
      };
    });
    expect(tap1).toEqual({
      href: 'https://example.com/[[+hit]]',
      linkText: 'https://example.com/[[+hit]]',
      okCount: 1,
      badAttrs: [],
    });

    await page.goto(url(view, '&edge=1#refs'));
    await expect(page.locator('#morePractice')).toHaveCount(0);
    await page.locator('#startOver').click();
    await expect(page.locator('#stage h1')).toContainText('SpO2 < 90% and HR > 100');
  }
  expect(errors).toEqual([]);
});

test('a learner who comes back reopens the slide they were on, a scanned slide still wins, and Start over starts over', async ({ context }) => {
  const first = await context.newPage();
  await first.goto(url('student', '#q2'));
  await first.locator('#stage .opt', { hasText: 'Left atrial appendage' }).click();
  await first.close();

  const back = await context.newPage();
  await back.goto(url('student'));
  await expect(back.locator('#stage .opt')).toHaveCount(4);
  expect(back.url()).toMatch(/#q2$/);
  await expect(back.locator('#stage .explain.on')).toContainText('Answer C · Left atrial appendage');

  // A slide's QR code opens that slide, whatever was saved. A scan opens a new page, so this one does too: a page that is
  // already on the address would only move to the slide, without reading what was saved.
  const scanned = await context.newPage();
  await scanned.goto(url('student', '#refs'));
  await expect(scanned.locator('#stage')).toContainText('Start over');
  expect(scanned.url()).toMatch(/#refs$/);

  // The tutor view opens on its own cover; a slide this case no longer has opens the cover too.
  const tutor = await context.newPage();
  await tutor.goto(url('tutor'));
  expect(tutor.url()).toMatch(/#start$/);
  await back.evaluate(() => localStorage.setItem('ali-case4:pos', JSON.stringify('gone')));
  const gone = await context.newPage();
  await gone.goto(url('student'));
  expect(gone.url()).toMatch(/#start$/);

  // Start over clears the answers and the saved place.
  await scanned.locator('#startOver').click();
  expect(scanned.url()).toMatch(/#start$/);
  const again = await context.newPage();
  await again.goto(url('student'));
  expect(again.url()).toMatch(/#start$/);
  expect(await again.evaluate(() => localStorage.getItem('ali-case4:rev'))).toBe('{}');
});
