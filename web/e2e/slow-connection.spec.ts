import { randomUUID } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import { inTwoDays, publish, test } from './organizer';
import { expectAccessible } from './quality';
import { ON_SALE, SCHEDULED } from './sale';

async function slowDown(page: Page) {
  await page.route('**/*.js*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    await route.continue();
  });
}

test('keeps the seat chosen while the page still loads', async ({ page }) => {
  await slowDown(page);
  await page.goto(`/events/${ON_SALE}`, { waitUntil: 'commit' });
  await page.locator('[data-state="free"]').last().click();
  await expect(page.locator('[data-state="mine"]')).toHaveCount(1);
});

test('keeps the seat chosen while the site still checks the line', async ({ page }) => {
  await page.route('**/reservation', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    await route.continue();
  });
  await page.goto(`/events/${ON_SALE}`);
  await page.locator('[data-state="free"]').last().click();
  await expect(page.locator('[data-state="mine"]')).toHaveCount(1);
});

test('never writes the access code of an order in the address', async ({ page }) => {
  const [order, code] = [randomUUID(), randomUUID()];
  await slowDown(page);
  const addresses: string[] = [];
  page.on('request', (request) => addresses.push(request.url()));
  await page.goto('/orders', { waitUntil: 'commit' });
  await page.getByLabel('Order number').fill(order);
  await page.getByLabel('Access code').fill(code);
  await page.getByRole('button', { name: 'Open order' }).click();
  await expect(page).toHaveURL(new RegExp(`/orders/${order}`));
  expect(addresses.filter((address) => address.includes(code))).toEqual([]);
});

test('keeps what the organizer types while the page still loads', async ({ page }) => {
  await slowDown(page);
  await page.goto('/organizer/sign-in', { waitUntil: 'commit' });
  await page.getByLabel('User name').fill('someone');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText(/do not match|not right|wrong/i)).toBeVisible();
  await expect(page.getByLabel('User name')).toHaveValue('someone');
});

test('can be read by everyone before its code arrives', async ({ organizer, page }) => {
  const { id } = await publish(organizer, { salesOpenAt: inTwoDays() });
  for (const [screen, paths] of [
    [page, ['/', `/events/${ON_SALE}`, `/events/${SCHEDULED}`, '/orders', '/organizer/sign-in']],
    [organizer, ['/organizer', '/organizer/new', `/organizer/events/${id}`]],
  ] as const) {
    await screen.emulateMedia({ reducedMotion: 'reduce' });
    await screen.route('**/*.js*', (route) => route.abort());
    for (const path of paths) {
      await screen.goto(path);
      await expectAccessible(screen, path);
    }
  }
});
