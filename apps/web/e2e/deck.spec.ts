import { type BrowserContext, expect, type Page } from '@playwright/test';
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

test('two questions with one stem and options that differ only by their picture swap places, and neither shows an answer the learner did not give', async ({ context }) => {
  const url = (pics: string) => `e2e/deck/fixture.html?view=student&deck=pictures&pics=${pics}#R1`;
  const first = await context.newPage();
  await first.goto(url('ab'));
  await expect(first.locator('#stage .qfig img[alt="Picture a"]')).toHaveCount(1);
  await first.keyboard.press('2');
  await expect(first.locator('#stage .opt.sel')).toContainText('Glossopharyngeal nerve');
  await first.close();

  // The same deck again keeps the pick; the deck with the pictures swapped does not show it on either question.
  const same = await context.newPage();
  await same.goto(url('ab'));
  await expect(same.locator('#stage .opt.sel')).toContainText('Glossopharyngeal nerve');
  await same.close();
  const swapped = await context.newPage();
  await swapped.goto(url('ba'));
  await expect(swapped.locator('#stage .qfig img[alt="Picture b"]')).toHaveCount(1);
  for (const id of ['R1', 'R2']) {
    await expect(swapped.locator('#pos')).toContainText(id);
    await expect(swapped.locator('#stage .opt.sel'), `${id} shows a pick`).toHaveCount(0);
    await expect(swapped.locator('#stage .qcard.rev'), `${id} shows its answer`).toHaveCount(0);
    await swapped.keyboard.press('ArrowRight');
  }
});

test('a republished deck keeps a saved item only while what it shows is unchanged: options, a card line, the picture of a card, and an item the deck no longer has', async ({ context }) => {
  const learner = await context.newPage();
  await learner.goto('e2e/deck/fixture.html?view=student#R-C1');
  await learner.keyboard.press(' ');
  await learner.keyboard.press(' ');
  await learner.keyboard.press('ArrowRight');
  await learner.keyboard.press('2');
  await learner.keyboard.press('ArrowRight');
  await learner.keyboard.press('ArrowRight');
  await learner.keyboard.press(' ');
  expect(Object.keys((await saved(learner))!).sort()).toEqual(['R-C1', 'R1', 'R3']);
  await learner.close();

  /** What the republished deck shows of the three: the card's open blanks, the pick on R1, and R3's answer. */
  const shown = async (deck: string) => {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`e2e/deck/fixture.html?view=student&deck=${deck}#R-C1`);
    await expect(page.locator('#pos')).toContainText('R-C1');
    const blanks = await page.locator('#stage .cz.on').count();
    await page.evaluate(() => (location.hash = '#R1'));
    await expect(page.locator('#pos')).toContainText('R1');
    const pick = await page.locator('#stage .opt.sel').count();
    const last = deck === 'dropped' ? 'R4' : 'R3';
    await page.evaluate((id) => (location.hash = `#${id}`), last);
    await expect(page.locator('#pos')).toContainText(last);
    const answer = await page.locator('#stage .qcard.rev').count();
    await page.close();
    expect(errors, deck).toEqual([]);
    return { blanks, pick, answer };
  };
  expect(await shown('options-edited')).toEqual({ blanks: 2, pick: 0, answer: 1 });
  expect(await shown('card-edited')).toEqual({ blanks: 0, pick: 1, answer: 1 });
  expect(await shown('figure-edited')).toEqual({ blanks: 0, pick: 1, answer: 1 });
  // R3 is gone: the deck opens, keeps the rest, and the lost item's saved state does not stop it.
  expect(await shown('dropped')).toEqual({ blanks: 2, pick: 1, answer: 0 });
});

test('a republished deck drops the pick on a question whose key changed, and keeps it when only the explanation did', async ({ context }) => {
  const learner = await context.newPage();
  await learner.goto('e2e/deck/fixture.html?view=student#R-C1');
  await learner.keyboard.press(' ');
  await learner.keyboard.press(' ');
  await learner.keyboard.press('ArrowRight');
  await learner.keyboard.press('2');
  await learner.keyboard.press('ArrowRight');
  await learner.locator('#stage .opt', { hasText: 'True' }).click();
  await learner.keyboard.press('ArrowRight');
  await learner.keyboard.press(' ');
  expect(Object.keys((await saved(learner))!).sort()).toEqual(['R-C1', 'R1', 'R2', 'R3']);
  await learner.close();

  /** What the republished deck shows of the four saved items: the card's open blanks, the picks on R1 and R2, and R3's answer. */
  const shown = async (deck: string) => {
    const page = await context.newPage();
    await page.goto(`e2e/deck/fixture.html?view=student&deck=${deck}#R-C1`);
    await expect(page.locator('#pos')).toContainText('R-C1');
    const at = async (id: string, what: string) => {
      await page.evaluate((hash) => (location.hash = hash), `#${id}`);
      await expect(page.locator('#pos')).toContainText(id);
      return page.locator(what).count();
    };
    const result = { blanks: await page.locator('#stage .cz.on').count(), r1: await at('R1', '#stage .opt.sel'), r2: await at('R2', '#stage .opt.sel'), r3: await at('R3', '#stage .qcard.rev') };
    await page.close();
    return result;
  };
  // The deck as it was (no deck name): all kept. Only the explanations reworded: all kept. A corrected key drops that one pick, a flipped True or False that one.
  expect(await shown('')).toEqual({ blanks: 2, r1: 1, r2: 1, r3: 1 });
  expect(await shown('explanation-edited')).toEqual({ blanks: 2, r1: 1, r2: 1, r3: 1 });
  expect(await shown('key-edited')).toEqual({ blanks: 2, r1: 0, r2: 1, r3: 1 });
  expect(await shown('tf-flipped')).toEqual({ blanks: 2, r1: 1, r2: 0, r3: 1 });
});

