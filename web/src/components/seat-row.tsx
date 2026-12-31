import { memo } from 'react';
import { type PlacedSeat, type SeatRow, seatName } from '@/lib/room';
import type { SeatLook } from './seat-shapes';

const SPOKEN: Record<SeatLook, string> = {
  free: 'free',
  held: 'someone is deciding',
  sold: 'sold',
  mine: 'yours',
};

const OUTLINE: Record<SeatLook, string> = {
  free: 'fill-velvet',
  held: 'fill-phone/60',
  sold: 'fill-pit',
  mine: 'fill-tungsten',
};

export const OutlinedRow = memo(function OutlinedRow({ row, looks }: { row: SeatRow; looks: string }) {
  const paths = new Map<SeatLook, string>();
  (looks.split(' ') as SeatLook[]).forEach((look, index) => {
    const seat = row.seats[index];
    if (seat)
      paths.set(look, `${paths.get(look) ?? ''}M${seat.x - 14} ${Math.round(seat.y) - 13}h28v28h-28z`);
  });
  return (
    <g aria-hidden="true">
      {[...paths].map(([look, path]) => (
        <path key={look} d={path} className={OUTLINE[look]} />
      ))}
    </g>
  );
});

export const DetailedRow = memo(function DetailedRow({
  row,
  index,
  isStill,
  price,
  looks,
  activeId,
}: {
  row: SeatRow;
  index: number;
  isStill: boolean;
  price: string;
  looks: string;
  activeId: string;
}) {
  const first = row.seats[0];
  const last = row.seats.at(-1);
  if (!first || !last) return null;
  const look = looks.split(' ') as SeatLook[];
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset cannot live inside an SVG
    <g
      role="group"
      aria-label={`${row.area}, row ${row.label}`}
      className={isStill ? '**:animate-none' : 'animate-row'}
      style={{ animationDelay: `${Math.min(index * 45, 900)}ms` }}
    >
      {row.seats.map((seat, position) => (
        <Seat
          key={seat.id}
          seat={seat}
          look={look[position] ?? 'free'}
          price={price}
          isActive={seat.id === activeId}
        />
      ))}
      <g aria-hidden="true" className="fill-mist font-display text-[17px] font-bold">
        <text x={first.x - 36} y={first.y + 5} textAnchor="middle">
          {row.label}
        </text>
        <text x={last.x + 36} y={last.y + 5} textAnchor="middle">
          {row.label}
        </text>
      </g>
    </g>
  );
});

function Seat({
  seat,
  look,
  price,
  isActive,
}: {
  seat: PlacedSeat;
  look: SeatLook;
  price: string;
  isActive: boolean;
}) {
  const hasNumber = look === 'free' || look === 'mine';
  return (
    // biome-ignore lint/a11y/useSemanticElements: an input cannot live inside an SVG
    <g
      role="checkbox"
      aria-checked={look === 'mine'}
      aria-disabled={!hasNumber}
      aria-label={`${seatName(seat)}, ${price}, ${SPOKEN[look]}`}
      tabIndex={isActive ? 0 : -1}
      data-seat={seat.id}
      data-state={look}
      className={`seat ${hasNumber ? 'cursor-pointer' : 'cursor-not-allowed'}`}
      transform={`translate(${seat.x.toFixed(1)} ${seat.y.toFixed(1)}) rotate(${(-seat.angle).toFixed(1)})`}
    >
      <rect x="-20" y="-22" width="40" height="44" fill="transparent" />
      <use key={look} href={`#seat-${look}`} className="shape animate-enter" />
      {hasNumber && (
        <text
          y="2"
          textAnchor="middle"
          className={`font-display text-[16px] font-extrabold ${look === 'mine' ? 'fill-ink' : 'fill-haze'}`}
        >
          {seat.number}
        </text>
      )}
      <rect
        className="ring"
        x="-20"
        y="-19"
        width="40"
        height="39"
        rx="6"
        fill="none"
        stroke="#fff"
        strokeWidth="3"
      />
    </g>
  );
}
