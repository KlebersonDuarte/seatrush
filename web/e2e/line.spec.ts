import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { pretendLine } from './line';
import { ON_SALE, ONE_AT_A_TIME, OtherBuyer, reserveButton } from './sale';

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const goIn = (page: Page) => page.getByRole('button', { name: 'Go in' });

test('waits, keeps the place after a reload, is called and goes in', async ({ page, request, baseURL }) => {
  const inside = await OtherBuyer.enter(request);
  await inside.goThroughLine(ONE_AT_A_TIME);
  const late = await page.context().browser()?.newContext();
  try {
    await page.goto(`/events/${ONE_AT_A_TIME}`);
    await expect(heading(page)).toHaveText('You are next');
    await expect(goIn(page)).toHaveCount(0);

    const lateBuyer = await late?.newPage();
    await lateBuyer?.goto(new URL(`/events/${ONE_AT_A_TIME}`, page.url()).href);
    if (lateBuyer) await expect(heading(lateBuyer)).toHaveText('1person ahead of you');

    await page.reload();
    await expect(heading(page)).toHaveText('You are next');

    await inside.leaveLine(ONE_AT_A_TIME);
    await expect(heading(page)).toHaveText('It is your turn');
    await expect(page).toHaveTitle('Your turn | SeatRush');
    if (lateBuyer) await expect(heading(lateBuyer)).toHaveText('You are next');

    await goIn(page).click();
    await expect(page.getByText('You are inside. Time to choose:')).toBeVisible();
    await page.locator('[data-state="free"]').first().click();
    await expect(reserveButton(page)).toBeEnabled();

    await page.request.delete(`/api/v1/events/${ONE_AT_A_TIME}/line`);
    if (lateBuyer) await expect(heading(lateBuyer)).toHaveText('It is your turn');
    await reserveButton(page).click();
    await expect(heading(page)).toHaveText('You are next');
    await page.getByRole('button', { name: 'Leave the line' }).click();
    await expect(page).toHaveURL(/\/$/);
    await lateBuyer?.getByRole('button', { name: 'Leave the line' }).click();
    await expect(lateBuyer ?? page).toHaveURL(/\/$/);
  } finally {
    for (const person of [page.request, late?.request])
      await person?.delete(new URL(`/api/v1/events/${ONE_AT_A_TIME}/line`, baseURL).href);
    await inside.leaveLine(ONE_AT_A_TIME);
    await late?.close();
  }
});

test('goes straight to the seats when nobody is waiting', async ({ page }) => {
  await page.goto(`/events/${ON_SALE}`);
  await expect(page.getByText('You are inside. Time to choose:')).toBeVisible();
  await expect(heading(page)).toHaveText('Midnight Signal');
});

test('moves with the line and explains what happened to the place', async ({ page }) => {
  const line = await pretendLine(page, { position: 1204, people: 4100 });
  await page.goto(`/events/${ON_SALE}`);
  await expect(heading(page)).toHaveText('1,203people ahead of you');

  await line.show({ position: 3, people: 90 });
  await expect(heading(page)).toHaveText('2people ahead of you');
  await expect(page).toHaveTitle('3 in line | SeatRush');

  await line.show({ position: 3, people: 90, paused: true });
  await expect(page.getByText('The line is paused for a moment')).toBeVisible();

  await line.show({ position: 3, people: 90, soldOut: true });
  await expect(page.getByText('Every seat is taken right now')).toBeVisible();

  await line.show({ phase: 'called', people: 89, secondsLeft: 42 });
  await expect(page.getByRole('timer')).toHaveText(/^0:4/);

  await expect(goIn(page)).toBeEnabled();
  await line.show({ phase: 'called', people: 89, secondsLeft: 40, paused: true });
  await expect(goIn(page)).toBeDisabled();

  await line.show({ position: 90, people: 90 });
  await expect(page.getByText('Nobody went in within 60 seconds')).toBeVisible();

  await line.show({ phase: 'ended' });
  await expect(heading(page)).toHaveText('The sale has ended');
});

test('says when the connection drops and returns by itself', async ({ page }) => {
  const line = await pretendLine(page, { position: 8, people: 20 });
  await page.goto(`/events/${ON_SALE}`);
  await expect(heading(page)).toHaveText('7people ahead of you');
  await line.drop();
  await expect(page.getByText('The connection dropped')).toBeVisible();
  await expect(page.getByText('The connection dropped')).toBeHidden();
});

test('enters the line again when the place was lost', async ({ page }) => {
  const line = await pretendLine(page, { position: 8, people: 20 });
  await page.goto(`/events/${ON_SALE}`);
  await expect(heading(page)).toHaveText('7people ahead of you');
  await line.lose({ position: 20, people: 20 });
  await expect(heading(page)).toHaveText('19people ahead of you');
  await expect(page.getByText('Your place was lost')).toBeVisible();
});

test('does not give the time of arrival any weight before the opening', async ({ page }) => {
  await pretendLine(page, { phase: 'early', people: 36, secondsLeft: 125 });
  await page.goto(`/events/${ON_SALE}`);
  await expect(page.getByRole('timer')).toHaveText(/^2:0/);
  await expect(page.getByText('36 people are here now.')).toBeVisible();
  await expect(page.getByText('Arriving first gives no advantage')).toBeVisible();
  await expect(page.getByText('you are number')).toHaveCount(0);
});

for (const place of [
  { position: 12041, people: 18200 },
  { phase: 'called', people: 3, secondsLeft: 50 },
  { phase: 'early', people: 36, secondsLeft: 3500 },
] as const)
  test(`waiting room is accessible and fits: ${'phase' in place ? place.phase : 'waiting'}`, async ({
    page,
  }) => {
    const line = await pretendLine(page, { position: 2, people: 9 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`/events/${ON_SALE}`);
    await expect(heading(page)).toHaveText('1person ahead of you');
    await line.show(place);
    await expect(heading(page)).not.toHaveText('1person ahead of you');
    expect.soft((await new AxeBuilder({ page }).analyze()).violations.map(({ id }) => id)).toEqual([]);
    for (const [width, height, text] of [
      [320, 640, 16],
      [320, 640, 32],
      [844, 390, 16],
      [1024, 600, 32],
      [1920, 1080, 16],
    ] as const) {
      await page.setViewportSize({ width, height });
      await page.addStyleTag({ content: `html { font-size: ${text}px }` });
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve))));
      const cut = await page.evaluate(() =>
        [...document.querySelectorAll('h1, h1 span, main p, main button, main label')]
          .filter((element) => {
            const { left, right } = element.getBoundingClientRect();
            return left < -1 || right > document.documentElement.clientWidth + 1;
          })
          .map((element) => element.textContent),
      );
      expect.soft(cut, `${width} px with ${text} px text`).toEqual([]);
      expect.soft(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
  });
