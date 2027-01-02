'use client';

import { type KeyboardEvent, type MouseEvent, useCallback, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { formatMoney } from '@/lib/format';
import {
  type Direction,
  findClosestSeat,
  findNeighbor,
  type PlacedSeat,
  type RoomLayout,
  STAGE_HEIGHT,
} from '@/lib/room';
import type { PriceArea } from '@/lib/types';
import { DetailedRow, OutlinedRow } from './seat-row';
import { SeatLegend, type SeatLook, SeatShapes } from './seat-shapes';

const LARGE_ROOM = 1_500;
const FIRST_ROWS = 14;
const MARGIN = 120;
const BOARDS = Array.from({ length: 13 }, (_, index) => (index - 6) / 6.5);
const BULBS = Array.from({ length: 11 }, (_, index) => (index - 5) / 5.4);

const DIRECTIONS: Record<string, Direction> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'farther',
  ArrowDown: 'nearer',
  Home: 'first',
  End: 'last',
};

interface Props {
  layout: RoomLayout;
  areas: PriceArea[];
  lookOf: (seatId: string) => SeatLook;
  lit: PlacedSeat[];
  onToggle: (seat: PlacedSeat) => void;
}

export function RoomMap({ layout, areas, lookOf, lit, onToggle }: Props) {
  const frame = useRef<HTMLDivElement>(null);
  const [isWhole, setIsWhole] = useState(false);
  const [activeId, setActiveId] = useState(() => layout.rows[0]?.seats[0]?.id ?? '');
  const target = useRef<string | null>(null);
  const framed = useRef<boolean>(undefined);
  const isLarge = layout.rows.reduce((total, { seats }) => total + seats.length, 0) > LARGE_ROOM;
  const [near, setNear] = useState({ from: 0, to: isLarge ? FIRST_ROWS : layout.rows.length });

  const findNearRows = useCallback(() => {
    const box = frame.current?.getBoundingClientRect();
    const drawing = frame.current?.querySelector('[data-room]')?.getBoundingClientRect();
    if (!isLarge || !box || !drawing) return;
    const scale = layout.height / drawing.height;
    const top = (box.top - drawing.top) * scale - MARGIN;
    const bottom = (box.bottom - drawing.top) * scale + MARGIN;
    const isNear = ({ seats }: { seats: PlacedSeat[] }) => {
      const y = seats[0]?.y ?? 0;
      return y > top && y < bottom;
    };
    const from = Math.max(0, layout.rows.findIndex(isNear));
    const to = layout.rows.findLastIndex(isNear) + 1;
    setNear((current) => (current.from === from && current.to === to ? current : { from, to }));
  }, [isLarge, layout]);

  useLayoutEffect(() => {
    if (!isLarge || !frame.current) return;
    const observer = new ResizeObserver(findNearRows);
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, [isLarge, findNearRows]);

  const showSeat = (id: string) =>
    frame.current
      ?.querySelector(`[data-seat="${id}"]`)
      ?.scrollIntoView({ block: 'center', inline: 'center' });

  useLayoutEffect(() => {
    const element = frame.current;
    const isSameView = framed.current === isWhole;
    framed.current = isWhole;
    if (isSameView) return findNearRows();
    if (!element || isWhole) return;
    element.scrollTop = element.scrollHeight;
    element.scrollLeft = (element.scrollWidth - element.clientWidth) / 2;
    const seat =
      target.current && element.querySelector(`[data-seat="${target.current}"]`)?.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    if (seat) {
      element.scrollTop += seat.top + seat.height / 2 - (box.top + box.height / 2);
      element.scrollLeft += seat.left + seat.width / 2 - (box.left + box.width / 2);
    }
    target.current = null;
    findNearRows();
  }, [isWhole, findNearRows]);

  const seatAt = (event: MouseEvent | KeyboardEvent) => {
    const id = (event.target as Element).closest('[data-seat]')?.getAttribute('data-seat');
    return id ? layout.rows.flatMap(({ seats }) => seats).find((seat) => seat.id === id) : undefined;
  };

  const seatNear = ({ currentTarget, clientX, clientY }: MouseEvent<SVGSVGElement>) => {
    const matrix = currentTarget.getScreenCTM()?.inverse();
    return matrix && findClosestSeat(layout, new DOMPoint(clientX, clientY).matrixTransform(matrix));
  };

  const click = (event: MouseEvent<SVGSVGElement>) => {
    const seat = isWhole && isLarge ? seatNear(event) : seatAt(event);
    if (!seat) return;
    setActiveId(seat.id);
    if (isWhole && (isLarge || matchMedia('(pointer: coarse)').matches)) {
      target.current = seat.id;
      setIsWhole(false);
      return;
    }
    onToggle(seat);
  };

  const press = (event: KeyboardEvent) => {
    const seat = seatAt(event);
    if (!seat || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      if (!event.repeat) onToggle(seat);
      return;
    }
    const direction = DIRECTIONS[event.key];
    if (!direction) return;
    event.preventDefault();
    const next = findNeighbor(layout.rows, seat.id, direction);
    if (!next) return;
    flushSync(() => setActiveId(next.id));
    const element = frame.current?.querySelector<SVGGElement>(`[data-seat="${next.id}"]`);
    element?.focus({ preventScroll: true });
    showSeat(next.id);
  };

  const firstLit = lit[0]?.id;
  useLayoutEffect(() => {
    if (firstLit) setActiveId(firstLit);
  }, [firstLit]);

  return (
    <div className="flex min-h-0 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SeatLegend />
        <button type="button" className="button button-quiet" onClick={() => setIsWhole(!isWhole)}>
          {isWhole ? 'Get closer' : 'See whole room'}
        </button>
      </div>
      <div
        ref={frame}
        onScroll={findNearRows}
        className={`relative flex h-[62dvh] flex-col [--closeness:0.72] pointer-coarse:[--closeness:1] sm:pointer-coarse:[--closeness:0.8] min-h-80 overflow-auto hall rounded-xl lg:h-auto lg:min-h-0 lg:flex-1 ${isWhole ? '' : 'mask-t-from-[calc(100%-2.5rem)]'}`}
      >
        <svg
          data-room
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          className="mx-auto mt-auto block shrink-0 touch-manipulation select-none"
          style={
            isWhole
              ? { width: '100%', height: '100%' }
              : {
                  width: `max(100%, calc(${layout.width}px * var(--closeness)))`,
                  maxWidth: Math.max(layout.width * 1.4, Math.min(layout.width * 1.9, 840)),
                }
          }
          onClick={click}
          onKeyDown={press}
        >
          <title>Seats seen from the stage. Use the arrow keys to move and Space to choose.</title>
          <SeatShapes />
          <Stage layout={layout} />
          {layout.areas.map(({ name, x, y }) => {
            const price = areas.find(({ area }) => area === name)?.fullPriceCents ?? 0;
            return (
              <text
                key={name}
                x={x}
                y={y}
                textAnchor="middle"
                className="fill-mist font-display text-[26px] font-bold"
              >
                {name}, {formatMoney(price)}
              </text>
            );
          })}
          {layout.rows.map((row, index) => {
            const looks = row.seats.map(({ id }) => lookOf(id)).join(' ');
            const isActive = row.seats.some(({ id }) => id === activeId);
            const isNear = !isLarge || (!isWhole && index >= near.from && index < near.to);
            if (!isNear && !isActive) return <OutlinedRow key={row.key} row={row} looks={looks} />;
            return (
              <DetailedRow
                key={row.key}
                row={row}
                index={index}
                isStill={isLarge}
                price={formatMoney(areas.find(({ area }) => area === row.area)?.fullPriceCents ?? 0)}
                looks={looks}
                activeId={isActive ? activeId : ''}
              />
            );
          })}
          <g className="pointer-events-none mix-blend-screen">
            {lit.map((seat) => (
              <Beam key={seat.id} seat={seat} stage={layout.stage} />
            ))}
          </g>
        </svg>
      </div>
    </div>
  );
}

function Stage({ layout }: { layout: RoomLayout }) {
  const { x, y } = layout.stage;
  const half = layout.width / 2;
  const top = layout.height - STAGE_HEIGHT * 0.72;
  const edgeAt = (part: number) => ({ x: x + part * half * 0.72, y: top + 13 * (1 - part ** 2) });
  return (
    <g aria-hidden="true">
      <defs>
        <radialGradient id="footlight" cx="50%" cy="100%" r="75%">
          <stop offset="0" stopColor="var(--color-glow)" stopOpacity=".42" />
          <stop offset="1" stopColor="var(--color-glow)" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="stage-floor" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#c57a43" />
          <stop offset="1" stopColor="#6a3420" />
        </linearGradient>
      </defs>
      <ellipse cx={x} cy={layout.height} rx={half * 0.95} ry={STAGE_HEIGHT * 1.9} fill="url(#footlight)" />
      <path
        d={`M${x - half * 0.72} ${top}Q${x} ${top + 26} ${x + half * 0.72} ${top}L${x + half} ${layout.height}H${x - half}z`}
        fill="url(#stage-floor)"
      />
      <g stroke="#4a2114" strokeWidth="1.5" opacity=".6">
        {BOARDS.map((part) => {
          const edge = edgeAt(part);
          return <path key={part} d={`M${edge.x} ${edge.y}L${x + part * half} ${layout.height}`} />;
        })}
      </g>
      <g fill="var(--color-stock)">
        {BULBS.map((part) => {
          const edge = edgeAt(part);
          return (
            <g key={part}>
              <circle cx={edge.x} cy={edge.y} r="11" fill="var(--color-tungsten)" opacity=".3" />
              <circle cx={edge.x} cy={edge.y} r="4.5" />
            </g>
          );
        })}
      </g>
      <text
        x={x}
        y={y + 30}
        textAnchor="middle"
        className="fill-stock font-display text-[26px] font-extrabold"
      >
        You are on the stage
      </text>
      <ellipse cx={x} cy={y - 12} rx="18" ry="6" fill="#3a170d" opacity=".6" />
      <circle cx={x} cy={y - 16} r="8" fill="var(--color-stock)" />
    </g>
  );
}

function Beam({ seat, stage }: { seat: PlacedSeat; stage: { x: number; y: number } }) {
  const id = `beam-${seat.id}`;
  const from = { x: stage.x, y: stage.y - 14 };
  const length = Math.hypot(seat.x - from.x, seat.y - from.y);
  const angle = (Math.atan2(seat.x - from.x, from.y - seat.y) * 180) / Math.PI;
  return (
    <g transform={`translate(${from.x} ${from.y}) rotate(${angle.toFixed(2)})`}>
      <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2={-length}>
        <stop offset="0" stopColor="var(--color-tungsten)" stopOpacity=".5" />
        <stop offset="1" stopColor="var(--color-tungsten)" stopOpacity=".1" />
      </linearGradient>
      <path
        className="beam animate-beam"
        d={`M-2 0L-22 ${-length}A22 14 0 0 1 22 ${-length}L2 0z`}
        fill={`url(#${id})`}
      />
    </g>
  );
}
