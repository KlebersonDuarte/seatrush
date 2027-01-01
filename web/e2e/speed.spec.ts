import { expect, test } from '@playwright/test';
import { findFreeSeats, OtherBuyer, openMap } from './sale';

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
