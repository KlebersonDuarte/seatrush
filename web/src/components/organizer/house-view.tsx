'use client';

import { memo, useMemo } from 'react';
import { formatCount } from '@/lib/format';
import { guestOf, type House, type HouseRow, layOutHouse } from '@/lib/house';
import type { Statuses } from '@/lib/room';
import type { Artwork, MapSeat, PriceArea, SeatStatus } from '@/lib/types';
import { PosterArt } from '../poster-art';

const LARGE_HOUSE = 1_500;
const GUESTS = [0, 1, 2, 3, 4];
const HAIR = ['#e3a878', '#b8623c', '#f0d9b8', '#d9704f'];
const SCONCES = [0.3, 0.62];

interface Props {
  artwork: Artwork;
  seats: MapSeat[];
  areas: PriceArea[];
  statuses: Statuses;
  isLit: boolean;
}

export function HouseView({ artwork, seats, areas, statuses, isLit }: Props) {
  const house = useMemo(() => layOutHouse(seats, areas), [seats, areas]);
  const isLarge = seats.length > LARGE_HOUSE;
  const sold = [...statuses.values()].filter((status) => status === 'sold').length;
  const { stage, width, height } = house;
  const floor = stage.y + stage.height;

  return (
    <figure className="booth-window relative min-w-0 overflow-hidden">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="xMidYMid meet"
        className="block size-full max-h-[46rem] overflow-visible"
        role="img"
        aria-label={`The room seen from the back: ${formatCount(sold, 'seat')} sold and ${formatCount(statuses.size - sold, 'seat')} with people deciding, of ${seats.length.toLocaleString('en-US')}.`}
      >
        <Shapes />
        <Walls house={house} isLit={isLit} />
        <PosterArt artwork={artwork} {...stage} />
        <g className="transition-opacity duration-1000" opacity={isLit ? 0 : 0.62}>
          <rect {...stage} fill="var(--color-pit)" />
        </g>
        <path
          d={`M${stage.x} ${stage.y}h${stage.width}v${stage.height * 0.13}q${-stage.width / 12} ${stage.height * 0.08} ${-stage.width / 6} 0t${-stage.width / 6} 0t${-stage.width / 6} 0t${-stage.width / 6} 0t${-stage.width / 6} 0t${-stage.width / 6} 0z`}
          fill="#7d1a2c"
        />
        {[1, -1].map((side) => (
          <path
            key={side}
            transform={`translate(${width / 2} ${stage.y}) scale(${side} 1)`}
            d={`M${stage.width / 2} 0v${stage.height}h${-stage.width * 0.1}q${-stage.width * 0.02} ${-stage.height * 0.5} ${stage.width * 0.035} ${-stage.height}z`}
            fill="url(#curtain)"
          />
        ))}
        <rect
          {...stage}
          fill="none"
          stroke="#a98243"
          strokeWidth="7"
          className="transition-[stroke] duration-1000"
        />
        <path d={`M${stage.x - 14} ${floor}h${stage.width + 28}l16 15H${stage.x - 30}z`} fill="#3a2517" />
        <ellipse
          cx={width / 2}
          cy={floor + 40}
          rx={stage.width * 0.62}
          ry="64"
          fill="var(--color-glow)"
          className="transition-opacity duration-1000"
          opacity={isLit ? 0.2 : 0.05}
          filter="url(#soft)"
        />
        {house.rails.map(({ y, width: length }) => (
          <rect
            key={y}
            x={(width - length) / 2}
            y={y}
            width={length}
            height="4"
            rx="2"
            fill="#a98243"
            opacity=".6"
          />
        ))}
        {house.rows.map((row) => (
          <Row
            key={row.key}
            row={row}
            isLarge={isLarge}
            taken={row.seats.map(({ id }) => letterOf(statuses.get(id))).join('')}
          />
        ))}
      </svg>
    </figure>
  );
}

function Walls({ house: { width, height, stage }, isLit }: { house: House; isLit: boolean }) {
  const back = stage.y + stage.height;
  const edge = (width - stage.width) / 2 - 26;
  return (
    <>
      <rect x={-width} y={-height} width={3 * width} height={3 * height} fill="var(--color-pit)" />
      <path
        d={`M${edge} ${back}H${width - edge}L${2 * width} ${height * 2}H${-width}z`}
        fill="color-mix(in srgb, var(--color-velvet) 22%, var(--color-pit))"
      />
      <rect
        x={edge}
        y={-height}
        width={width - 2 * edge}
        height={height + back}
        fill="color-mix(in srgb, var(--color-velvet) 30%, var(--color-pit))"
      />
      {[1, -1].map((side) => (
        <g key={side} transform={side === 1 ? undefined : `translate(${width} 0) scale(-1 1)`}>
          <path
            d={`M${edge} ${-height}V${back}L${-width} ${back + (edge + width) * 0.95}V${-height}z`}
            fill="url(#wall)"
          />
          {SCONCES.map((place) => {
            const x = edge - place * (edge + width * 0.16);
            const size = 0.8 + place * 0.9;
            const y = back * 0.5 + place * 50;
            return (
              <g key={place} transform={`translate(${x} ${y}) scale(${(size * width) / 900})`}>
                <ellipse
                  cy="-20"
                  rx="70"
                  ry="120"
                  fill="url(#sconce)"
                  className="transition-opacity duration-1000"
                  opacity={isLit ? 0.45 : 0.9}
                />
                <path d="M-11-12H11L6 10H-6z" fill="#a98243" />
                <path d="M-9-12C-9-26 0-26 0-36 0-26 9-26 9-12z" fill="#fff0c2" />
              </g>
            );
          })}
        </g>
      ))}
    </>
  );
}

