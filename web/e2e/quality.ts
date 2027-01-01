import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

export const SIZES = [
  [320, 640],
  [768, 1024],
  [1024, 600],
  [1440, 900],
] as const;

// The styles of the new width only apply in the next frame.
export async function resize(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
}

export const findOverflow = (page: Page) =>
  page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const cut = [...document.querySelectorAll('main :not(svg, svg *), header *, footer *')].filter(
      (element) => {
        const box = element.getBoundingClientRect();
        if (box.width === 0 || element.closest('.sr-only') || element.closest('.fixed')) return false;
        return box.right > width + 1 || box.left < -1;
      },
    );
    return cut.map((element) => `${element.tagName} ${element.textContent?.slice(0, 40)}`);
  });

export const findBrokenWords = (page: Page) =>
  page.getByRole('heading').evaluateAll((headings) =>
    headings.flatMap((heading) => {
      const text = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT).nextNode() as Text | null;
      return [...(text?.data.matchAll(/\S+/g) ?? [])].flatMap((word) => {
        const range = document.createRange();
        range.setStart(text as Text, word.index);
        range.setEnd(text as Text, word.index + word[0].length);
        return range.getClientRects().length > 1 ? word[0] : [];
      });
    }),
  );

export async function expectAccessible(page: Page, name: string) {
  await page.evaluate(() => Promise.allSettled(document.getAnimations().map(({ finished }) => finished)));
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect
    .soft(
      violations.map(({ id, nodes }) => `${id}: ${nodes[0]?.html.slice(0, 160)}`),
      name,
    )
    .toEqual([]);
}