test('two questions with one stem and options and different keys trade ids, and neither shows an answer the learner did not give', async ({ context }) => {
  const url = (deck: string) => `e2e/deck/fixture.html?view=student&deck=${deck}#R-C1`;
  const first = await context.newPage();
  await first.goto(url('twins'));
  await first.keyboard.press(' ');
  await first.keyboard.press(' ');
  await first.keyboard.press('ArrowRight');
  await first.keyboard.press('2');
  await expect(first.locator('#stage .opt.sel')).toContainText('Glossopharyngeal nerve');
  await first.keyboard.press('ArrowRight');
  await first.keyboard.press('3');
  await expect(first.locator('#stage .opt.sel')).toContainText('Facial nerve');
  await first.keyboard.press('ArrowRight');
  await first.keyboard.press(' ');
  await expect(first.locator('#stage .qcard.rev')).toHaveCount(1);
  expect(Object.keys((await saved(first))!).sort()).toEqual(['R-C1', 'R1', 'R2', 'R3']);
  await first.close();

  // The same deck again keeps both picks. The two questions trading ids keeps the card and R3 and shows no pick on either question.
  const same = await context.newPage();
  await same.goto(url('twins'));
  await same.keyboard.press('ArrowRight');
  await expect(same.locator('#stage .opt.sel')).toContainText('Glossopharyngeal nerve');
  await same.keyboard.press('ArrowRight');
  await expect(same.locator('#stage .opt.sel')).toContainText('Facial nerve');
  await same.close();
  const swapped = await context.newPage();
  await swapped.goto(url('twins-swapped'));
  await expect(swapped.locator('#stage .cz.on')).toHaveCount(2);
  for (const id of ['R1', 'R2']) {
    await swapped.keyboard.press('ArrowRight');
    await expect(swapped.locator('#pos')).toContainText(id);
    await expect(swapped.locator('#stage .opt.sel'), `${id} shows a pick`).toHaveCount(0);
    await expect(swapped.locator('#stage .qcard.rev'), `${id} shows its answer`).toHaveCount(0);
  }
  await swapped.keyboard.press('ArrowRight');
  await expect(swapped.locator('#pos')).toContainText('R3');
  await expect(swapped.locator('#stage .qcard.rev')).toHaveCount(1);
});

test('a mouse click on Reset progress leaves no focus on it, so Space then reveals the card and does not ask again', async ({ page }) => {
  await page.goto('e2e/deck/fixture.html?view=student#R3');
  const questions: string[] = [];
  page.on('dialog', (dialog) => {
    questions.push(dialog.message());
    void dialog.dismiss();
  });
  await page.locator('#resetBtn').click();
  await expect.poll(() => questions.length).toBe(1);
  await expect(page.locator('#resetBtn')).not.toBeFocused();
  await page.keyboard.press(' ');
  await expect(page.locator('#stage .qcard.rev')).toHaveCount(1);
  expect(questions).toHaveLength(1);
});

/** A tab whose `storage` events never arrive, as a tab that iOS froze, or one in the back/forward cache, does not get them. */
async function frozenTab(context: BrowserContext, url: string) {
  const tab = await context.newPage();
  // The deck page is written with document.open(), which clears a listener an init script adds to the window, so the page's own
  // `storage` listener is never added.
  await tab.addInitScript(() => {
    const add = EventTarget.prototype.addEventListener;
    EventTarget.prototype.addEventListener = function (type: string, ...rest: [EventListenerOrEventListenerObject, ...unknown[]]) {
      if (type !== 'storage') add.call(this, type, ...rest);
    } as typeof add;
  });
  await tab.goto(url);
  return tab;
}
/** What the browser does to a tab that is shown again: the page becomes visible, or comes back from the back/forward cache. */
const shownAgain = (tab: Page, how: 'visibilitychange' | 'pageshow') =>
  tab.evaluate((event) => (event === 'pageshow' ? window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })) : document.dispatchEvent(new Event('visibilitychange'))), how);

