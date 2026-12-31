import { expect, type Page, test } from '@playwright/test';
import { askFor, choose, findFreeSeats, openMap, reserve, reserveButton, seatOf } from './sale';

const pay = (page: Page) => page.getByRole('button', { name: /^Pay R\$/ });
const nameField = (page: Page) => page.getByRole('textbox', { name: /Name on the tickets/ });

test.describe('on a small phone', () => {
  test.use({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });

  test('buys two seats, receives the tickets and cancels', async ({ page, request }) => {
    const seats = await findFreeSeats(request, 'Floor', 'E', 2);
    const [first, second] = seats;
    if (!first || !second) throw new Error('No seats');
    await openMap(page);
    await askFor(page, 2);
    await seatOf(page, first).tap();
    await page.getByLabel(`Price of Floor E${second.number}`).selectOption('half');
    await expect(page.getByText('R$360', { exact: true })).toBeVisible();
    await reserveButton(page).tap();

    await nameField(page).fill('Marina <b>Synthetic</b>');
    await pay(page).tap();
    await expect(page.getByRole('checkbox')).toBeFocused();
    await page.getByRole('checkbox').check();
    await pay(page).tap();

    await expect(page.getByRole('heading', { name: 'The 2 seats are yours' })).toBeVisible();
    await expect(page.getByRole('img', { name: /Entrance code/ })).toHaveCount(2);
    await expect(page.getByText('Marina <b>Synthetic</b>').first()).toBeVisible();

    await page.getByRole('button', { name: 'Cancel order' }).tap();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel order' }).tap();
    await expect(page.getByRole('heading', { name: 'Order cancelled' })).toBeVisible();
    await expect(page.getByText('The R$360 was returned.')).toBeVisible();
  });
});

test('buys using only the keyboard', async ({ page, request }) => {
  const [seat] = await findFreeSeats(request, 'Floor', 'F', 1);
  if (!seat) throw new Error('No seats');
  await openMap(page);
  const pressUntil = async (key: string, isThere: () => Promise<boolean>) => {
    for (let presses = 0; presses < 40; presses++) {
      if (await isThere()) return;
      await page.keyboard.press(key);
    }
    throw new Error(`${key} did not reach the target`);
  };
  const isFocused = (name: string | RegExp) => async () => {
    const label = await page.evaluate(() => {
      const element = document.activeElement;
      return element?.getAttribute('aria-label') ?? element?.textContent ?? '';
    });
    return typeof name === 'string' ? label.startsWith(name) : name.test(label);
  };

  await pressUntil('Tab', isFocused('Floor A1,'));
  await pressUntil('ArrowUp', isFocused('Floor F'));
  await page.keyboard.press('Home');
  await pressUntil('ArrowRight', isFocused(`Floor F${seat.number},`));
  await page.keyboard.press('Space');
  await expect(seatOf(page, seat)).toHaveAttribute('aria-checked', 'true');
  await pressUntil('Tab', isFocused(/^Reserve 1 seat/));
  await page.keyboard.press('Enter');

  await expect(pay(page)).toBeVisible();
  await pressUntil('Tab', () => nameField(page).evaluate((field) => field === document.activeElement));
  await page.keyboard.type('Keyboard Person');
  await pressUntil('Tab', isFocused(/^Pay R\$/));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'The seat is yours' })).toBeVisible();

  await pressUntil('Tab', isFocused('Cancel order'));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.keyboard.press('Enter');
  await pressUntil('Tab', isFocused('Cancel order'));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Order cancelled' })).toBeVisible();
});

test('tries again after a declined payment', async ({ page, request }) => {
  await reserve(page, await findFreeSeats(request, 'Balcony', 'B', 1));
  await nameField(page).fill('Marina Synthetic');
  await page.getByRole('radio', { name: 'Decline' }).check();
  await pay(page).click();
  await expect(page.getByRole('heading', { name: 'The bank declined the payment' })).toBeVisible();

  await page.getByRole('link', { name: 'Try again' }).click();
  await nameField(page).fill('Marina Synthetic');
  await pay(page).click();
  await expect(page.getByRole('heading', { name: 'The seat is yours' })).toBeVisible();
});

test('charges once after a double click and a lost answer', async ({ page, request }) => {
  await reserve(page, await findFreeSeats(request, 'Balcony', 'C', 1));
  const keys = new Set<string | undefined>();
  let lost = false;
  await page.route('**/reservation/payment', async (route) => {
    keys.add(route.request().headers()['idempotency-key']);
    if (lost) return route.continue();
    lost = true;
    await route.fetch();
    await route.abort();
  });
  await nameField(page).fill('Marina Synthetic');
  await pay(page).dblclick();
  await expect(page.getByText('The box office did not answer')).toBeVisible();
  await pay(page).click();
  await expect(page.getByRole('heading', { name: 'The seat is yours' })).toBeVisible();
  expect(keys.size).toBe(1);

  await page.getByRole('link', { name: 'My tickets' }).click();
  await expect(page.getByText('Paid', { exact: true })).toHaveCount(1);
});

