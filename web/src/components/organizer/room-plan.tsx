import type { Room } from '@/lib/types';

const ROW = 7;
const SEAT = 7;
const GAP = 10;
const STAGE = 16;
const MOST_ROWS = 24;

export function RoomPlan({ room, className }: { room: Room; className?: string }) {
  const step = Math.ceil(room.areas.reduce((total, { rows }) => total + rows, 0) / MOST_ROWS);
  const areas = room.areas.map(({ area, rows, seats }) => ({
    area,
    rows: Math.ceil(rows / step),
    width: Math.ceil(seats / rows / step) * SEAT,
  }));
  const width = Math.max(...areas.map((area) => area.width));
  const height = STAGE + areas.reduce((total, { rows }) => total + GAP + rows * ROW, 0);
  let y = STAGE;
  return (
    <svg viewBox={`-4 -4 ${width + 8} ${height + 8}`} className={className} aria-hidden="true">
      <path
        d={`M${width * 0.2} 0H${width * 0.8}L${width * 0.74} ${STAGE - 4}H${width * 0.26}z`}
        fill="var(--color-tungsten)"
      />
      {areas.map(({ area, rows, width: length }) => {
        const top = y + GAP;
        y = top + rows * ROW;
        return Array.from({ length: rows }, (_, row) => (
          <line
            // biome-ignore lint/suspicious/noArrayIndexKey: the rows never change order
            key={`${area} ${row}`}
            x1={(width - length) / 2 + 2}
            x2={(width + length) / 2}
            y1={top + row * ROW + 2}
            y2={top + row * ROW + 2}
            stroke="var(--color-velvet-edge)"
            strokeWidth="4"
            strokeDasharray="4 3"
          />
        ));
      })}
    </svg>
  );
}
