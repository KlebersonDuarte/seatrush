import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, type Page } from '@playwright/test';
import type { MapSeat } from '@/lib/types';
import { freeDay, inTwoDays, PASSWORD, publish, test, USERNAME, waitForSale } from './organizer';
import { expectAccessible, findBrokenWords, findOverflow, SIZES } from './quality';
import { OtherBuyer } from './sale';

const LONG_NAME = 'The Extraordinary Travelling Orchestra of Sao Jose dos Pinhais and Its 99 Singers';
const softly = expect.configure({ soft: true });
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const control = (page: Page) => page.getByRole('region', { name: 'Sale control' });

test('asks who is there, explains a mistake and returns to the page that was asked for', async ({ page }) => {
  await page.goto('/organizer/new');
  await expect(page).toHaveURL('/organizer/sign-in?next=%2Forganizer%2Fnew');
  await button(page, 'Sign in').click();
  await expect(page.getByText('Type your user name and your password.')).toBeVisible();
  await page.getByLabel('User name').fill('nobody-here');
  await page.getByLabel('Password', { exact: true }).fill('not the password');
  await button(page, 'Sign in').click();
  await expect(page.getByText('The user name or the password is wrong.')).toBeVisible();
  await expect(page.getByLabel('Password', { exact: true })).toBeFocused();

  await page.getByLabel('User name').fill(USERNAME);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.keyboard.press('Enter');
  await expect(heading(page)).toHaveText('Publish a new event');

  const panel = await page.context().newPage();
  const { id } = await publish(page, { salesOpenAt: inTwoDays() });
  await panel.goto(`/organizer/events/${id}`);
  await expect(control(panel)).toContainText('Not open yet');
  await button(page, 'Sign out').click();
  await expect(heading(page)).toHaveText('Stage door');
  await expect(panel).toHaveURL(`/organizer/sign-in?next=${encodeURIComponent(`/organizer/events/${id}`)}`);
});

test('never sends anyone to another site after the sign-in', async ({ page, organizer }) => {
  for (const next of ['https://example.com', '//example.com', '/organizer/../orders']) {
    await page.goto(`/organizer/sign-in?next=${encodeURIComponent(next)}`);
    await page.route('**/api/v1/organizer/session', (route) => route.fulfill({ status: 204 }));
    await page.context().addCookies(await organizer.context().cookies());
    await page.getByLabel('User name').fill(USERNAME);
    await page.getByLabel('Password', { exact: true }).fill('any text');
    await button(page, 'Sign in').click();
    await expect(heading(page)).toHaveText('Your events');
    await expect(page).toHaveURL('/organizer');
    await page.context().clearCookies();
  }
});

test('runs a whole sale: publishes, follows, pauses and lets people in again', async ({
  organizer,
  page,
  request,
}) => {
  await organizer.goto('/organizer');
  await organizer.getByRole('link', { name: 'Publish a new event' }).click();
  await organizer.getByLabel('Name of the show').fill('Synthetic Sale');
  await organizer.getByText('Pink moons').click();
  await organizer.getByText('Harbor Theater').first().click();
  await organizer.getByLabel('The show starts').fill(`${await freeDay(organizer)}T20:30`);
  await organizer.getByLabel('Open the sale right after publishing').check();
  await expect(organizer.getByLabel('The sale opens')).toHaveCount(0);
  await organizer.getByLabel('Full price for Floor').fill('240,50');
  await expect(organizer.getByText('Half price: R$120.25')).toBeVisible();
  await organizer.getByLabel('Full price for Mezzanine').fill('180');
  await organizer.getByLabel('Full price for Balcony').fill('90');
  await organizer.getByLabel('People choosing seats at the same time').fill('1');
  await button(organizer, 'Publish event').dblclick();

  await expect(heading(organizer)).toHaveText('Synthetic Sale');
  const id = organizer.url().split('/').at(-1) ?? '';
  await expect(control(organizer)).toContainText('On sale', { timeout: 15_000 });

  const seats: MapSeat[] = await (await request.get(`/api/v1/events/${id}/seats`)).json();
  const buyer = await OtherBuyer.enter(request);
  await buyer.take(seats.filter(({ area }) => area === 'Floor').slice(0, 2), id);
  await expect(organizer.getByText('0 full, 0 half, 0 senior, 2 deciding')).toBeVisible();
  await buyer.pay(id);
  await expect(organizer.getByText('from 2 tickets of 1,000')).toBeVisible({ timeout: 15_000 });
  await expect(organizer.getByText('R$481', { exact: true })).toBeVisible();
  await expect(organizer.getByText('2 tickets in 60 minutes.')).toBeVisible();

  await button(organizer, 'Pause the entry').focus();
  await organizer.keyboard.press('Enter');
  await expect(control(organizer)).toContainText('Entry paused');
  await buyer.leaveLine(id);
  await page.goto(`/events/${id}`);
  await expect(page.getByText('The organizer paused the entry for a moment.')).toBeVisible();
  await expect(organizer.locator('dl')).toContainText('In line1');

  await button(organizer, 'Let people in again').click();
  await expect(control(organizer)).toContainText('On sale');
  await expect(heading(page)).toHaveText('It is your turn');
});

