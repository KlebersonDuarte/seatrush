import { describe, expect, it } from 'vitest';
import {
  applyUpdate,
  findBestSeats,
  findClosestSeat,
  findGroupAt,
  findNeighbor,
  layOutRoom,
  takenSeats,
} from './room';
import type { MapSeat } from './types';

const areas = [
  { area: 'Floor', fullPriceCents: 200, halfPriceCents: 100 },
  { area: 'Balcony', fullPriceCents: 100, halfPriceCents: 50 },
];

const createSeats = (area: string, rows: number, length: number): MapSeat[] =>
  Array.from({ length: rows * length }, (_, index) => ({
    id: `${area}-${String.fromCharCode(65 + Math.floor(index / length))}${(index % length) + 1}`,
    area,
    row: String.fromCharCode(65 + Math.floor(index / length)),
    number: (index % length) + 1,
    status: 'available',
  }));

const room = layOutRoom([...createSeats('Balcony', 2, 6), ...createSeats('Floor', 4, 8)], areas);
const freeExcept = (...taken: string[]) => {
  const set = new Set(taken);
  return ({ id }: { id: string }) => !set.has(id);
};
const ids = (seats?: { id: string }[]) => seats?.map(({ id }) => id);

describe('layout', () => {
  it('puts the most expensive area next to the stage and keeps every seat inside the room', () => {
    expect(room.rows.map(({ key }) => key)).toEqual([
      'Floor A',
      'Floor B',
      'Floor C',
      'Floor D',
      'Balcony A',
      'Balcony B',
    ]);
    const seats = room.rows.flatMap((row) => row.seats);
    expect(seats).toHaveLength(44);
    for (const { x, y } of seats) {
      expect(x).toBeGreaterThan(20);
      expect(x).toBeLessThan(room.width - 20);
      expect(y).toBeGreaterThan(20);
      expect(y).toBeLessThan(room.stage.y);
    }
  });

  it('never overlaps two seats', () => {
    const seats = room.rows.flatMap((row) => row.seats);
    for (const [index, seat] of seats.entries())
      for (const other of seats.slice(index + 1))
        expect(Math.hypot(seat.x - other.x, seat.y - other.y)).toBeGreaterThan(36);
  });

  it('accepts a room without seats and a room with a single seat', () => {
    expect(layOutRoom([], areas).rows).toEqual([]);
    expect(layOutRoom(createSeats('Floor', 1, 1), areas).rows[0]?.seats[0]?.x).toBeGreaterThan(0);
  });
});

describe('best seats', () => {
  it('chooses the center of the first row', () => {
    expect(findBestSeats(room, freeExcept(), 2)).toMatchObject({ together: true });
    expect(ids(findBestSeats(room, freeExcept(), 2)?.seats)).toEqual(['Floor-A4', 'Floor-A5']);
  });

  it('goes around taken seats', () => {
    const best = findBestSeats(room, freeExcept('Floor-A3', 'Floor-A6'), 4);
    expect(ids(best?.seats)).toEqual(['Floor-B3', 'Floor-B4', 'Floor-B5', 'Floor-B6']);
  });

  it('stays in the chosen area', () => {
    const best = findBestSeats(room, freeExcept(), 3, 'Balcony');
    expect(best?.seats.every(({ area }) => area === 'Balcony')).toBe(true);
  });

  it('offers the closest group when nobody can sit together', () => {
    const free = new Set(['Floor-A1', 'Floor-A2', 'Floor-B2', 'Balcony-B6']);
    const best = findBestSeats(room, ({ id }) => free.has(id), 3);
    expect(best?.together).toBe(false);
    expect(ids(best?.seats)).toEqual(['Floor-A1', 'Floor-A2', 'Floor-B2']);
  });

  it('offers nothing when there are fewer seats than people', () => {
    expect(findBestSeats(room, ({ id }) => id === 'Floor-A1', 2)).toBeUndefined();
    expect(findBestSeats(room, () => false, 1)).toBeUndefined();
  });

  it('does not treat a missing number as sitting together', () => {
    const broken = createSeats('Floor', 1, 5).filter(({ number }) => number !== 3);
    const best = findBestSeats(layOutRoom(broken, areas), freeExcept(), 3);
    expect(best?.together).toBe(false);
  });
});

