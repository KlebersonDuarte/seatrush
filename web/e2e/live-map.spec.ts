import { expect, test } from '@playwright/test';
import {
  askFor,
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
  await expect(page.getByRole('button', { name: 'Choose 1 more' })).toBeDisabled();
  for (const seat of kept) await expect(seatOf(page, seat)).toHaveAttribute('data-state', 'mine');
  await askFor(page, kept.length);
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
  await askFor(page, 1);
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

test('never holds more seats than the number of people', async ({ page, request }) => {
  const mine = page.locator('[data-state="mine"]');
  const [first] = await findFreeSeats(request, 'Floor', 'K', 6);
  const [elsewhere] = await findFreeSeats(request, 'Floor', 'L', 2);
  if (!first || !elsewhere) throw new Error('No seats');
  await openMap(page);
  await expect(page.getByRole('button', { name: 'Choose 1 seat' })).toBeDisabled();

  await seatOf(page, first).click();
  await expect(mine).toHaveCount(1);
  await seatOf(page, elsewhere).click();
  await expect(mine).toHaveCount(1);
  await expect(seatOf(page, elsewhere)).toHaveAttribute('data-state', 'mine');

  await askFor(page, 6);
  await seatOf(page, first).click();
  await expect(reserveButton(page)).toHaveText('Reserve 6 seats');
  await expect(mine).toHaveCount(6);
  await askFor(page, 2);
  await expect(mine).toHaveCount(2);
  await seatOf(page, first).click();
  await expect(mine).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Choose 1 more' })).toBeDisabled();
  await seatOf(page, elsewhere).click();
  await expect(mine).toHaveCount(2);
  await expect(reserveButton(page)).toHaveText('Reserve 2 seats');
});

test('explains a seat that someone else is choosing', async ({ page, request }) => {
  const [taken] = await findFreeSeats(request, 'Floor', 'L', 1);
  if (!taken) throw new Error('No seats');
  const other = await OtherBuyer.enter(request);
  await other.take([taken]);
  await openMap(page);
  await seatOf(page, taken).click({ force: true });
  await expect(page.getByText('still deciding')).toBeVisible();
  await expect(page.locator('[data-state="mine"]')).toHaveCount(0);
  await other.release();
});

test('finds the best seats together', async ({ page }) => {
  await openMap(page);
  await askFor(page, 4);
  await page.getByRole('combobox', { name: 'Where in the room' }).selectOption('Balcony');
  await page.getByRole('button', { name: 'Find the best 4 seats' }).click();
  await expect(page.getByText(/Best seats found: Balcony/)).toBeAttached();
  await expect(page.locator('[data-state="mine"]')).toHaveCount(4);
  await expect(reserveButton(page)).toHaveText('Reserve 4 seats');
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
  await expect(page.getByText('The waiting room opens in')).toBeVisible();
  await expect(page.getByText('gets a place by a draw')).toBeVisible();
  await page.locator('[data-seat]').last().click();
  await expect(page.locator('[data-state="mine"]')).toHaveCount(0);
  await expect(reserveButton(page)).toHaveCount(0);
});
