import { randomUUID } from 'node:crypto';
import { expect, type Page, type Route, test } from '@playwright/test';
import { pretendLine } from './line';
import {
  askFor,
  choose,
  comeBack,
  findFreeSeats,
  ON_SALE,
  OPENS_TODAY,
  OtherBuyer,
  openMap,
  pay,
  reserve,
  SCHEDULED,
  seatOf,
  TWO_TABS,
} from './sale';

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const reservation = `/api/v1/events/${ON_SALE}/reservation`;

async function loseThePaymentAnswer(page: Page) {
  await page.route('**/reservation/payment', async (route) => {
    await route.fetch();
    await route.abort();
  });
  await pay(page);
  await expect(page.getByText('The box office did not answer')).toBeVisible();
  await expect
    .poll(async () => (await page.request.get(reservation)).status(), { timeout: 20_000 })
    .toBe(404);
}

test('finds the tickets after the answer of the payment was lost', async ({ page, request }) => {
  await reserve(page, await findFreeSeats(request, 'Balcony', 'A', 1));
  await loseThePaymentAnswer(page);
  await comeBack(page);
  await expect(heading(page)).toHaveText('The seat is yours');
});

test('finds the tickets after a lost answer and a reload', async ({ page, request }) => {
  await reserve(page, await findFreeSeats(request, 'Balcony', 'A', 1));
  await loseThePaymentAnswer(page);
  await page.reload();
  await expect(heading(page)).toHaveText('Your tickets are ready');
  await page.getByRole('link', { name: 'See my tickets' }).click();
  await expect(page.getByText('Paid', { exact: true })).toHaveCount(1);
});

test('never says that seats bought in another tab are free', async ({ page, request }) => {
  const seats = await findFreeSeats(request, 'Floor', 'J', 1);
  await reserve(page, seats);
  await openMap(page);
  await expect(page.getByRole('heading', { name: '1 seat reserved for you' })).toBeVisible();
  await page.request.post(`${reservation}/payment`, {
    headers: { 'Idempotency-Key': randomUUID() },
    data: { buyerName: 'Marina Synthetic', scenario: 'approve' },
  });
  await expect
    .poll(async () => (await page.request.get(reservation)).status(), { timeout: 20_000 })
    .toBe(404);
  await comeBack(page);
  await expect(page.getByText('the seats are yours. See them in My tickets')).toBeVisible();
  await expect(page.getByText('free for everyone')).toHaveCount(0);
});

