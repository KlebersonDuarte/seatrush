import { expect, test } from '@playwright/test';
import { openMap, reserveButton } from './sale';

const ARENA = '0e000000-0000-4000-8000-0000000000aa';

test('stays usable with ten thousand seats', async ({ page }) => {
  await openMap(page, ARENA);
  await expect(page.getByText('10,000 of 10,000 tickets left')).toBeVisible();
  const seats = page.locator('[data-seat]');
  expect(await seats.count()).toBeLessThan(3_000);

  await seats.first().focus();
  for (let row = 0; row < 40; row++) await page.keyboard.press('ArrowUp');
  const focused = page.locator('[data-seat]:focus');
  await expect(focused).toBeInViewport();
  await page.keyboard.press('Space');
  await expect(focused).toHaveAttribute('data-state', 'mine');
  expect(await seats.count()).toBeLessThan(3_000);

  await page.getByRole('button', { name: 'See whole room' }).click();
  await expect.poll(() => seats.count()).toBe(100);
  const box = await page.locator('[data-room]').boundingBox();
  if (!box) throw new Error('No map');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.2);
  await expect(page.getByRole('button', { name: 'See whole room' })).toBeVisible();
  await expect.poll(() => seats.count()).toBeGreaterThan(500);
  await expect(reserveButton(page)).toHaveText('Reserve 1 seat');
});
