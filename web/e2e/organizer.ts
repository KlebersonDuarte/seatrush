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

// Shows in one room keep 4 hours of distance, so each test takes a free day and each worker has its own days.
export async function freeDay(page: Page) {
  const events: OwnEvent[] = await (await page.request.get('/api/v1/organizer/events')).json();
  const taken = new Set(events.map(({ startsAt }) => dayOf(new Date(startsAt).getTime() - SAO_PAULO)));
  const days = Array.from({ length: 345 }, (_, index) =>
    dayOf(Date.now() + (30 + index * 2 + (base.info().parallelIndex % 2)) * DAY),
  ).filter((day) => !taken.has(day));
  return days[Math.floor(Math.random() * days.length)] as string;
}

const DAY = 86_400_000;
const SAO_PAULO = 3 * 3_600_000;
const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);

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
      startsAt: `${await freeDay(page)}T21:00`,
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

export const inTwoDays = () => `${dayOf(Date.now() + 2 * DAY)}T10:00`;
