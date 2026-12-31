'use client';

import { formatClock } from '@/lib/format';

const MINUTE = 60;

export function Fader({ left, total, label }: { left: number; total: number; label: string }) {
  const isEnding = left <= MINUTE;
  const bulbs = Array.from({ length: Math.ceil(total / MINUTE) }, (_, index) => index);
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
      <div>
        <p className="text-mist">{label}</p>
        <p
          role="timer"
          className={`font-black font-display text-5xl leading-none tabular-nums transition-colors lg:text-6xl ${isEnding ? 'text-tally' : 'text-tungsten'}`}
        >
          {formatClock(left)}
        </p>
      </div>
      <div className="flex flex-wrap gap-2 pb-1" aria-hidden="true">
        {bulbs.map((index) => {
          const light = Math.min(1, Math.max(0, left / MINUTE - index));
          return (
            <span key={index} className="relative size-7 rounded-full bg-pit ring-2 ring-velvet sm:size-8">
              <span
                className={`bulb absolute inset-0.5 rounded-full ${isEnding ? 'bg-tally' : 'bg-tungsten'}`}
                style={{
                  opacity: light,
                  boxShadow: `inset 0 3px 6px rgb(255 255 255 / .7), 0 0 ${Math.round(light * 22)}px currentColor`,
                }}
              />
            </span>
          );
        })}
      </div>
      <p className="sr-only" aria-live="polite">
        {left <= 0 ? 'The time has ended.' : isEnding ? 'Less than one minute left.' : ''}
      </p>
    </div>
  );
}
