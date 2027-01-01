import type { Page, WebSocketRoute } from '@playwright/test';
import type { LinePlace } from '@/lib/types';

const END = '\x1e';

export const placeOf = (place: Partial<LinePlace>): LinePlace => ({
  phase: 'waiting',
  position: 1,
  people: 1,
  secondsLeft: 0,
  soldOut: false,
  paused: false,
  entryPaused: false,
  ...place,
});

export async function pretendLine(page: Page, first: Partial<LinePlace>) {
  let current = placeOf(first);
  let socket: WebSocketRoute | undefined;
  let stream = '';
  let start = () => {};
  const watching = new Promise<void>((resolve) => {
    start = resolve;
  });
  const send = (message: object) => socket?.send(JSON.stringify(message) + END);

  await page.route('**/api/v1/events/*/line', (route) => route.fulfill({ json: current }));
  await page.routeWebSocket('**/live/lines', (opened) => {
    socket = opened;
    opened.onMessage((text) => {
      for (const message of String(text)
        .split(END)
        .filter(Boolean)
        .map((part) => JSON.parse(part))) {
        if (message.protocol) opened.send(`{}${END}`);
        if (message.type !== 4) continue;
        stream = message.invocationId;
        send({ type: 2, invocationId: stream, item: current });
        start();
      }
    });
  });

  return {
    async show(place: Partial<LinePlace>) {
      await watching;
      current = placeOf(place);
      send({ type: 2, invocationId: stream, item: current });
    },
    async lose(next: Partial<LinePlace>) {
      await watching;
      send({ type: 2, invocationId: stream, item: placeOf({ phase: 'none' }) });
      current = placeOf(next);
    },
    async drop() {
      await watching;
      await socket?.close();
    },
  };
}
