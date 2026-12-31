import { randomUUID } from 'node:crypto';
import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import type { MapSeat } from '@/lib/types';

export const ON_SALE = '0e000000-0000-4000-8000-000000000001';
export const SCHEDULED = '0e000000-0000-4000-8000-000000000002';

export const seatOf = (page: Page, seat: MapSeat) => page.locator(`[data-seat="${seat.id}"]`);
export const reserveButton = (page: Page) => page.getByRole('button', { name: /^Reserve \d/ });

export async function findFreeSeats(request: APIRequestContext, area: string, row: string, count: number) {
  const seats: MapSeat[] = await (await request.get(`/api/v1/events/${ON_SALE}/seats`)).json();
  const { parallelIndex, config } = test.info();
  const inRow = seats.filter((seat) => seat.area === area && seat.row === row);
  const share = Math.floor(inRow.length / config.workers);
  const free = inRow
    .slice(parallelIndex * share, (parallelIndex + 1) * share)
    .filter(({ status }) => status === 'available');
  expect(free.length, `free seats in ${area} ${row}`).toBeGreaterThanOrEqual(count);
  return free.slice(0, count);
}

export async function openMap(page: Page, eventId = ON_SALE) {
  const live = page.waitForEvent('websocket');
  await page.goto(`/events/${eventId}`);
  await (await live).waitForEvent('framereceived');
}

export async function choose(page: Page, seats: MapSeat[]) {
  for (const seat of seats) {
    await seatOf(page, seat).click();
    await expect(seatOf(page, seat)).toHaveAttribute('data-state', 'mine');
  }
}

export async function reserve(page: Page, seats: MapSeat[]) {
  await openMap(page);
  await choose(page, seats);
  await reserveButton(page).click();
  await expect(page.getByRole('heading', { name: 'Pay for your seats' })).toBeVisible();
}

export class OtherBuyer {
  private constructor(
    private readonly request: APIRequestContext,
    private readonly cookie: string,
  ) {}

  static async enter(request: APIRequestContext) {
    const response = await request.post('/api/v1/buyer-session');
    return new OtherBuyer(request, response.headers()['set-cookie']?.split(';')[0] ?? '');
  }

  async take(seats: MapSeat[]) {
    const response = await this.request.post(`/api/v1/events/${ON_SALE}/reservation`, {
      headers: { Cookie: this.cookie },
      data: { seats: seats.map(({ id }) => ({ seatId: id, priceType: 'full' })) },
    });
    expect(response.status()).toBe(201);
  }

  async release() {
    await this.request.delete(`/api/v1/events/${ON_SALE}/reservation`, { headers: { Cookie: this.cookie } });
  }

  async pay() {
    await this.request.post(`/api/v1/events/${ON_SALE}/reservation/payment`, {
      headers: { Cookie: this.cookie, 'Idempotency-Key': randomUUID() },
      data: { buyerName: 'Ana Synthetic', scenario: 'approve' },
    });
  }
}
