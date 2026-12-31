'use client';

import { formatClock } from '@/lib/format';

const LAST_MINUTE = 60;

export function Fader({ left, total, label }: { left: number; total: number; label: string }) {
  const isEnding = left <= LAST_MINUTE;
  return (
    <div>
      <p className="flex flex-wrap items-end justify-between gap-x-4">
        <span className="text-mist">{label}</span>
        <span
          role="timer"
          className={`font-black font-display text-5xl leading-none lg:text-6xl tabular-nums transition-colors ${isEnding ? 'text-tally' : 'text-tungsten'}`}
        >
          {formatClock(left)}
        </span>
      </p>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-pit" aria-hidden="true">
        <div
          className={`h-full origin-left rounded-full transition-[scale,background-color] duration-300 ease-linear ${isEnding ? 'bg-tally' : 'bg-tungsten'}`}
          style={{ scale: `${Math.min(1, left / total)} 1` }}
        />
      </div>
      <p className="sr-only" aria-live="polite">
        {left <= 0 ? 'The time has ended.' : isEnding ? 'Less than one minute left.' : ''}
      </p>
    </div>
  );
}