test('sends a new payment when the decline was never seen', async ({ page, request }) => {
  await reserve(page, await findFreeSeats(request, 'Floor', 'F', 1));
  const keys: (string | undefined)[] = [];
  page.on('request', (sent) => {
    if (sent.url().endsWith('/payment')) keys.push(sent.headers()['idempotency-key']);
  });
  await page.route('**/api/v1/orders/*', (route) => route.abort());
  await pay(page, 'Decline');
  await expect(page).toHaveURL(/\/orders\//);
  await expect.poll(async () => (await (await page.request.get(reservation)).json()).status).toBe('reserved');
  await page.goto(`/events/${ON_SALE}/checkout`);
  await page.unroute('**/api/v1/orders/*');
  await pay(page);
  await expect(heading(page)).toHaveText('The seat is yours');
  expect(new Set(keys).size).toBe(2);
});

test('keeps the number of people and the view of the map after coming back', async ({ page, request }) => {
  const seats = await findFreeSeats(request, 'Floor', 'G', 3);
  const [removed] = seats;
  if (!removed) throw new Error('No seats');
  await openMap(page);
  await choose(page, seats);
  await seatOf(page, removed).click();
  await expect(page.getByRole('button', { name: 'Choose 1 more' })).toBeVisible();
  const frame = page.locator('.hall');
  await frame.evaluate((element) => element.scrollTo(0, 0));
  const refreshed = page.waitForResponse((response) => response.url().includes('_rsc'));
  await comeBack(page);
  await (await refreshed).finished();
  await page.waitForTimeout(500);
  await expect(page.getByRole('radio', { name: '3', exact: true })).toBeChecked();
  expect(await frame.evaluate((element) => element.scrollTop)).toBe(0);
});

test('keeps the page when the person comes back without connection', async ({ page, request }) => {
  await openMap(page);
  await choose(page, await findFreeSeats(request, 'Floor', 'G', 1));
  await page.context().setOffline(true);
  await comeBack(page);
  await page.waitForTimeout(1_500);
  await expect(heading(page)).toHaveText('Midnight Signal');
  await expect(page.locator('[data-state="mine"]')).toHaveCount(1);
  await page.context().setOffline(false);
});

test('counts the time that passed in another page', async ({ page }) => {
  const seconds = async () => {
    const [minutes, rest] = ((await page.getByRole('timer').textContent()) ?? '').split(':').map(Number);
    return (minutes ?? 0) * 60 + (rest ?? 0);
  };
  await page.goto(`/events/${OPENS_TODAY}`);
  await expect(page.getByRole('timer')).toHaveText(/^\d+:\d\d$/);
  const before = await seconds();
  await page.getByRole('link', { name: 'My tickets' }).click();
  await expect(heading(page)).toHaveText('My tickets');
  await page.waitForTimeout(4_000);
  await page.goBack();
  await expect(page.getByRole('timer')).toBeVisible();
  expect(await seconds()).toBeLessThanOrEqual(before - 4);
});

test('explains a failure before the sale opens and takes the message away when it passes', async ({
  page,
}) => {
  await page.route('**/line', (route) => route.fulfill({ status: 502, body: 'Bad gateway' }));
  await page.goto(`/events/${SCHEDULED}`);
  const failure = page.getByText('The box office is not answering now');
  await expect(failure).toBeVisible();
  await page.unroute('**/line');
  await expect(page.getByText('The waiting room opens in')).toBeVisible();
  await expect(failure).toBeHidden();
});

test('waits for the connection when the sale opens without it', async ({ page }) => {
  await page.clock.install();
  await openMap(page, OPENS_TODAY);
  await expect(page.getByRole('timer')).toHaveText(/^\d+:\d\d$/);
  let refreshes = 0;
  page.on('request', (sent) => {
    if (sent.url().includes('_rsc') && !sent.headers()['next-router-prefetch']) refreshes++;
  });
  await page.route('**/*', (route) => route.abort());
  const attempts = () => page.waitForRequest('**/reservation');
  const first = attempts();
  await page.clock.fastForward('51:00');
  await first;
  await attempts();
  expect(refreshes).toBe(0);
  await expect(heading(page)).toHaveText('Opens Today');
  await page.unroute('**/*');
  await expect.poll(() => refreshes).toBeGreaterThan(0);
});

// The answer right after the end is lost, so a page that asks only once would stay at zero.
async function endSoonWithoutAnswer(page: Page) {
  const end = Date.now() + 8_000;
  let isLost = true;
  await page.route('**/reservation', async (route) => {
    const secondsLeft = (end - Date.now()) / 1000;
    if (secondsLeft > 0) {
      const response = await route.fetch();
      return route.fulfill({ response, json: { ...(await response.json()), secondsLeft } });
    }
    if (!isLost)
      return route.fulfill({ status: 404, json: { code: 'not_found', detail: 'No reservation.' } });
    isLost = false;
    return route.fulfill({ status: 502, body: 'Bad gateway' });
  });
}

test('tells that the time ended on the page of the payment', async ({ page, request }) => {
  await reserve(page, await findFreeSeats(request, 'Floor', 'J', 1));
  await endSoonWithoutAnswer(page);
  await page.reload();
  await expect(heading(page)).toHaveText('Pay for your seats');
  await expect(heading(page)).toHaveText('The light went out', { timeout: 15_000 });
});

test('takes the failure away when the payment page opens at the second attempt', async ({
  page,
  request,
}) => {
  await reserve(page, await findFreeSeats(request, 'Floor', 'F', 1));
  await page.route('**/reservation', (route) => route.fulfill({ status: 502, body: 'Bad gateway' }));
  await page.reload();
  const failure = page.getByText('The box office is not answering now');
  await expect(failure).toBeVisible();
  await page.unroute('**/reservation');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(heading(page)).toHaveText('Pay for your seats');
  await expect(failure).toBeHidden();
});

test('tells that the time ended on the page of the order', async ({ page, request }) => {
  await reserve(page, await findFreeSeats(request, 'Floor', 'J', 1));
  const { id } = await (await page.request.get(reservation)).json();
  const end = Date.now() + 6_000;
  let isLost = true;
  await page.route('**/api/v1/orders/*', async (route) => {
    const secondsLeft = (end - Date.now()) / 1000;
    if (secondsLeft <= 0 && isLost) {
      isLost = false;
      return route.fulfill({ status: 502, body: 'Bad gateway' });
    }
    const response = await route.fetch();
    const order = await response.json();
    await route.fulfill({
      response,
      json: secondsLeft > 0 ? { ...order, secondsLeft } : { ...order, status: 'expired', secondsLeft: 0 },
    });
  });
  await page.goto(`/orders/${id}`);
  await expect(heading(page)).toHaveText('Your seats are waiting');
  await expect(page.getByText('The seats are on sale again')).toBeVisible({ timeout: 15_000 });
});

test('explains that the time ended on the page of the event', async ({ page, request }) => {
  await reserve(page, await findFreeSeats(request, 'Floor', 'J', 1));
  await endSoonWithoutAnswer(page);
  await openMap(page);
  await expect(page.getByRole('heading', { name: '1 seat reserved for you' })).toBeVisible();
  await expect(page.getByText('The time ended and your seats are free')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('How many people are going?')).toBeVisible();
});

test('leaving the line in one tab leaves it in the other', async ({ page, request }) => {
  const inside = await OtherBuyer.enter(request);
  await inside.goThroughLine(TWO_TABS);
  try {
    await page.goto(`/events/${TWO_TABS}`);
    await expect(heading(page)).toHaveText('You are next');
    const tab = await page.context().newPage();
    await tab.goto(`/events/${TWO_TABS}`);
    await expect(heading(tab)).toHaveText('You are next');

    await tab.getByRole('button', { name: 'Leave the line' }).click();
    await expect(heading(page)).toHaveText('You left the line');
    await page.waitForTimeout(1_500);
    expect((await (await page.request.get(`/api/v1/events/${TWO_TABS}/line`)).json()).phase).toBe('none');

    await page.getByRole('button', { name: 'Enter the line again' }).click();
    await expect(heading(page)).toHaveText('You are next');
    await page.getByRole('button', { name: 'Leave the line' }).click();
    await expect(page).toHaveURL(/\/$/);
  } finally {
    await page.request.delete(`/api/v1/events/${TWO_TABS}/line`);
    await inside.leaveLine(TWO_TABS);
  }
});

test('never enters the line again while it is leaving', async ({ page }) => {
  const line = await pretendLine(page, { position: 8, people: 20 });
  await page.goto(`/events/${ON_SALE}`);
  await expect(heading(page)).toHaveText('7people ahead of you');
  await page.route(/\/\?_rsc=/, async (route) => {
    await page.waitForTimeout(2_500);
    await route.continue();
  });
  let entries = 0;
  page.on('request', (sent) => {
    if (sent.method() === 'POST' && sent.url().endsWith('/line')) entries++;
  });
  const left = page.waitForRequest((sent) => sent.method() === 'DELETE');
  await page.getByRole('button', { name: 'Leave the line' }).click();
  await left;
  await line.show({ phase: 'none', position: 0, people: 0 });
  await expect(page).toHaveURL(/\/$/);
  expect(entries).toBe(0);
});

test('takes the failure away when the line answers at the second attempt', async ({ page }) => {
  await pretendLine(page, { position: 8, people: 20 });
  const fail = (route: Route) => route.fulfill({ status: 502, body: 'Bad gateway' });
  await page.route('**/line', fail);
  await page.goto(`/events/${ON_SALE}`);
  const failure = page.getByText('The box office is not answering now');
  await expect(failure).toBeVisible();
  await page.unroute('**/line', fail);
  await expect(heading(page)).toHaveText('7people ahead of you');
  await expect(failure).toBeHidden();
});

test('the clock of the waiting room never goes back when the line pauses', async ({ page }) => {
  const line = await pretendLine(page, { phase: 'early', people: 20, secondsLeft: 100 });
  const seconds = async () => {
    const [minutes, rest] = ((await page.getByRole('timer').textContent()) ?? '').split(':').map(Number);
    return (minutes ?? 0) * 60 + (rest ?? 0);
  };
  await page.goto(`/events/${ON_SALE}`);
  await expect.poll(seconds, { timeout: 15_000 }).toBeLessThan(97);
  const before = await seconds();
  await line.show({ phase: 'none', position: 0, people: 0, paused: true });
  await expect(page.getByText('The line is paused for a moment')).toBeVisible();
  expect(await seconds()).toBeLessThanOrEqual(before);
});

test('keeps the last place on the screen when a new connection finds the line paused', async ({ page }) => {
  const line = await pretendLine(page, { position: 8, people: 20 });
  await page.goto(`/events/${ON_SALE}`);
  await expect(heading(page)).toHaveText('7people ahead of you');
  await line.show({ phase: 'none', position: 0, people: 0, paused: true });
  await expect(page.getByText('The line is paused for a moment')).toBeVisible();
  await expect(heading(page)).toHaveText('7people ahead of you');
});

test('says that the sound needs one touch', async ({ page }) => {
  // Playwright itself counts as a touch, so the page starts as a browser that nobody touched yet.
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'userActivation', { value: { hasBeenActive: false } }),
  );
  await pretendLine(page, { position: 8, people: 20 });
  await page.goto(`/events/${ON_SALE}`);
  const hint = page.getByText('Tap this page once');
  await expect(hint).toBeVisible();
  await heading(page).click();
  await expect(hint).toBeHidden();
});

