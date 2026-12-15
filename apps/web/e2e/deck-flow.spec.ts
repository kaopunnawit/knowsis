import { expect, type Page } from '@playwright/test';
import { printed, squash } from './deck/pdf.ts';
import { test } from './fixtures.ts';

test.setTimeout(120_000);

// The deck links Google Fonts, and the config's proxy refuses that request, which the browser reports as a console error.
const REFUSED_FONTS = /^https:\/\/fonts\.(googleapis|gstatic)\.com\//;

test('steps through an interactive flowchart in student and tutor decks without moving the deck on Space/Enter', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !REFUSED_FONTS.test(m.location().url)) errors.push(m.text()); });

  await page.goto('e2e/deck/fixture.html?view=student&deck=flow#R-C1');
  await expect(page.locator('#pos')).toContainText('R-C1');
  const flow = page.locator('#stage .flowx[data-flow="audiogram"]');
  await expect(flow).toBeVisible();
  await expect(flow.locator('.fx-head b')).toHaveText('Reading a pure-tone audiogram');
  await expect(flow.locator('.fx-head span')).toHaveText('Sound slides, p.84');
  await expect(flow.locator('svg.fx-svg .fx-node')).toHaveCount(5);

  // Walk through a preset case step by step to its expected outcome.
  await flow.locator('button[data-a="case"]', { hasText: 'Sensorineural (p.87)' }).click();
  await expect(flow.locator('.fx-pos')).toHaveText('Step 1 of 3');
  await expect(flow.locator('.fx-vignette')).toContainText('BC average 42 dB HL, AC average 43 dB HL.');
  await expect(flow.locator('.fx-node.on')).toHaveCount(1);
  await expect(flow.locator('.fx-node.cur')).toHaveAttribute('data-n', 'q1');

  await flow.locator('button[data-a="next"]').click();
  await expect(flow.locator('.fx-pos')).toHaveText('Step 2 of 3');
  await expect(flow.locator('.fx-node.cur')).toHaveAttribute('data-n', 'q2');
  await expect(flow.locator('.fx-edge.on')).toHaveCount(1);

  await flow.locator('button[data-a="next"]').click();
  await expect(flow.locator('.fx-pos')).toHaveText('Step 3 of 3');
  await expect(flow.locator('.fx-node.done')).toHaveAttribute('data-n', 'snhl');
  await expect(flow.locator('.fx-edge.on')).toHaveCount(2);
  await expect(flow.locator('.fx-dx')).toContainText('Sensorineural hearing loss');

  // Space and Enter on a flowchart box inspect it without advancing the deck card.
  const startBox = flow.locator('.fx-node[data-n="q1"]');
  await startBox.focus();
  await page.keyboard.press(' ');
  await expect(page.locator('#pos')).toContainText('R-C1');
  await expect(flow.locator('.fx-explain')).toContainText('BC tests the cochlea and CN VIII.');
  await page.keyboard.press('Enter');
  await expect(page.locator('#pos')).toContainText('R-C1');

  await flow.locator('button[data-a="reset"]').click();
  await expect(flow.locator('.fx-ctl')).toHaveCount(0);
  await expect(flow.locator('.fx-idle')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  // Tutor deck also mounts the interactive flowchart.
  await page.goto('e2e/deck/fixture.html?view=tutor&deck=flow#R-C1');
  await expect(page.locator('#stage .flowx[data-flow="audiogram"] .fx-node')).toHaveCount(5);
  await page.locator('#stage .flowx button[data-a="case"]', { hasText: 'Mixed (p.89)' }).click();
  await page.locator('#stage .flowx button[data-a="next"]').click();
  await page.locator('#stage .flowx button[data-a="next"]').click();
  await expect(page.locator('#stage .flowx .fx-dx')).toContainText('Mixed hearing loss');
  expect(errors).toEqual([]);
});

for (const kind of ['ac-pdf', 'tutor-pdf'] as const) {
  test(`prints a static control-free flowchart in ${kind} with zero overflow`, async ({ page }) => {
    const { text, where } = await printed(page, kind, 'flow');
    const flow = page.locator('.cpage[data-id="R-C1"] .flowx.fx-print');
    await expect(flow).toHaveCount(1);
    await expect(flow.locator('svg.fx-svg .fx-node')).toHaveCount(5);
    // Static PDF copy has zero interactive controls or focusable buttons.
    await expect(flow.locator('button, .fx-cases, .fx-ctl, [tabindex], [role="button"]')).toHaveCount(0);

    const conceptText = squash(text[where('R-C1Concept') - 1]!);
    for (const phrase of ['Readingapure-toneaudiogram', 'Boneconductionnormal?', 'BC≤25dBHL', 'Sensorineuralhearingloss']) {
      expect(conceptText, phrase).toContain(phrase);
    }
    for (const control of ['Nextstep', 'Sensorineural(p.87)', 'Mixed(p.89)']) {
      expect(conceptText, control).not.toContain(control);
    }
  });
}

test('neutralizes hostile XSS payloads in every flowchart field in both live deck and printed PDF', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !REFUSED_FONTS.test(m.location().url)) errors.push(m.text()); });

  await page.goto('e2e/deck/fixture.html?view=student&deck=flow-xss#R-C1');
  const flow = page.locator('#stage .flowx[data-flow="audiogram"]');
  await expect(flow).toBeVisible();
  await flow.locator('button[data-a="case"]').click();
  await flow.locator('button[data-a="next"]').click();
  await flow.locator('.fx-node[data-n="q1"]').click();
  expect(await flow.locator('img').count()).toBe(0);
  expect(await page.evaluate(() => (window as unknown as { pwned?: unknown }).pwned)).toBeUndefined();
  await expect(flow.locator('.fx-dx')).toContainText('<img src=x onerror="window.pwned=1">');

  await page.goto('e2e/deck/fixture.html?view=ac-pdf&deck=flow-xss');
  await expect(page.locator('html')).toHaveAttribute('data-fitted', '1', { timeout: 60_000 });
  expect(await page.locator('.flowx img').count()).toBe(0);
  expect(await page.evaluate(() => (window as unknown as { pwned?: unknown }).pwned)).toBeUndefined();
  expect(errors).toEqual([]);
});

