import { type Browser, test as base, expect, type Page } from '@playwright/test';
import type { NewEvent, OwnEvent, Room } from '@/lib/types';

export const USERNAME = 'demo';
export const PASSWORD = process.env.ORGANIZER_PASSWORD ?? 'open-the-stage-door';
const ROOM = 'Harbor Theater';
const WAIT_FOR_ATTEMPT = 13_000;

type Session = Awaited<ReturnType<Awaited<ReturnType<Browser['newContext']>>['storageState']>>;

// Each worker signs in once, because the site accepts only a few attempts per minute.
export const test = base.extend<{ organizer: Page }, { session: Session }>({
  session: [
    async ({ browser }, use) => {
      const context = await browser.newContext({ baseURL: base.info().project.use.baseURL });
      const signIn = () =>
        context.request.post('/api/v1/organizer/session', {
          data: { username: USERNAME, password: PASSWORD },
        });
      await expect
        .poll(async () => (await signIn()).status(), { intervals: [WAIT_FOR_ATTEMPT], timeout: 60_000 })
        .toBe(204);
      await use(await context.storageState());
      await context.close();
    },
    { scope: 'worker', timeout: 70_000 },
  ],
  organizer: async ({ browser, baseURL, session }, use) => {
    const context = await browser.newContext({ baseURL, storageState: session });
    await use(await context.newPage());
    await context.close();
  },
});

// Shows in one room keep 4 hours of distance, so each test takes its own day.
export const freeDay = () => {
  const days = 30 + Math.floor(Math.random() * 690);
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
};

export async function publish(page: Page, wanted: Partial<NewEvent> = {}): Promise<OwnEvent> {
  const rooms: Room[] = await (await page.request.get('/api/v1/organizer/rooms')).json();
  const room = rooms.find(({ name }) => name === ROOM);
  if (!room) throw new Error(`No room called ${ROOM}`);
  const response = await page.request.put(`/api/v1/organizer/events/${crypto.randomUUID()}`, {
    data: {
      roomId: room.id,
      name: 'Synthetic Show',
      artwork: 'moons',
      admissionLimit: null,
      salesOpenAt: null,
      startsAt: `${freeDay()}T21:00`,
      prices: room.areas.map(({ area }) => ({ area, fullPriceCents: 10_000 })),
      ...wanted,
    },
  });
  expect(response.status(), await response.text()).toBe(201);
  return response.json();
}

export async function waitForSale(page: Page, id: string) {
  await expect
    .poll(async () => (await (await page.request.get(`/api/v1/events/${id}`)).json()).status, {
      timeout: 15_000,
    })
    .toBe('on_sale');
}

export const inTwoDays = () => `${new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10)}T10:00`;