test('announces the result and keeps the order open after the cookie ends', async ({ page, request }) => {
  await reserve(page, await findFreeSeats(request, 'Floor', 'F', 1));
  let isWaiting = true;
  await page.route('**/api/v1/orders/*', async (route) => {
    const response = await route.fetch();
    const order = await response.json();
    await route.fulfill({
      response,
      json: isWaiting ? { ...order, status: 'paying', paymentStatus: 'requested' } : order,
    });
  });
  await pay(page);
  const announced = page.locator('[aria-live]', { hasText: 'Waiting for the bank' });
  await expect(announced).toHaveCount(1);
  const region = await announced.elementHandle();
  isWaiting = false;
  await expect(heading(page)).toHaveText('The seat is yours');
  expect(await region?.evaluate((element) => element.isConnected && element.textContent)).toContain(
    'The seat is yours',
  );
  await expect(page.getByText('Bought on')).toBeVisible();

  await page.unroute('**/api/v1/orders/*');
  await page.context().clearCookies();
  await comeBack(page);
  await page.waitForTimeout(1_000);
  await expect(heading(page)).toHaveText('The seat is yours');
  await page.getByRole('button', { name: 'Cancel order' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel order' }).click();
  await expect(heading(page)).toHaveText('Order cancelled');
});

test('adds people without losing who was already placed', async ({ page, request }) => {
  await openMap(page);
  const seats = await findFreeSeats(request, 'Floor', 'G', 1);
  const [first] = seats;
  if (!first) throw new Error('No seats');
  await choose(page, seats);
  await askFor(page, 2);
  const refreshed = page.waitForResponse((response) => response.url().includes('_rsc'));
  await comeBack(page);
  await (await refreshed).finished();
  await page.waitForTimeout(500);
  await expect(seatOf(page, first)).toHaveAttribute('data-state', 'mine');
  await expect(page.locator('[data-state="mine"]')).toHaveCount(2);
  await expect(page.getByRole('radio', { name: '2', exact: true })).toBeChecked();
});
