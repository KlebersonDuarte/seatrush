import { expect, test } from '@playwright/test';
import {
  choose,
  findFreeSeats,
  ON_SALE,
  OtherBuyer,
  openMap,
  reserveButton,
  SCHEDULED,
  seatOf,
} from './sale';

test('shows changes from other people in less than a second', async ({ page, request }) => {
  const [seat] = await findFreeSeats(request, 'Floor', 'G', 1);
  if (!seat) throw new Error('No seats');
  await openMap(page);
  const other = await OtherBuyer.enter(request);
  const delays: number[] = [];
  for (let change = 0; change < 40; change++) {
    const expected = change % 2 === 0 ? 'held' : 'free';
    const seen = page.evaluate(
      ([id, state]) =>
        new Promise<number>((resolve) => {
          const element = document.querySelector(`[data-seat="${id}"]`) as Element;
          const observer = new MutationObserver(() => {
            if (element.getAttribute('data-state') !== state) return;
            observer.disconnect();
            resolve(Date.now());
          });
          observer.observe(element, { attributeFilter: ['data-state'] });
        }),
      [seat.id, expected] as const,
    );
    const start = Date.now();
    if (change % 2 === 0) await other.take([seat]);
    else await other.release();
    delays.push((await seen) - start);
  }
  const slowest = delays.toSorted((a, b) => a - b)[37] ?? Number.POSITIVE_INFINITY;
  test.info().annotations.push({ type: 'p95', description: `${slowest} ms` });
  expect(slowest).toBeLessThan(1000);
});

test('removes a chosen seat that someone else took and keeps the others', async ({ page, request }) => {
  const seats = await findFreeSeats(request, 'Floor', 'H', 3);
  const [taken, ...kept] = seats;
  if (!taken) throw new Error('No seats');
  await openMap(page);
  await choose(page, seats);
  const other = await OtherBuyer.enter(request);
  await other.take([taken]);
  await expect(page.getByText(`Someone was faster and took Floor H${taken.number}.`)).toBeVisible();
  await expect(reserveButton(page)).toHaveText(`Reserve ${kept.length} seats`);
  await other.release();
});

test('works without the live channel and says so', async ({ page, request }) => {
  const seats = await findFreeSeats(request, 'Floor', 'I', 2);
  const [taken] = seats;
  if (!taken) throw new Error('No seats');
  await page.routeWebSocket('**/live/rooms', (socket) => socket.close());
  await page.goto(`/events/${ON_SALE}`);
  await expect(page.getByText('Live updates paused')).toBeVisible();
  await choose(page, seats);
  await page.route('**/seats', (route) => route.abort());
  const other = await OtherBuyer.enter(request);
  await other.take([taken]);
  await reserveButton(page).click();
  await expect(page.getByText(`Someone was faster and took Floor I${taken.number}.`)).toBeVisible();
  await expect(reserveButton(page)).toHaveText('Reserve 1 seat');
  await other.release();
});

test('recovers the whole map after the connection drops', async ({ page, request }) => {
  const [seat] = await findFreeSeats(request, 'Floor', 'J', 1);
  if (!seat) throw new Error('No seats');
  const sockets: { close: () => Promise<void> }[] = [];
  await page.routeWebSocket('**/live/rooms', (socket) => {
    socket.connectToServer();
    sockets.push(socket);
  });
  await page.goto(`/events/${ON_SALE}`);
  await expect.poll(() => sockets.length).toBeGreaterThan(0);
  await expect(seatOf(page, seat)).toHaveAttribute('data-state', 'free');
  await sockets.at(-1)?.close();
  await expect(page.getByText('Live updates paused')).toBeVisible();
  const other = await OtherBuyer.enter(request);
  await other.take([seat]);
  await expect(seatOf(page, seat)).toHaveAttribute('data-state', 'held');
  await expect(page.getByText('Live updates paused')).toBeHidden();
  await other.release();
  await expect(seatOf(page, seat)).toHaveAttribute('data-state', 'free');
});

test('refuses the seventh seat and explains taken ones', async ({ page, request }) => {
  const seats = await findFreeSeats(request, 'Floor', 'K', 8);
  const [taken, seventh, ...six] = seats;
  if (!taken || !seventh) throw new Error('No seats');
  const other = await OtherBuyer.enter(request);
  await other.take([taken]);
  await openMap(page);
  await seatOf(page, taken).click({ force: true });
  await expect(page.getByText('still deciding')).toBeVisible();
  await choose(page, six);
  await seatOf(page, seventh).click();
  await expect(page.getByText('Each purchase has up to 6 seats')).toBeVisible();
  await expect(reserveButton(page)).toHaveText('Reserve 6 seats');
  await other.release();
});

test('finds the best seats together', async ({ page }) => {
  await openMap(page);
  await page.getByRole('combobox', { name: 'Seats' }).selectOption('4');
  await page.getByRole('combobox', { name: 'Area' }).selectOption('Balcony');
  await page.getByRole('button', { name: 'Find' }).click();
  await expect(page.getByText(/Best seats found: Balcony/)).toBeVisible();
  await expect(page.locator('[data-state="mine"]')).toHaveCount(4);
});

test('explains problems from the box office without losing the choices', async ({ page, request }) => {
  await openMap(page);
  await choose(page, await findFreeSeats(request, 'Floor', 'L', 1));
  const answers = [
    { status: 502, contentType: 'text/html', body: '<h1>Bad gateway</h1>' },
    { status: 401, json: { code: 'buyer_session_required', detail: 'Start a buyer session first.' } },
  ];
  await page.route('**/buyer-session', (route) => route.fulfill({ status: 204 }));
  await page.route('**/reservation', (route) =>
    route.request().method() === 'POST' ? route.fulfill(answers[0]) : route.continue(),
  );
  await reserveButton(page).click();
  await expect(page.getByText('The box office is not answering now')).toBeVisible();
  answers.shift();
  await reserveButton(page).click();
  await expect(page.getByText('Allow cookies for this site')).toBeVisible();
  await expect(reserveButton(page)).toHaveText('Reserve 1 seat');
});

test('lets people look around before the sale opens', async ({ page }) => {
  await openMap(page, SCHEDULED);
  await expect(page.getByText('The sale opens in')).toBeVisible();
  await page.locator('[data-seat]').last().click();
  await expect(page.locator('[data-state="mine"]')).toHaveCount(0);
  await expect(reserveButton(page)).toHaveCount(0);
});