test('tells the buyer when a late payment is returned', async ({ page, request }) => {
  await reserve(page, await findFreeSeats(request, 'Balcony', 'C', 1));
  let paymentStatus = 'requested';
  await page.route('**/api/v1/orders/*', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), status: 'expired', paymentStatus } });
  });
  await nameField(page).fill('Marina Synthetic');
  await pay(page).click();
  await expect(page.getByText('If it still charges you, the money comes back')).toBeVisible();
  paymentStatus = 'refunded';
  await expect(page.getByText('The R$150 was returned.')).toBeVisible({ timeout: 10_000 });
});

test('opens the order on another device only with the code', async ({ page, request, browser }) => {
  await reserve(page, await findFreeSeats(request, 'Balcony', 'D', 1));
  await nameField(page).fill('Marina Synthetic');
  await pay(page).click();
  await expect(page.getByRole('heading', { name: 'The seat is yours' })).toBeVisible();
  const number = new URL(page.url()).pathname.split('/').pop() ?? '';
  const code = (await page.locator('dt:has-text("Access code") + dd').textContent()) ?? '';

  const other = await (await browser.newContext()).newPage();
  const addresses: string[] = [];
  other.on('request', (sent) => addresses.push(sent.url()));
  await other.goto(`/orders/${number}`);
  await expect(other.getByRole('heading', { name: 'This order is not in this browser' })).toBeVisible();
  await other.getByRole('link', { name: 'Open an order' }).click();
  await other.getByLabel('Order number').fill(number);
  await other.getByLabel('Access code').fill('wrong');
  await other.getByRole('button', { name: 'Open order' }).click();
  await expect(other.getByText('Check the number and the code')).toBeVisible();
  await other.getByLabel('Access code').fill(code);
  await other.getByRole('button', { name: 'Open order' }).click();
  await expect(other.getByRole('heading', { name: 'The seat is yours' })).toBeVisible();
  expect(addresses.filter((address) => new URL(address).href.split('#')[0]?.includes(code))).toEqual([]);
});

test('comes back to the reservation after a reload and in another tab', async ({ page, request }) => {
  const seats = await findFreeSeats(request, 'Balcony', 'E', 2);
  await openMap(page);
  await choose(page, seats);
  await page.reload();
  await expect(reserveButton(page)).toHaveText('Reserve 2 seats');
  await reserveButton(page).click();
  await expect(pay(page)).toBeVisible();
  await page.reload();
  await expect(pay(page)).toBeVisible();

  const tab = await page.context().newPage();
  await openMap(tab);
  await expect(tab.getByRole('heading', { name: '2 seats reserved for you' })).toBeVisible();
  await tab.getByRole('button', { name: 'Release seats' }).click();
  await expect(tab.getByText('Seats released')).toBeVisible();
  await nameField(page).fill('Marina Synthetic');
  await pay(page).click();
  await expect(page.getByRole('heading', { name: 'The light went out' })).toBeVisible();
});

test('shows the time of the server on a computer with the wrong clock', async ({ page, request }) => {
  await page.addInitScript(() => {
    const now = Date.now;
    Date.now = () => now() + 3 * 365 * 86_400_000;
  });
  await reserve(page, await findFreeSeats(request, 'Balcony', 'B', 1));
  await expect(page.getByRole('timer')).toHaveText(/^4:[345]\d$|^5:00$/);
  await page.getByRole('button', { name: 'Release seats and choose again' }).click();
  await expect(page.getByRole('heading', { name: 'Midnight Signal' })).toBeVisible();
});

test('buys with the browser storage blocked', async ({ page, request }) => {
  await page.addInitScript(() => {
    for (const storage of ['sessionStorage', 'localStorage'])
      Object.defineProperty(window, storage, {
        get() {
          throw new DOMException('Blocked', 'SecurityError');
        },
      });
  });
  await reserve(page, await findFreeSeats(request, 'Balcony', 'D', 1));
  await nameField(page).fill('Marina Synthetic');
  await pay(page).click();
  await expect(page.getByRole('heading', { name: 'The seat is yours' })).toBeVisible();
});

test('does not offer to pay again after going back', async ({ page, request }) => {
  const seats = await findFreeSeats(request, 'Balcony', 'E', 1);
  await reserve(page, seats);
  await nameField(page).fill('Marina Synthetic');
  await pay(page).click();
  await expect(page.getByRole('heading', { name: 'The seat is yours' })).toBeVisible();
  await page.goBack();
  await expect(pay(page)).toHaveCount(0);
  await page.goto('/orders');
  await expect(page.getByText('Paid', { exact: true })).toHaveCount(1);
});

test('explains that the reservation ended with the session', async ({ page, request }) => {
  await reserve(page, await findFreeSeats(request, 'Balcony', 'E', 1));
  await page.context().clearCookies();
  await nameField(page).fill('Marina Synthetic');
  await pay(page).click();
  await expect(page.getByRole('heading', { name: 'The light went out' })).toBeVisible();
  await page.getByRole('link', { name: 'Choose seats' }).click();
  await expect(page.getByRole('heading', { name: 'Midnight Signal' })).toBeVisible();
});