test('pauses a sale without a line, and the buyer keeps the choices', async ({ organizer, page }) => {
  const { id } = await publish(organizer);
  await waitForSale(organizer, id);
  await organizer.goto(`/organizer/events/${id}`);
  await page.goto(`/events/${id}`);
  await page.locator('[data-state="free"]').first().click();
  const reserve = page.getByRole('button', { name: /^Reserve/ });
  await expect(reserve).toBeEnabled();

  await button(organizer, 'Pause the entry').click();
  await expect(page.getByText('The organizer paused the sale for a moment.')).toBeVisible();
  await expect(reserve).toBeDisabled();
  await button(organizer, 'Let people in again').click();
  await expect(reserve).toBeEnabled();
  await expect(page.locator('[data-state="mine"]')).toHaveCount(1);
});

test('changes the opening and removes the event, and who waits is told', async ({ organizer, page }) => {
  const { id } = await publish(organizer, {
    admissionLimit: 5,
    salesOpenAt: inTwoDays(),
    startsAt: `${await freeDay(organizer)}T12:00`,
  });
  await organizer.goto(`/organizer/events/${id}`);
  await page.goto(`/events/${id}`);
  await expect(heading(page)).toBeVisible();

  await button(organizer, 'Change opening').click();
  const dialog = organizer.getByRole('dialog');
  await expect(dialog.getByLabel('Day and time in São Paulo')).toHaveValue(inTwoDays());
  await dialog.getByLabel('Day and time in São Paulo').fill('2020-01-01T10:00');
  await button(organizer, 'Save').click();
  await expect(organizer.getByText('That time has already passed.')).toBeVisible();
  await button(organizer, 'Change opening').click();
  await dialog.getByLabel('Day and time in São Paulo').fill(inTwoDays().replace('T10', 'T11'));
  await button(organizer, 'Save').click();
  await expect(control(organizer)).toContainText('11:00');
  await expect(page.getByText(/11:00/).first()).toBeVisible();

  await button(organizer, 'Remove event').click();
  await organizer.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await button(organizer, 'Remove event').click();
  await dialog.getByRole('button', { name: 'Remove event' }).click();
  await expect(organizer).toHaveURL('/organizer');
  await expect(heading(page)).toHaveText('This event left the program');
});

test('points to each mistake and never loses what was typed', async ({ organizer }) => {
  const busy = await publish(organizer, { name: 'First in the Room' });
  await organizer.goto('/organizer/new');
  await button(organizer, 'Publish event').click();
  await expect(organizer.getByText('Type the name of the show.')).toBeVisible();
  await expect(organizer.getByLabel('Name of the show')).toBeFocused();
  await organizer.getByLabel('Name of the show').fill('Kept After a Reload');
  await expect(organizer.getByText('Type the name of the show.')).toHaveCount(0);
  await organizer.getByText('Harbor Theater').first().click();
  await organizer.getByLabel('Full price for Floor').fill('1,000');
  await button(organizer, 'Publish event').click();
  await expect(organizer.getByText('Floor: Use only numbers, like 240 or 240.50.')).toBeVisible();
  await expect(organizer.getByLabel('Full price for Floor')).toBeFocused();

  await organizer.reload();
  await expect(organizer.getByLabel('Name of the show')).toHaveValue('Kept After a Reload');
  for (const area of ['Floor', 'Mezzanine', 'Balcony'])
    await organizer.getByLabel(`Full price for ${area}`).fill('100');
  const day = new Date(Date.parse(busy.startsAt) - 3 * 3_600_000).toISOString().slice(0, 10);
  await organizer.getByLabel('The show starts').fill(`${day}T22:00`);
  await button(organizer, 'Publish event').click();
  await expect(organizer.getByText('First in the Room uses this room near that time.')).toBeVisible();
  await expect(organizer.getByLabel('The show starts')).toBeFocused();
});

