import { expect } from '@playwright/test';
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