const letterOf = (status: SeatStatus | undefined) =>
  status === 'sold' ? 's' : status === 'held' ? 'h' : '.';

const Row = memo(function Row({ row, isLarge, taken }: { row: HouseRow; isLarge: boolean; taken: string }) {
  const place = (x: number, y: number) =>
    `translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${row.scale.toFixed(3)})`;
  if (isLarge) return <LargeRow row={row} taken={taken} />;
  return (
    <g style={{ filter: `brightness(${(0.72 + row.depth * 0.38).toFixed(2)})` }}>
      {row.seats.map(
        ({ id, x, y }, index) =>
          taken[index] !== '.' && (
            <g key={id} transform={place(x, y)}>
              <use
                href={taken[index] === 's' ? `#guest-${guestOf(id, GUESTS.length)}` : '#guest-deciding'}
                className="guest"
              />
            </g>
          ),
      )}
      {row.seats.map(({ id, x, y }) => (
        <use key={id} href="#seat-back" transform={place(x, y)} />
      ))}
    </g>
  );
});

function LargeRow({ row: { seats, scale, depth }, taken }: { row: HouseRow; taken: string }) {
  const draw = (letter: string, shape: (x: number, y: number) => string, kind?: number) =>
    seats
      .filter((_, index) => letter === '*' || taken[index] === letter)
      .filter(({ id }) => kind === undefined || guestOf(id, HAIR.length) === kind)
      .map(({ x, y }) => shape(x, y))
      .join('');
  const size = (value: number) => (value * scale).toFixed(1);
  const back = (x: number, y: number) =>
    `M${(x - 13 * scale).toFixed(1)} ${y.toFixed(1)}v${size(-15)}q${size(13)} ${size(-8)} ${size(26)} 0v${size(15)}z`;
  const head = (x: number, y: number) =>
    `M${(x - 8 * scale).toFixed(1)} ${(y - 25 * scale).toFixed(1)}a${size(8)} ${size(9)} 0 0 1 ${size(16)} 0v${size(10)}h${size(-16)}z`;
  return (
    <g style={{ filter: `brightness(${(0.72 + depth * 0.38).toFixed(2)})` }}>
      {HAIR.map((color, kind) => (
        <path key={color} d={draw('s', head, kind)} fill={color} />
      ))}
      <path d={draw('h', head)} fill="var(--color-phone)" />
      <path d={draw('*', back)} fill="var(--color-velvet)" stroke="var(--color-pit)" strokeWidth="1.5" />
    </g>
  );
}

const BODY = 'M-14 0C-15-15-9-20-4-21V-26H4V-21C9-20 15-15 14 0z';

const Shapes = () => (
  <defs>
    <linearGradient id="curtain">
      <stop offset="0" stopColor="#4d0d1a" />
      <stop offset=".35" stopColor="#9c2338" />
      <stop offset=".6" stopColor="#5e1020" />
      <stop offset="1" stopColor="#a52a40" />
    </linearGradient>
    <linearGradient id="wall" x1="0" x2="1">
      <stop offset="0" stopColor="color-mix(in srgb, var(--color-velvet) 12%, var(--color-pit))" />
      <stop offset="1" stopColor="color-mix(in srgb, var(--color-velvet) 46%, var(--color-pit))" />
    </linearGradient>
    <radialGradient id="sconce">
      <stop offset="0" stopColor="#ffcf7a" stopOpacity=".75" />
      <stop offset="1" stopColor="#ffb040" stopOpacity="0" />
    </radialGradient>
    <filter id="soft" x="-30%" y="-100%" width="160%" height="300%">
      <feGaussianBlur stdDeviation="22" />
    </filter>
    <g id="seat-back">
      <path
        d="M-14.5 2V-10C-14.5-15-8-17 0-17S14.5-15 14.5-10V2z"
        fill="var(--color-velvet)"
        stroke="var(--color-pit)"
        strokeWidth="1.6"
      />
      <path
        d="M-11.5-10.5C-10-13.5-6-14.5 0-14.5S10-13.5 11.5-10.5"
        fill="none"
        stroke="var(--color-velvet-edge)"
        strokeWidth="1.6"
      />
    </g>
    <g id="guest-0">
      <path d={BODY} fill="#e2674a" />
      <circle cy="-31" r="8.5" fill="#3a2018" />
      <path d="M-7-27a8 7 0 0 0 14 0z" fill="#b87a54" />
    </g>
    <g id="guest-1">
      <path d={BODY} fill="#3d9c8f" />
      <circle cy="-31" r="11" fill="#1d1216" />
    </g>
    <g id="guest-2">
      <path d={BODY} fill="#f0c25a" />
      <path d="M-9-31a9 9 0 0 1 18 0v13q-9 4-18 0z" fill="#8a4a22" />
    </g>
    <g id="guest-3">
      <path d={BODY} fill="#7f8fe8" />
      <circle cy="-31" r="8" fill="#d9a07a" />
      <path d="M-8.5-32a8.5 8 0 0 1 17 0z" fill="#d8d3cf" />
    </g>
    <g id="guest-4">
      <path d={BODY} fill="#d77aa8" />
      <circle cy="-31" r="8.5" fill="#26161c" />
      <circle cy="-41" r="4.5" fill="#26161c" />
    </g>
    <g id="guest-deciding">
      <circle cy="-28" r="20" fill="var(--color-phone)" opacity=".28" />
      <path d={BODY} fill="#4b5378" />
      <circle cy="-31" r="8.5" fill="#20253f" />
      <rect x="6" y="-34" width="9" height="14" rx="1.5" fill="var(--color-phone)" />
    </g>
  </defs>
);