test('keeps the last numbers when the connection drops, and returns alone', async ({ organizer }) => {
  let isDown = false;
  await organizer.routeWebSocket('**/live/sales', (socket) => {
    if (isDown) return void socket.close();
    const server = socket.connectToServer();
    timers.push(() => {
      void server.close();
      void socket.close();
    });
  });
  const timers: (() => void)[] = [];
  const { id } = await publish(organizer, { salesOpenAt: inTwoDays() });
  await organizer.goto(`/organizer/events/${id}`);
  await expect(organizer.getByText('0 sold of 600')).toBeVisible();
  isDown = true;
  for (const drop of timers) drop();
  await expect(organizer.getByText('The connection dropped.')).toBeVisible();
  await expect(organizer.getByText('0 sold of 600')).toBeVisible();
  isDown = false;
  await expect(organizer.getByText('The connection dropped.')).toBeHidden();
});

test('the live panel refuses a page from another address of the same computer', async ({
  organizer,
  baseURL,
}) => {
  const { id } = await publish(organizer);
  const watch = async (from: string) => {
    await organizer.goto(from);
    return organizer.evaluate(
      ([address, event]) =>
        new Promise<string>((resolve) => {
          const end = String.fromCharCode(30);
          const socket = new WebSocket(`${address}/live/sales`);
          let heard = '';
          socket.onopen = () => {
            socket.send(`{"protocol":"json","version":1}${end}`);
            socket.send(`{"type":4,"invocationId":"1","target":"Watch","arguments":["${event}"]}${end}`);
          };
          socket.onmessage = ({ data }) => {
            heard += data;
            if (heard.includes('"invocationId"')) resolve(heard);
          };
          socket.onclose = () => resolve(heard);
        }),
      [String(baseURL).replace('http', 'ws'), id],
    );
  };
  const neighbor = createServer((_, response) => response.end('<!doctype html><p>Another page</p>'));
  await new Promise<void>((resolve) => neighbor.listen(0, 'localhost', resolve));
  try {
    const { port } = neighbor.address() as AddressInfo;
    expect(await watch('/privacy')).toContain('"report"');
    expect(await watch(`http://localhost:${port}/`)).not.toContain('"report"');
  } finally {
    neighbor.closeAllConnections();
    neighbor.close();
  }
});

test('says when the sign-out did not reach the box office', async ({ organizer }) => {
  await organizer.goto('/organizer');
  await organizer.route('**/organizer/session', (route) => route.abort());
  await organizer.getByRole('button', { name: 'Sign out' }).click();
  await expect(organizer.getByText('You may still be signed in')).toBeVisible();
  await expect(organizer.getByRole('button', { name: 'Sign out' })).toBeEnabled();
});

test('does not show the event of someone else or one that does not exist', async ({ organizer }) => {
  for (const id of ['abc', '0e000000-0000-4000-8000-0000000000ff', '0e000000-0000-4000-8000-0000000000bb']) {
    const response = await organizer.goto(`/organizer/events/${id}`);
    expect(response?.status(), id).toBe(404);
  }
});

test('fits every screen, with large text and a long name, and is accessible', async ({ organizer, page }) => {
  test.setTimeout(120_000);
  const open = await publish(organizer, { name: LONG_NAME.slice(0, 80), admissionLimit: 1_000 });
  const early = await publish(organizer, { name: LONG_NAME.slice(0, 80), salesOpenAt: inTwoDays() });
  await waitForSale(organizer, open.id);
  const panels = [open, early].map(({ id }) => `/organizer/events/${id}`);

  for (const [screen, paths] of [
    [page, ['/organizer/sign-in', '/', `/events/${early.id}`]],
    [organizer, ['/organizer', '/organizer/new', ...panels]],
  ] as const)
    for (const path of paths) {
      await screen.emulateMedia({ reducedMotion: 'reduce' });
      await screen.setViewportSize({ width: 1280, height: 800 });
      await screen.goto(path);
      if (panels.includes(path)) await screen.getByText('0 sold of 600').waitFor();
      await expectAccessible(screen, path);
      for (const text of [16, 32]) {
        await screen.addStyleTag({ content: `html { font-size: ${text}px }` });
        for (const [width, height] of SIZES) {
          await screen.setViewportSize({ width, height });
          const place = `${path} ${width} ${text}`;
          await softly.poll(() => findOverflow(screen), `overflow in ${place}`).toEqual([]);
          await softly.poll(() => findBrokenWords(screen), `broken words in ${place}`).toEqual([]);
        }
      }
    }
});
