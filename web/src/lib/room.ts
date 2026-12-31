import type { MapSeat, Place, PriceArea, RoomUpdate, SeatStatus } from './types';

export const SEAT_PITCH = 40;
const ROW_PITCH = 46;
const AREA_GAP = 74;
const SIDE = 56;
const TOP = 30;
export const STAGE_HEIGHT = 128;

export interface PlacedSeat extends MapSeat {
  x: number;
  y: number;
  angle: number;
}

export interface SeatRow {
  key: string;
  area: string;
  label: string;
  seats: PlacedSeat[];
}

export interface RoomLayout {
  width: number;
  height: number;
  stage: { x: number; y: number };
  areas: { name: string; x: number; y: number; width: number }[];
  rows: SeatRow[];
}

export const seatName = ({ area, row, number }: Place) => `${area} ${row}${number}`;

export function layOutRoom(seats: MapSeat[], areas: PriceArea[]): RoomLayout {
  const groups = areas.map(({ area }) => ({
    name: area,
    rows: [
      ...Map.groupBy(
        seats.filter((seat) => seat.area === area),
        (seat) => seat.row,
      ),
    ],
  }));
  const widest = Math.max(1, ...groups.flatMap(({ rows }) => rows.map(([, row]) => row.length)));
  const half = (widest * SEAT_PITCH) / 2;
  const curve = Math.min(64, half * 0.14);
  const width = 2 * (half + SIDE);
  const rowCount = groups.reduce((total, { rows }) => total + rows.length, 0);
  const height = TOP + rowCount * ROW_PITCH + groups.length * AREA_GAP + curve + STAGE_HEIGHT;
  const center = width / 2;

  const bend = (dx: number) => curve * (dx / half) ** 2;
  let y = height - STAGE_HEIGHT - curve - ROW_PITCH / 2;
  const layout: RoomLayout = {
    width,
    height,
    stage: { x: center, y: height - STAGE_HEIGHT * 0.42 },
    areas: [],
    rows: [],
  };

  for (const { name, rows } of groups) {
    const length = Math.max(0, ...rows.map(([, row]) => row.length));
    for (const [label, row] of rows) {
      const placed = row.map((seat, index) => {
        const dx = (index - (row.length - 1) / 2) * SEAT_PITCH;
        const slope = (2 * curve * dx) / half ** 2;
        return { ...seat, x: center + dx, y: y + bend(dx), angle: (Math.atan(slope) * 180) / Math.PI };
      });
      layout.rows.push({ key: `${name} ${label}`, area: name, label, seats: placed });
      y -= ROW_PITCH;
    }
    layout.areas.push({ name, x: center, y: y - 2, width: length * SEAT_PITCH });
    y -= AREA_GAP;
  }
  return layout;
}

export type Statuses = ReadonlyMap<string, SeatStatus>;

export const takenSeats = (seats: MapSeat[]): Statuses =>
  new Map(seats.filter((seat) => seat.status !== 'available').map((seat) => [seat.id, seat.status]));

export function applyUpdate(current: Statuses, update: Pick<RoomUpdate, 'complete' | 'seats'>): Statuses {
  if (!update.complete && update.seats.length === 0) return current;
  const next = new Map(update.complete ? [] : current);
  for (const { id, status } of update.seats) {
    if (status === 'available') next.delete(id);
    else next.set(id, status);
  }
  return next;
}

export type Direction = 'left' | 'right' | 'farther' | 'nearer' | 'first' | 'last';

export function findNeighbor(rows: SeatRow[], seatId: string, direction: Direction): PlacedSeat | undefined {
  const rowIndex = rows.findIndex(({ seats }) => seats.some(({ id }) => id === seatId));
  const row = rows[rowIndex];
  if (!row) return undefined;
  const index = row.seats.findIndex(({ id }) => id === seatId);
  switch (direction) {
    case 'left':
      return row.seats[index - 1];
    case 'right':
      return row.seats[index + 1];
    case 'first':
      return row.seats[0];
    case 'last':
      return row.seats.at(-1);
    default: {
      const target = rows[rowIndex + (direction === 'farther' ? 1 : -1)];
      const x = row.seats[index]?.x ?? 0;
      return target?.seats.toSorted((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x))[0];
    }
  }
}

export function findClosestSeat(
  layout: RoomLayout,
  { x, y }: { x: number; y: number },
): PlacedSeat | undefined {
  const distance = (seat: PlacedSeat) => Math.hypot(seat.x - x, seat.y - y);
  return layout.rows
    .flatMap(({ seats }) => seats)
    .reduce<PlacedSeat | undefined>(
      (closest, seat) => (closest && distance(closest) <= distance(seat) ? closest : seat),
      undefined,
    );
}

export function findGroupAt(
  layout: RoomLayout,
  seat: PlacedSeat,
  count: number,
  isFree: (seat: PlacedSeat) => boolean,
): PlacedSeat[] {
  const row = layout.rows.find(({ seats }) => seats.some(({ id }) => id === seat.id))?.seats ?? [];
  const joins = (index: number) => {
    const [left, right] = [row[index], row[index + 1]];
    return (
      left !== undefined && right !== undefined && isFree(left) && isFree(right) && isUnbroken([left, right])
    );
  };
  const index = row.findIndex(({ id }) => id === seat.id);
  let end = index;
  while (end - index + 1 < count && joins(end)) end++;
  let start = index;
  while (end - start + 1 < count && joins(start - 1)) start--;
  return row.slice(start, end + 1);
}

export interface Suggestion {
  seats: PlacedSeat[];
  together: boolean;
}

export function findBestSeats(
  layout: RoomLayout,
  isFree: (seat: PlacedSeat) => boolean,
  count: number,
  area?: string,
): Suggestion | undefined {
  const rows = layout.rows.filter((row) => !area || row.area === area);
  const distance = (x: number, y: number) => Math.hypot(x - layout.stage.x, (layout.stage.y - y) * 1.1);

  for (let size = count; size > 0; size--) {
    const groups = rows.flatMap(({ seats }) =>
      seats
        .map((_, start) => seats.slice(start, start + size))
        .filter((group) => group.length === size && group.every(isFree) && isUnbroken(group)),
    );
    const middle = (group: PlacedSeat[]) => {
      const x = group.reduce((sum, seat) => sum + seat.x, 0) / size;
      const y = group.reduce((sum, seat) => sum + seat.y, 0) / size;
      return { x, y };
    };
    const best = groups
      .map((group) => ({ group, ...middle(group) }))
      .toSorted((a, b) => distance(a.x, a.y) - distance(b.x, b.y))[0];
    if (!best) continue;
    if (size === count) return { seats: best.group, together: true };

    const closest = rows
      .flatMap(({ seats }) => seats)
      .filter((seat) => isFree(seat) && !best.group.includes(seat))
      .toSorted((a, b) => Math.hypot(a.x - best.x, a.y - best.y) - Math.hypot(b.x - best.x, b.y - best.y))
      .slice(0, count - size);
    if (closest.length < count - size) return undefined;
    return { seats: [...best.group, ...closest], together: false };
  }
  return undefined;
}

const isUnbroken = (group: PlacedSeat[]) =>
  group.every((seat, index) => index === 0 || seat.number === (group[index - 1]?.number ?? 0) + 1);
