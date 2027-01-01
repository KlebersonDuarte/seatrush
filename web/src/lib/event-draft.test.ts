import { describe, expect, it } from 'vitest';
import { checkPrice, type EventDraft, localTime, parsePrice, readDraft } from './event-draft';
import { pageAfterSignIn, signInAddress } from './sign-in-address';

const room = {
  id: 'room',
  name: 'Room',
  city: 'City',
  areas: [
    { area: 'Floor', rows: 2, seats: 20 },
    { area: 'Balcony', rows: 1, seats: 8 },
  ],
};

const draft: EventDraft = {
  id: 'event',
  name: '  A show ',
  artwork: 'moons',
  roomId: 'room',
  startsAt: '2027-02-10T21:00',
  opensNow: false,
  salesOpenAt: '2027-01-10T10:00',
  prices: { Floor: '240,5', Balcony: '90', 'Area of another room': 'x' },
  hasLine: true,
  admissionLimit: '50',
};

describe('the price', () => {
  it.each([
    ['240', 24_000],
    ['240.50', 24_050],
    ['240,50', 24_050],
    [' 9,9 ', 990],
  ])('reads %s', (text, cents) => expect(parsePrice(text)).toBe(cents));

  it.each(['', '1,000', '1.000', '-5', 'R$ 10', '10.555', '1e3', '12345678'])('refuses "%s"', (text) =>
    expect(parsePrice(text)).toBeNull(),
  );

  it.each(['0', '0.99', '10000.01'])('explains that %s is out of the limits', (text) =>
    expect(checkPrice(text)).toContain('R$ 1 to R$ 10,000'),
  );
});

describe('the draft', () => {
  it('becomes an event with only the areas of the room', () => {
    const { event, problems } = readDraft(draft, room);
    expect(problems).toEqual({});
    expect(event).toEqual({
      roomId: 'room',
      name: 'A show',
      artwork: 'moons',
      admissionLimit: 50,
      salesOpenAt: '2027-01-10T10:00',
      startsAt: '2027-02-10T21:00',
      prices: [
        { area: 'Floor', fullPriceCents: 24_050 },
        { area: 'Balcony', fullPriceCents: 9_000 },
      ],
    });
  });

  it('ignores the fields that are switched off', () => {
    const off = { ...draft, opensNow: true, salesOpenAt: '', hasLine: false, admissionLimit: 'x' };
    const { event, problems } = readDraft(off, room);
    expect(problems).toEqual({});
    expect(event).toMatchObject({ salesOpenAt: null, admissionLimit: null });
  });

  it('points to every problem', () => {
    const empty = {
      ...draft,
      name: ' ',
      startsAt: '',
      salesOpenAt: '',
      prices: { Floor: '1' },
      admissionLimit: '0',
    };
    const { problems } = readDraft(empty, room);
    expect(Object.keys(problems).sort()).toEqual([
      'admissionLimit',
      'name',
      'prices',
      'salesOpenAt',
      'startsAt',
    ]);
    expect(problems.prices).toContain('Balcony');
  });
});

it('writes the time of São Paulo in any time zone', () => {
  const now = new Date('2027-01-01T01:30:00Z');
  expect(localTime(now)).toBe('2026-12-31T22:30');
  expect(localTime(now, 1, '10:00')).toBe('2027-01-01T10:00');
});

describe('the sign-in address', () => {
  const panel = '/organizer/events/0e000000-0000-4000-8000-000000000001';

  it('returns to the page that was asked for', () => {
    expect(signInAddress('/organizer')).toBe('/organizer/sign-in');
    expect(new URL(signInAddress(panel), 'http://site').searchParams.get('next')).toBe(panel);
    expect(pageAfterSignIn(panel)).toBe(panel);
  });

  it.each([
    '//evil.example',
    'https://evil.example',
    '/organizer/../orders',
    '/organizer//x',
    undefined,
    ['a'],
  ])('ignores %s', (next) => expect(pageAfterSignIn(next)).toBe('/organizer'));
});