for (const how of ['visibilitychange', 'pageshow'] as const) {
  test(`a tab that missed the other tab's save takes it when it is shown again (${how}), keeps the other tab's place, and does not undo a Reset`, async ({ context }) => {
    const url = 'e2e/deck/fixture.html?view=student';
    const a = await context.newPage();
    await a.goto(`${url}#R1`);
    const b = await frozenTab(context, `${url}#R1`);
    await a.keyboard.press('2');
    await expect(a.locator('#stage .opt.sel')).toContainText('Glossopharyngeal nerve');
    await a.keyboard.press('ArrowRight');
    await a.keyboard.press('ArrowRight');
    await expect(a.locator('#pos')).toContainText('R3');
    // B never heard of it.
    await expect(b.locator('#stage .opt.sel')).toHaveCount(0);
    await shownAgain(b, how);
    await expect(b.locator('#stage .opt.sel')).toContainText('Glossopharyngeal nerve');
    // B only took the state: A's place is still the one saved.
    expect(await b.evaluate(() => localStorage.getItem('cvs1-fixture:deck:pos'))).toBe('"R3"');

    // A resets. B, frozen again, is shown: it takes the empty state, so its next save does not bring A's pick back.
    a.once('dialog', (dialog) => dialog.accept());
    await a.locator('#resetBtn').click();
    await expect(a.locator('#pos')).toContainText('Start');
    await expect(b.locator('#stage .opt.sel')).toHaveCount(1);
    await shownAgain(b, how);
    await expect(b.locator('#stage .opt.sel')).toHaveCount(0);
    await b.keyboard.press('ArrowRight');
    await b.keyboard.press('ArrowRight');
    await b.keyboard.press(' ');
    expect(Object.keys((await saved(b))!)).toEqual(['R3']);
  });
}

test('a tab is not redrawn when it is shown again with nothing new saved, nor when another deck on the same origin saves, but is when this deck saves', async ({ context }) => {
  const url = 'e2e/deck/fixture.html?view=student';
  const b = await context.newPage();
  await b.goto(`${url}#R1`);
  const mark = () => b.evaluate(() => ((window as unknown as { card: Element }).card = document.querySelector('#stage .qcard')!, true));
  const same = () => b.evaluate(() => (window as unknown as { card: Element }).card === document.querySelector('#stage .qcard'));
  await mark();
  await shownAgain(b, 'visibilitychange');
  await shownAgain(b, 'pageshow');
  expect(await same()).toBe(true);
  // Another deck's page saves under its own key: this tab hears of it and leaves its card as it is.
  const other = await context.newPage();
  await other.goto('e2e/deck/fixture.html?view=student&deck=flow#R1');
  await other.keyboard.press('2');
  await expect(other.locator('#stage .opt.sel')).toContainText('Glossopharyngeal nerve');
  expect(await other.evaluate(() => localStorage.getItem('cvs1-flow:deck:state'))).toContain('R1');
  await b.waitForTimeout(300);
  await expect(b.locator('#stage .opt.sel')).toHaveCount(0);
  expect(await same()).toBe(true);
  // A save of this deck's own key redraws it.
  const a = await context.newPage();
  await a.goto(`${url}#R1`);
  await a.keyboard.press('3');
  await expect(b.locator('#stage .opt.sel')).toContainText('Facial nerve');
  expect(await same()).toBe(false);
});

test('a tab on the republished deck takes the saves of a tab left on the old deck only for the cards that did not change, when it hears of them and when it is shown again', async ({ context }) => {
  const url = 'e2e/deck/fixture.html?view=student';
  // The old deck's R2 and R3 are other questions in the republished one (a question was added before R2); R1 is the same.
  const old = await context.newPage();
  await old.goto(`${url}#R2`);
  const heard = await context.newPage();
  await heard.goto(`${url}&deck=republished#R3`);
  const frozen = await frozenTab(context, `${url}&deck=republished#R3`);

  await old.keyboard.press('f');
  await old.keyboard.press('ArrowRight');
  await old.keyboard.press(' ');
  await expect(old.locator('#stage .qcard.rev')).toHaveCount(1);
  await old.evaluate(() => (location.hash = '#R1'));
  await old.keyboard.press('2');
  await expect(old.locator('#stage .opt.sel')).toContainText('Glossopharyngeal nerve');
  expect(Object.keys((await saved(old))!).sort()).toEqual(['R1', 'R2', 'R3']);

  await shownAgain(frozen, 'visibilitychange');
  for (const [name, tab] of [['the tab that heard the save', heard], ['the tab that was shown again', frozen]] as const) {
    // R1 is the last save, so its pick showing means the tab has taken everything the old tab saved.
    await tab.evaluate(() => (location.hash = '#R1'));
    await expect(tab.locator('#stage .opt.sel'), name).toContainText('Glossopharyngeal nerve');
    for (const id of ['R2', 'R3']) {
      await tab.evaluate((hash) => (location.hash = hash), `#${id}`);
      await expect(tab.locator('#pos')).toContainText(id);
      await expect(tab.locator('#stage .opt.sel'), `${name}: ${id} shows a pick`).toHaveCount(0);
      await expect(tab.locator('#stage .qcard.rev'), `${name}: ${id} shows its answer`).toHaveCount(0);
    }
  }
});
