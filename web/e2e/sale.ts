import { randomUUID } from 'node:crypto';
import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import type { MapSeat } from '@/lib/types';

export const ON_SALE = '0e000000-0000-4000-8000-000000000001';
export const SCHEDULED = '0e000000-0000-4000-8000-000000000002';
export const ONE_AT_A_TIME = '0e000000-0000-4000-8000-0000000000bb';
export const TWO_TABS = '0e000000-0000-4000-8000-0000000000cc';
export const OPENS_TODAY = '0e000000-0000-4000-8000-0000000000dd';

export const seatOf = (page: Page, seat: MapSeat) => page.locator(`[data-seat="${seat.id}"]`);
export const reserveButton = (page: Page) => page.getByRole('button', { name: /^Reserve \d/ });

export async function findFreeSeats(request: APIRequestContext, area: string, row: string, count: number) {
  const seats: MapSeat[] = await (await request.get(`/api/v1/events/${ON_SALE}/seats`)).json();
  const { parallelIndex, config } = test.info();
  const inRow = seats.filter((seat) => seat.area === area && seat.row === row);
  const share = Math.floor(inRow.length / config.workers);
  const own = inRow.slice(parallelIndex * share, (parallelIndex + 1) * share);
  const together = own
    .map((_, start) => own.slice(start, start + count))
    .find((group) => group.length === count && group.every(({ status }) => status === 'available'));
  expect(together, `${count} free seats together in ${area} ${row}`).toBeDefined();
  return together ?? [];
}

export async function openMap(page: Page, eventId = ON_SALE) {
  const live = page.waitForEvent('websocket');
  await page.goto(`/events/${eventId}`);
  await (await live).waitForEvent('framereceived');
  await expect(page.getByText('Checking if there is a line')).toBeHidden();
}

export const askFor = (page: Page, people: number) =>
  page.getByRole('radio', { name: String(people), exact: true }).check();

export async function choose(page: Page, seats: MapSeat[]) {
  const [first] = seats;
  if (!first) throw new Error('No seats');
  await askFor(page, seats.length);
  await seatOf(page, first).click();
  for (const seat of seats) await expect(seatOf(page, seat)).toHaveAttribute('data-state', 'mine');
}

export async function reserve(page: Page, seats: MapSeat[]) {
  await openMap(page);
  await choose(page, seats);
  await reserveButton(page).click();
  await expect(page.getByRole('heading', { name: 'Pay for your seats' })).toBeVisible();
}

export const payButton = (page: Page) => page.getByRole('button', { name: /^Pay R\$/ });

export async function pay(page: Page, scenario?: string) {
  await page.getByRole('textbox', { name: /Name on the tickets/ }).fill('Marina Synthetic');
  if (scenario) await page.getByRole('radio', { name: scenario }).check();
  await payButton(page).click();
}

export const comeBack = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('online')));

export class OtherBuyer {
  private isInside = false;

  private constructor(
    private readonly request: APIRequestContext,
    private cookie: string,
  ) {}

  static async enter(request: APIRequestContext) {
    const response = await request.post('/api/v1/buyer-session');
    return new OtherBuyer(request, response.headers()['set-cookie']?.split(';')[0] ?? '');
  }

  async goThroughLine(eventId = ON_SALE) {
    const line = `/api/v1/events/${eventId}/line`;
    const headers = { Cookie: this.cookie };
    expect((await (await this.request.post(line, { headers })).json()).phase).toMatch(/called|inside/);
    const entry = await this.request.post(`${line}/entry`, { headers });
    expect(entry.status()).toBe(200);
    this.cookie += `; ${entry.headers()['set-cookie']?.split(';')[0]}`;
    this.isInside = true;
  }

  async leaveLine(eventId = ON_SALE) {
    await this.request.delete(`/api/v1/events/${eventId}/line`, { headers: { Cookie: this.cookie } });
  }

  async take(seats: MapSeat[], eventId = ON_SALE) {
    if (!this.isInside) await this.goThroughLine(eventId);
    const response = await this.request.post(`/api/v1/events/${eventId}/reservation`, {
      headers: { Cookie: this.cookie },
      data: { seats: seats.map(({ id }) => ({ seatId: id, priceType: 'full' })) },
    });
    expect(response.status()).toBe(201);
  }

  async release() {
    await this.request.delete(`/api/v1/events/${ON_SALE}/reservation`, { headers: { Cookie: this.cookie } });
  }

  async pay(eventId = ON_SALE) {
    await this.request.post(`/api/v1/events/${eventId}/reservation/payment`, {
      headers: { Cookie: this.cookie, 'Idempotency-Key': randomUUID() },
      data: { buyerName: 'Ana Synthetic', scenario: 'approve' },
    });
  }
}
