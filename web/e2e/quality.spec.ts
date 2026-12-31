import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { findFreeSeats, ON_SALE, openMap, reserve, SCHEDULED } from './sale';

const PAGES = [
  '/',
  `/events/${ON_SALE}`,
  `/events/${SCHEDULED}`,
  `/events/${ON_SALE}/checkout`,
  '/orders',
  '/privacy',
];
const SIZES = [
  [320, 640],
  [768, 1024],
  [1024, 600],
  [1440, 900],
] as const;

const findOverflow = (page: Page) =>
  page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const cut = [...document.querySelectorAll('main :not(svg, svg *), header *, footer *')].filter(
      (element) => {
        const box = element.getBoundingClientRect();
        if (box.width === 0 || element.classList.contains('sr-only') || element.closest('.fixed'))
          return false;
        return box.right > width + 1 || box.left < -1;
      },
    );
    return cut.map((element) => `${element.tagName} ${element.textContent?.slice(0, 40)}`);
  });

for (const [width, height] of SIZES)
  for (const text of [16, 32])
    test(`fits ${width} px with ${text} px text`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      for (const path of PAGES) {
        await page.goto(path);
        await page.addStyleTag({ content: `html { font-size: ${text}px }` });
        expect.soft(await findOverflow(page), path).toEqual([]);
      }
    });

for (const [text, row] of [
  [16, 'C'],
  [32, 'D'],
] as const)
  test(`fits a very long name with ${text} px text`, async ({ page, request }) => {
    const enlarge = () => page.addStyleTag({ content: `html { font-size: ${text}px }` });
    await reserve(page, await findFreeSeats(request, 'Floor', row, 2));
    await page.setViewportSize({ width: 320, height: 640 });
    await enlarge();
    await expect(page.getByRole('timer')).toBeInViewport();
    expect.soft(await findOverflow(page), 'checkout').toEqual([]);
    await page.getByRole('textbox').fill('Wolfeschlegelsteinhausenbergerdorff'.repeat(3).slice(0, 100));
    await page.getByRole('button', { name: /^Pay/ }).click();
    await page.getByRole('heading', { name: 'The 2 seats are yours' }).waitFor();
    expect.soft(await findOverflow(page), 'tickets').toEqual([]);
    await page.getByRole('button', { name: 'Cancel order' }).click();
    expect.soft(await findOverflow(page), 'cancellation').toEqual([]);
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel order' }).click();
    await expect(page.getByRole('heading', { name: 'Order cancelled' })).toBeVisible();
  });

test('breaks no word of the titles with large text', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  for (const path of PAGES) {
    await page.goto(path);
    await page.addStyleTag({ content: 'html { font-size: 32px }' });
    const broken = await page.getByRole('heading').evaluateAll((headings) =>
      headings.flatMap((heading) => {
        const text = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT).nextNode() as Text | null;
        return [...(text?.data.matchAll(/\S+/g) ?? [])].flatMap((word) => {
          const range = document.createRange();
          range.setStart(text as Text, word.index);
          range.setEnd(text as Text, word.index + word[0].length);
          return range.getClientRects().length > 1 ? word[0] : [];
        });
      }),
    );
    expect.soft(broken, path).toEqual([]);
  }
});

test('has no accessibility problems', async ({ page, request }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const check = async (name: string) => {
    await page.evaluate(() => Promise.allSettled(document.getAnimations().map(({ finished }) => finished)));
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect
      .soft(
        violations.map(({ id, nodes }) => `${id}: ${nodes[0]?.html.slice(0, 160)}`),
        name,
      )
      .toEqual([]);
  };
  for (const path of PAGES) {
    await page.goto(path);
    await page.getByRole('heading', { level: 1 }).waitFor();
    await check(path);
  }
  await reserve(page, await findFreeSeats(request, 'Balcony', 'A', 1));
  await check('checkout with a reservation');
  await page.getByRole('textbox').fill('Marina Synthetic');
  await page.getByRole('button', { name: /^Pay/ }).click();
  await page.getByRole('heading', { name: 'The seat is yours' }).waitFor();
  await check('tickets');
  await page.getByRole('button', { name: 'Cancel order' }).click();
  await check('cancellation');
});

test('has its own page for unknown addresses', async ({ page }) => {
  for (const path of [
    '/nothing',
    '/events/abc',
    '/events/0e000000-0000-4000-8000-0000000000ff',
    '/orders/abc',
  ]) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(404);
    await expect(page.getByRole('heading', { name: 'There is nobody in this seat' })).toBeVisible();
  }
});

test('loads without console errors and only from its own address', async ({ page, baseURL }) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('401')) problems.push(message.text());
  });
  page.on('request', (request) => {
    if (new URL(request.url()).origin !== baseURL) problems.push(request.url());
  });
  for (const path of ['/', '/orders', '/privacy']) await page.goto(path);
  await openMap(page);
  expect(problems).toEqual([]);
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('keeps the event readable', async ({ page, request }) => {
    await page.goto(`/events/${ON_SALE}`);
    await expect(page.getByRole('heading', { name: 'Midnight Signal' })).toBeVisible();
    const html = await (await request.get(`/events/${ON_SALE}`)).text();
    expect(html).toMatch(/<noscript>.*Choosing seats needs JavaScript/);
  });
});
