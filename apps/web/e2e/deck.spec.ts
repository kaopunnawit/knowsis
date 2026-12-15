import { expect, type Page } from '@playwright/test';
import { test } from './fixtures.ts';

test('renders the student and tutor decks from deck data, and the tutor deck follows the student', async ({ page, context }) => {
  await page.goto('e2e/deck/fixture.html?view=student');
  await expect(page.locator('.secard h2')).toHaveText('CVS I: Regulation of blood pressure');
  await expect(page.locator('.qrlink small')).toHaveText('Scan to open the interactive deck');
  await expect(page.locator('.qrlink svg')).toHaveCount(1);

  // The concept card: Space reveals the next blank, Enter the rest.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#pos')).toContainText('R-C1');
  await expect(page.locator('#stage .cz')).toHaveCount(3);
  await expect(page.locator('#stage .cz.on')).toHaveCount(0);
  await page.keyboard.press(' ');
  await expect(page.locator('#stage .cz.on')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(page.locator('#stage .cz.on')).toHaveCount(3);
  await expect(page.locator('#stage figure.scan img')).toHaveAttribute('alt', 'Baroreceptor reflex arc');

  // A question: choosing an option shows the key and the Thai answer bullets at once.
  const tutor = await context.newPage();
  await tutor.goto('e2e/deck/fixture.html?view=tutor');
  await expect(tutor.locator('#follow')).toBeChecked();
  await expect(tutor.locator('#pos')).toContainText('R-C1');
  await expect(tutor.locator('#stage pre.tdiag')).toHaveText('BP -> sinus -> NTS -> vagus');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#pos')).toContainText('R1');
  await expect(tutor.locator('#pos')).toContainText('R1');
  await page.locator('#stage .opt', { hasText: 'Glossopharyngeal nerve' }).click();
  await expect(page.locator('#stage .opt.sel')).toContainText('Glossopharyngeal nerve');
  await expect(page.locator('#stage')).toContainText('เฉลย B · Glossopharyngeal nerve');
  await expect(page.locator('#stage')).toContainText('Carotid sinus nerve มาจาก CN IX');

  // The tutor deck shows the same card with its answer marked and the SAY line.
  await expect(tutor.locator('#stage .opt.isans')).toContainText('Glossopharyngeal nerve');
  await expect(tutor.locator('#stage')).toContainText('Which nerve is it?');

  // Browse mode lists every card, then Reset progress clears what this deck saved and starts again.
  await page.locator('#vBrowse').click();
  await expect(page.locator('#blist')).toContainText('Why does standing up not drop blood pressure for long?');
  await page.locator('#coreOnly').check();
  expect(await page.evaluate(() => localStorage.getItem('cvs1-fixture:deck:core'))).toBe('true');
  page.once('dialog', (dialog) => dialog.accept());
  await page.locator('#resetBtn').click();
  await expect(page.locator('#pos')).toContainText('Start');
  await expect(page.locator('#present')).toBeVisible();
  await expect(page.locator('#coreOnly')).not.toBeChecked();
  expect(await page.evaluate(() => [localStorage.getItem('cvs1-fixture:deck:core'), localStorage.getItem('cvs1-fixture:deck:view')])).toEqual([null, '"present"']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  expect(await tutor.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  // The tutor deck's subtitle is whole, and its sticky header stays short, in half a laptop screen and on an iPad.
  for (const width of [683, 720, 744, 820, 1000]) {
    await tutor.setViewportSize({ width, height: 780 });
    expect(await tutor.locator('.brand small').evaluate((el) => el.scrollWidth - el.clientWidth), `subtitle at ${width}`).toBeLessThanOrEqual(0);
    expect((await tutor.locator('header.bar').boundingBox())!.height, `header at ${width}`).toBeLessThan(160);
  }
});

test('a learner who leaves and comes back finds the blanks, picks and answers they opened, and Reset progress clears them', async ({ context }) => {
  const url = 'e2e/deck/fixture.html?view=student';
  const first = await context.newPage();
  await first.goto(`${url}#R-C1`);
  await first.keyboard.press(' ');
  await first.keyboard.press(' ');
  await expect(first.locator('#stage .cz.on')).toHaveCount(2);
  await first.keyboard.press('ArrowRight');
  await first.locator('#stage .opt', { hasText: 'Glossopharyngeal nerve' }).click();
  await first.keyboard.press('ArrowRight');
  await first.keyboard.press('t');
  await first.keyboard.press('ArrowRight');
  await first.keyboard.press(' ');
  await expect(first.locator('#stage .qcard.rev')).toHaveCount(1);
  await first.close();

  // Back later, from the plain address: the deck opens on the last card and keeps what was done on each.
  const back = await context.newPage();
  await back.goto(url);
  await expect(back.locator('#pos')).toContainText('R3');
  await expect(back.locator('#stage .qcard.rev')).toHaveCount(1);
  await back.keyboard.press('ArrowLeft');
  await expect(back.locator('#stage .opt.sel')).toContainText('True');
  await expect(back.locator('#stage .qcard.rev')).toHaveCount(0);
  await back.keyboard.press('ArrowLeft');
  await expect(back.locator('#stage .opt.sel')).toContainText('Glossopharyngeal nerve');
  await expect(back.locator('#stage .qcard.rev')).toHaveCount(1);
  await back.keyboard.press('ArrowLeft');
  await expect(back.locator('#stage .cz.on')).toHaveCount(2);

  // Another deck on the same origin starts clean, and the tutor deck shows no pick of the learner's, nor keeps its own.
  const other = await context.newPage();
  await other.goto(`${url}&deck=long#R-C1`);
  await expect(other.locator('#stage .cz')).not.toHaveCount(0);
  await expect(other.locator('#stage .cz.on')).toHaveCount(0);
  await other.keyboard.press('ArrowRight');
  await expect(other.locator('#stage .qcard.rev')).toHaveCount(0);
  const tutor = await context.newPage();
  await tutor.goto('e2e/deck/fixture.html?view=tutor#R1');
  await expect(tutor.locator('#stage .opt.sel')).toHaveCount(0);
  await tutor.locator('#stage .opt', { hasText: 'Vagus nerve' }).click();
  await expect(tutor.locator('#stage .opt.sel')).toHaveCount(1);
  await tutor.reload();
  await expect(tutor.locator('#stage .opt.sel')).toHaveCount(0);

  // Reset progress hides everything again, and it stays hidden after another reload.
  back.once('dialog', (dialog) => dialog.accept());
  await back.locator('#resetBtn').click();
  await expect(back.locator('#pos')).toContainText('Start');
  expect(await back.evaluate(() => localStorage.getItem('cvs1-fixture:deck:state'))).toBeNull();
  const after = await context.newPage();
  await after.goto(`${url}#R-C1`);
  for (const reload of [false, true]) {
    if (reload) await after.reload();
    await expect(after.locator('#stage .cz')).toHaveCount(3);
    await expect(after.locator('#stage .cz.on')).toHaveCount(0);
    await after.keyboard.press('ArrowRight');
    await expect(after.locator('#stage .opt')).toHaveCount(4);
    await expect(after.locator('#stage .opt.sel')).toHaveCount(0);
    await expect(after.locator('#stage .qcard.rev')).toHaveCount(0);
    await after.keyboard.press('ArrowLeft');
  }
  // The other deck was not touched by it.
  expect(await other.evaluate(() => localStorage.getItem('cvs1-long:deck:pos'))).not.toBeNull();
});

const KEY = 'cvs1-fixture:deck:state';
const saved = (page: Page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null') as Record<string, Record<string, unknown>> | null, KEY);

test('a pick by key, a true or false pick and one revealed blank are saved on their own, and a single item reset is too', async ({ context }) => {
  const url = 'e2e/deck/fixture.html?view=student';
  const page = await context.newPage();
  await page.goto(`${url}#R-C1`);
  // Each step reloads at once: nothing later in the page saves for it.
  await page.keyboard.press(' ');
  await expect(page.locator('#stage .cz.on')).toHaveCount(1);
  await page.reload();
  await expect(page.locator('#stage .cz.on')).toHaveCount(1);

  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('2');
  await expect(page.locator('#stage .opt.sel')).toContainText('Glossopharyngeal nerve');
  await page.reload();
  await expect(page.locator('#stage .opt.sel')).toContainText('Glossopharyngeal nerve');
  await expect(page.locator('#stage .qcard.rev')).toHaveCount(0);

  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('f');
  await expect(page.locator('#stage .opt.sel')).toContainText('False');
  await page.reload();
  await expect(page.locator('#stage .opt.sel')).toContainText('False');

  // r puts the question back as it was, and that stays after a reload too.
  await page.keyboard.press('r');
  await expect(page.locator('#stage .opt.sel')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('#stage .opt.sel')).toHaveCount(0);
});

test('a deck republished with a question added keeps what was done on the unchanged cards and shows no answer the learner did not give', async ({ context }) => {
  const first = await context.newPage();
  await first.goto('e2e/deck/fixture.html?view=student#R-C1');
  await first.keyboard.press(' ');
  await first.keyboard.press(' ');
  await first.keyboard.press('ArrowRight');
  await first.keyboard.press('2');
  await first.keyboard.press('ArrowRight');
  await first.locator('#stage .opt', { hasText: 'True' }).click();
  await first.keyboard.press('ArrowRight');
  await first.keyboard.press(' ');
  await expect(first.locator('#stage .qcard.rev')).toHaveCount(1);
  expect(Object.keys((await saved(first))!).sort()).toEqual(['R-C1', 'R1', 'R2', 'R3']);
  await first.close();

  // The same deck, republished: a new question is now R2, and the old R2 and R3 are R3 and R4.
  const later = await context.newPage();
  await later.goto('e2e/deck/fixture.html?view=student&deck=republished#R-C1');
  await expect(later.locator('#stage .cz.on')).toHaveCount(2);
  await later.keyboard.press('ArrowRight');
  await expect(later.locator('#stage .opt.sel')).toContainText('Glossopharyngeal nerve');
  const unanswered = ['R2', 'R3', 'R4', 'R5'];
  for (const id of unanswered) {
    await later.keyboard.press('ArrowRight');
    await expect(later.locator('#pos')).toContainText(id);
    await expect(later.locator('#stage .opt.sel'), `${id} shows a pick`).toHaveCount(0);
    await expect(later.locator('#stage .qcard.rev'), `${id} shows its answer`).toHaveCount(0);
  }
  // Browse shows the same.
  await later.locator('#vBrowse').click();
  await expect(later.locator('#blist .qcard.rev')).toHaveCount(0);
  await expect(later.locator('#blist .qcard[data-id="R1"] .opt.sel')).toHaveCount(1);
  await expect(later.locator('#blist .opt.sel')).toHaveCount(1);
  // What the page saves next holds the unchanged cards only, and answering a new question adds to it.
  await later.locator('#vPresent').click();
  await later.evaluate(() => (location.hash = '#R2'));
  await later.keyboard.press('1');
  expect(Object.keys((await saved(later))!).sort()).toEqual(['R-C1', 'R1', 'R2']);
});

test('an item saved before items carried a fingerprint is kept, a state that is not an object is ignored, and a blank list that is not a list does not stop the deck', async ({ context }) => {
  const url = 'e2e/deck/fixture.html?view=student#R-C1';
  const page = await context.newPage();
  await page.goto(url);
  await page.keyboard.press(' ');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('2');
  const stamped = await saved(page);
  expect(typeof stamped!['R1']!.fp).toBe('string');
  // The first version saved no fingerprint: that state is kept once, and stamped by the next save.
  await page.evaluate((key) => localStorage.setItem(key, JSON.stringify({ 'R-C1': { cz: [0] }, R1: { sel: 1 } })), KEY);
  await page.goto('about:blank');
  await page.goto(url);
  await expect(page.locator('#stage .cz.on')).toHaveCount(1);
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#stage .opt.sel')).toContainText('Glossopharyngeal nerve');
  await page.keyboard.press('3');
  expect(await saved(page)).toEqual({ 'R-C1': { cz: [0], fp: stamped!['R-C1']!.fp }, R1: { sel: 2, fp: stamped!['R1']!.fp } });

  // Saved state that is not what the page writes: the deck still opens and works, and Reset progress still works.
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  for (const bad of ['5', '"text"', '[1,2]', 'true', '{"R-C1":{"cz":5}}', '{"R-C1":{"cz":{}},"R1":[]}', '{"R1":{"sel":1,"fp":7}}']) {
    await page.evaluate(([key, value]) => localStorage.setItem(key!, value!), [KEY, bad]);
    await page.goto('about:blank');
    await page.goto(url);
    await expect(page.locator('#stage .cz')).toHaveCount(3);
    await page.keyboard.press(' ');
    await expect(page.locator('#stage .cz.on'), bad).toHaveCount(1);
  }
  expect(errors).toEqual([]);
  page.once('dialog', (dialog) => dialog.accept());
  await page.locator('#resetBtn').click();
  await expect(page.locator('#pos')).toContainText('Start');
  expect(await saved(page)).toBeNull();
});

test('a second tab takes what the first saves or resets, and never writes over it', async ({ context }) => {
  const url = 'e2e/deck/fixture.html?view=student';
  const a = await context.newPage();
  await a.goto(`${url}#R1`);
  const b = await context.newPage();
  await b.goto(`${url}#R1`);
  await a.keyboard.press('2');
  await expect(a.locator('#stage .opt.sel')).toContainText('Glossopharyngeal nerve');
  // B shows A's pick on the card it is on, without a reload.
  await expect(b.locator('#stage .opt.sel')).toContainText('Glossopharyngeal nerve');
  // B, still the older tab, goes on to another card: A's pick is still there.
  await b.keyboard.press('ArrowRight');
  await b.keyboard.press('ArrowRight');
  await b.keyboard.press(' ');
  await expect(b.locator('#stage .qcard.rev')).toHaveCount(1);
  expect(Object.keys((await saved(b))!).sort()).toEqual(['R1', 'R3']);

  // A resets. B has to take the empty state: what it opens next must not bring the old state back.
  a.once('dialog', (dialog) => dialog.accept());
  await a.locator('#resetBtn').click();
  await expect(a.locator('#pos')).toContainText('Start');
  await expect(b.locator('#stage .qcard.rev')).toHaveCount(0);
  // B's own place was not written over A's reset: A's page and storage say Start, not B's card.
  expect(await a.evaluate(() => localStorage.getItem('cvs1-fixture:deck:pos'))).toBe('"start"');
  await b.keyboard.press('ArrowLeft');
  await b.keyboard.press('t');
  expect(Object.keys((await saved(b))!)).toEqual(['R2']);
  // B in Browse redraws too when A saves.
  await b.locator('#vBrowse').click();
  await a.evaluate(() => (location.hash = '#R2'));
  await a.keyboard.press('f');
  await expect(b.locator('#blist .qcard[data-id="R2"] .opt.sel')).toContainText('False');
  await expect(b.locator('#blist .opt.sel')).toHaveCount(1);
});

test('Enter and Space on the focused Reset progress button ask to reset, and leave the deck as it is when the question is declined', async ({ page }) => {
  await page.goto('e2e/deck/fixture.html?view=student#R-C1');
  await page.keyboard.press(' ');
  const questions: string[] = [];
  page.on('dialog', (dialog) => {
    questions.push(dialog.message());
    void dialog.dismiss();
  });
  await page.locator('#resetBtn').focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => questions.length).toBe(1);
  await page.keyboard.press(' ');
  await expect.poll(() => questions.length).toBe(2);
  expect(questions[0]).toContain('in this browser');
  await expect(page.locator('#resetBtn')).toHaveAttribute('title', /in this browser/);
  // Declined, so nothing changed: the blank is still open and no card moved.
  await expect(page.locator('#stage .cz.on')).toHaveCount(1);
  expect(Object.keys((await saved(page))!)).toEqual(['R-C1']);
});

test('the tutor deck links to the student deck of a published site, and hides the link where no such file sits beside it', async ({ page }) => {
  await page.goto('e2e/deck/fixture.html?view=tutor');
  await expect(page.locator('#studentLink')).toBeVisible();
  await expect(page.locator('#studentLink')).toHaveAttribute('href', 'index.html');
  // The Studio's preview, and a tutor file saved alone, are not a site: a page of an object URL or a file has no sibling.
  const html = await page.evaluate(() => `<!doctype html>${document.documentElement.outerHTML}`);
  await page.goto(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  await expect(page.locator('#studentLink')).toBeHidden();
});