describe('sitting together from a chosen seat', () => {
  const at = (id: string, count: number, isFree = freeExcept()) => {
    const seat = room.rows.flatMap(({ seats }) => seats).find((other) => other.id === id);
    if (!seat) throw new Error('No seat');
    return ids(findGroupAt(room, seat, count, isFree));
  };

  it('starts at the seat and turns back at the wall or at a taken seat', () => {
    expect(at('Floor-B3', 3)).toEqual(['Floor-B3', 'Floor-B4', 'Floor-B5']);
    expect(at('Floor-B8', 3)).toEqual(['Floor-B6', 'Floor-B7', 'Floor-B8']);
    expect(at('Floor-B3', 3, freeExcept('Floor-B5'))).toEqual(['Floor-B2', 'Floor-B3', 'Floor-B4']);
  });

  it('gives fewer seats when the group does not fit', () => {
    expect(at('Floor-B3', 4, freeExcept('Floor-B2', 'Floor-B5'))).toEqual(['Floor-B3', 'Floor-B4']);
    expect(at('Balcony-A1', 6)).toHaveLength(6);
    expect(at('Floor-A1', 1)).toEqual(['Floor-A1']);
  });

  it('does not jump over a missing number', () => {
    const broken = layOutRoom(
      createSeats('Floor', 1, 5).filter(({ number }) => number !== 3),
      areas,
    );
    const seat = broken.rows[0]?.seats[1];
    if (!seat) throw new Error('No seat');
    expect(ids(findGroupAt(broken, seat, 3, () => true))).toEqual(['Floor-A1', 'Floor-A2']);
  });
});

describe('keyboard', () => {
  it('moves along the row and between areas, and stops at the walls', () => {
    const move = (id: string, direction: Parameters<typeof findNeighbor>[2]) =>
      findNeighbor(room.rows, id, direction)?.id;
    expect(move('Floor-A1', 'right')).toBe('Floor-A2');
    expect(move('Floor-A1', 'left')).toBeUndefined();
    expect(move('Floor-A3', 'last')).toBe('Floor-A8');
    expect(move('Floor-D8', 'farther')).toBe('Balcony-A6');
    expect(move('Balcony-A1', 'nearer')).toBe('Floor-D2');
    expect(move('Floor-A1', 'nearer')).toBeUndefined();
    expect(move('gone', 'left')).toBeUndefined();
  });
});

describe('pointing at the whole room', () => {
  it('finds the seat closest to the point', () => {
    const seat = room.rows[2]?.seats[4];
    if (!seat) throw new Error('No seat');
    expect(findClosestSeat(room, { x: seat.x + 9, y: seat.y - 9 })?.id).toBe(seat.id);
    expect(findClosestSeat(room, { x: -500, y: 9_000 })?.id).toBe('Floor-A1');
  });

  it('finds nothing in an empty room', () => {
    expect(findClosestSeat(layOutRoom([], areas), { x: 0, y: 0 })).toBeUndefined();
  });
});

describe('live updates', () => {
  it('starts from a whole room and applies only what changed', () => {
    const start = takenSeats([
      { id: 'a', area: 'Floor', row: 'A', number: 1, status: 'held' },
      { id: 'b', area: 'Floor', row: 'A', number: 2, status: 'available' },
    ]);
    const next = applyUpdate(start, {
      complete: false,
      seats: [
        { id: 'a', status: 'available' },
        { id: 'b', status: 'sold' },
      ],
    });
    expect([...next]).toEqual([['b', 'sold']]);
    expect([...applyUpdate(next, { complete: true, seats: [{ id: 'c', status: 'held' }] })]).toEqual([
      ['c', 'held'],
    ]);
    expect(applyUpdate(next, { complete: false, seats: [] })).toBe(next);
  });
});
