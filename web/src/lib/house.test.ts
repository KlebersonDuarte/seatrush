import { expect, it } from 'vitest';
import { layOutHouse } from './house';
import type { MapSeat } from './types';

const createSeats = (area: string, rows: number, length: number): MapSeat[] =>
  Array.from({ length: rows * length }, (_, index) => ({
    id: `${area}-${Math.floor(index / length)}-${index % length}`,
    area,
    row: `R${Math.floor(index / length)}`,
    number: (index % length) + 1,
    status: 'available',
  }));

const areas = [{ area: 'Floor' }, { area: 'Balcony' }];

it.each([
  [1, 1],
  [5, 8],
  [20, 30],
  [100, 100],
])('keeps %i rows of %i seats inside the drawing, below the stage', (rows, length) => {
  const house = layOutHouse([...createSeats('Floor', rows, length), ...createSeats('Balcony', 1, 1)], areas);
  const seats = house.rows.flatMap((row) => row.seats);
  expect(seats).toHaveLength(rows * length + 1);
  const floor = house.stage.y + house.stage.height;
  for (const { x, y } of seats) {
    expect(x).toBeGreaterThan(0);
    expect(x).toBeLessThan(house.width);
    expect(y).toBeGreaterThan(floor);
    expect(y).toBeLessThan(house.height);
  }
});

it('draws the rows near the booth larger and lower', () => {
  const { rows } = layOutHouse(createSeats('Floor', 6, 10), areas);
  const scales = rows.map(({ scale }) => scale);
  expect(scales).toEqual([...scales].sort((first, second) => first - second));
  expect(new Set(scales).size).toBe(6);
});