test('assigns unique SVG marker ids in Browse mode and fits wide 6-box Thai flowcharts inside viewBox', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !REFUSED_FONTS.test(m.location().url)) errors.push(m.text()); });

  await page.goto('e2e/deck/fixture.html?view=student&deck=flow#R-C1');
  await expect(page.locator('#stage .flowx[data-flow="audiogram"] svg')).toBeVisible();
  await page.locator('#vBrowse').click();
  await expect(page.locator('#browse .flowx[data-flow="audiogram"] svg')).toBeVisible();

  const markerCheck = await page.evaluate(() => {
    const allIds = [...document.querySelectorAll('svg marker[id]')].map((m) => m.id);
    const browseSvg = document.querySelector('#browse .flowx svg')!;
    const browseMarkerIds = new Set([...browseSvg.querySelectorAll('marker[id]')].map((m) => m.id));
    const edgeRefs = [...browseSvg.querySelectorAll('.fx-edge path')].map((p) => {
      const m = /url\(#([^)]+)\)/.exec(p.getAttribute('marker-end') || '');
      return m ? m[1] : null;
    });
    return {
      total: allIds.length,
      unique: new Set(allIds).size,
      edgeRefsValid: edgeRefs.length > 0 && edgeRefs.every((id) => id !== null && browseMarkerIds.has(id)),
    };
  });
  expect(markerCheck.total).toBeGreaterThanOrEqual(4);
  expect(markerCheck.unique).toBe(markerCheck.total);
  expect(markerCheck.edgeRefsValid).toBe(true);

  await page.goto('e2e/deck/fixture.html?view=student&deck=flow-wide#R-C1');
  await expect(page.locator('#stage .flowx svg .fx-node')).toHaveCount(7);
  const wideCheck = await page.evaluate(() => {
    const svg = document.querySelector('#stage .flowx svg')!;
    const [, , w] = (svg.getAttribute('viewBox') || '').split(/\s+/).map(Number);
    const clipped = [...svg.querySelectorAll('.fx-node > rect')].filter((r) => {
      const x = Number(r.getAttribute('x')), rw = Number(r.getAttribute('width'));
      return x < 0 || x + rw > w!;
    }).length;
    const detachedThai = [...svg.querySelectorAll('.fx-node text.fx-t')]
      .map((t) => t.textContent || '')
      .filter((s) => /^[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/.test(s));
    return { w, clipped, detachedThai };
  });
  expect(wideCheck.w).toBeGreaterThan(760);
  expect(wideCheck.clipped).toBe(0);
  expect(wideCheck.detachedThai).toEqual([]);
  expect(errors).toEqual([]);
});

test('a learner who comes back finds a flowchart walk where they left it; the tutor deck keeps none and Reset progress clears it', async ({ context }) => {
  const url = (view: string) => `e2e/deck/fixture.html?view=${view}&deck=flow#R-C1`;
  const walk = (page: Page) => page.locator('#stage .flowx[data-flow="audiogram"]');
  const first = await context.newPage();
  await first.goto(url('student'));
  await walk(first).locator('button[data-a="case"]', { hasText: 'Sensorineural (p.87)' }).click();
  await walk(first).locator('button[data-a="next"]').click();
  await expect(walk(first).locator('.fx-pos')).toHaveText('Step 2 of 3');
  await first.close();

  const back = await context.newPage();
  await back.goto(url('student'));
  await expect(walk(back).locator('.fx-pos')).toHaveText('Step 2 of 3');
  await expect(walk(back).locator('.fx-node.cur')).toHaveAttribute('data-n', 'q2');

  // The tutor deck opens on no walk, and does not keep the one it walks.
  const tutor = await context.newPage();
  await tutor.goto(url('tutor'));
  await expect(walk(tutor).locator('.fx-idle')).toBeVisible();
  await walk(tutor).locator('button[data-a="case"]', { hasText: 'Mixed (p.89)' }).click();
  await tutor.reload();
  await expect(walk(tutor).locator('.fx-idle')).toBeVisible();

  back.once('dialog', (dialog) => dialog.accept());
  await back.locator('#resetBtn').click();
  const after = await context.newPage();
  await after.goto(url('student'));
  await expect(walk(after).locator('.fx-idle')).toBeVisible();
});

test('a deck republished with its flowchart edited does not open the walk that was taken on the old one', async ({ context }) => {
  const walk = (page: Page) => page.locator('#stage .flowx[data-flow="audiogram"]');
  const first = await context.newPage();
  await first.goto('e2e/deck/fixture.html?view=student&deck=flow#R-C1');
  await walk(first).locator('button[data-a="case"]', { hasText: 'Sensorineural (p.87)' }).click();
  await walk(first).locator('button[data-a="next"]').click();
  await expect(walk(first).locator('.fx-pos')).toHaveText('Step 2 of 3');
  await first.close();

  const later = await context.newPage();
  await later.goto('e2e/deck/fixture.html?view=student&deck=flow-edited#R-C1');
  await expect(walk(later).locator('.fx-idle')).toBeVisible();
  // Walking the edited flowchart replaces the old walk, and that one is kept.
  await walk(later).locator('button[data-a="case"]', { hasText: 'Mixed (p.89)' }).click();
  await later.reload();
  await expect(walk(later).locator('.fx-pos')).toHaveText('Step 1 of 3');
});
