import type { Artwork, NewEvent, Room } from './types';

export interface EventDraft {
  id: string;
  name: string;
  artwork: Artwork;
  roomId: string;
  startsAt: string;
  opensNow: boolean;
  salesOpenAt: string;
  prices: Record<string, string>;
  hasLine: boolean;
  admissionLimit: string;
}

export type DraftProblems = Partial<Record<keyof NewEvent, string>>;

const LOWEST_PRICE = 1_00;
const HIGHEST_PRICE = 10_000_00;
const MOST_INSIDE = 1_000;
const LONGEST_NAME = 80;

export function parsePrice(text: string): number | null {
  const match = /^(\d{1,7})(?:[.,](\d{1,2}))?$/.exec(text.trim());
  return match ? Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0')) : null;
}

export function checkPrice(text: string): string | null {
  if (text.trim() === '') return 'Type the full price.';
  const cents = parsePrice(text);
  if (cents === null) return 'Use only numbers, like 240 or 240.50.';
  return cents < LOWEST_PRICE || cents > HIGHEST_PRICE ? 'The full price goes from R$ 1 to R$ 10,000.' : null;
}

export function readDraft(draft: EventDraft, room: Room): { event: NewEvent; problems: DraftProblems } {
  const problems: DraftProblems = {};
  const name = draft.name.trim();
  if (name === '') problems.name = 'Type the name of the show.';
  if (name.length > LONGEST_NAME) problems.name = `Use up to ${LONGEST_NAME} characters.`;
  if (!draft.startsAt) problems.startsAt = 'Choose the day and time of the show.';
  if (!draft.opensNow && !draft.salesOpenAt) problems.salesOpenAt = 'Choose when the sale opens.';
  const limit = /^\d{1,4}$/.test(draft.admissionLimit.trim()) ? Number(draft.admissionLimit) : 0;
  if (draft.hasLine && (limit < 1 || limit > MOST_INSIDE))
    problems.admissionLimit = `Type a number from 1 to ${MOST_INSIDE.toLocaleString('en-US')}.`;
  const wrong = room.areas.find(({ area }) => checkPrice(draft.prices[area] ?? ''));
  if (wrong) problems.prices = `${wrong.area}: ${checkPrice(draft.prices[wrong.area] ?? '')}`;
  return {
    problems,
    event: {
      roomId: room.id,
      name,
      artwork: draft.artwork,
      admissionLimit: draft.hasLine ? limit : null,
      salesOpenAt: draft.opensNow ? null : draft.salesOpenAt,
      startsAt: draft.startsAt,
      prices: room.areas.map(({ area }) => ({
        area,
        fullPriceCents: parsePrice(draft.prices[area] ?? '') ?? 0,
      })),
    },
  };
}

// The inputs of day and time have no time zone, and every time of the site is the one of São Paulo.
const OFFSET = '-03:00';

export const toMoment = (local: string) => `${local}${OFFSET}`;

export function localTime(from: Date, days = 0, time?: string) {
  const moment = new Date(from.getTime() - 3 * 3_600_000 + days * 86_400_000).toISOString();
  return `${moment.slice(0, 10)}T${time ?? moment.slice(11, 16)}`;
}
