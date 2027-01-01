'use client';

import { useState } from 'react';
import { formatCount, formatTime } from '@/lib/format';

const MINUTE = 60_000;

const ceilingOf = (most: number) => {
  const step = 10 ** Math.floor(Math.log10(Math.max(1, most)));
  return [1, 2, 4, 5, 10].map((times) => times * step).find((top) => top >= most && top >= 4) ?? 4;
};

export function PaceChart({ pace, now }: { pace: number[]; now: string | null }) {
  const [active, setActive] = useState<number | null>(null);
  if (!now || pace.length === 0) return <p className="text-mist">Counting the tickets.</p>;

  const total = pace.reduce((sum, count) => sum + count, 0);
  const top = ceilingOf(Math.max(...pace));
  const timeOf = (index: number) =>
    formatTime(new Date(Date.parse(now) - (pace.length - 1 - index) * MINUTE).toISOString());
  const count = active === null ? null : (pace[active] ?? 0);

  return (
    <figure>
      <figcaption className="mb-3 min-h-6 tabular-nums">
        {active === null || count === null
          ? total === 0
            ? 'No tickets in the last hour.'
            : `${formatCount(total, 'ticket')} in 60 minutes.`
          : `${formatCount(count, 'ticket')} at ${timeOf(active)}.`}
      </figcaption>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3" aria-hidden="true">
        <div className="flex h-44 flex-col justify-between text-right text-mist text-sm tabular-nums leading-none">
          <span>{top.toLocaleString('en-US')}</span>
          <span>{(top / 2).toLocaleString('en-US')}</span>
          <span>0</span>
        </div>
        <div className="chart-grid flex h-44 items-end" onPointerLeave={() => setActive(null)}>
          {pace.map((sold, index) => (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: each bar is one minute of the hour
              key={index}
              className="flex h-full min-w-0 flex-1 items-end px-[0.5px] sm:px-px"
              onPointerEnter={() => setActive(index)}
              onPointerDown={() => setActive(index)}
            >
              <div
                className={`w-full rounded-t-[4px] transition-[height,background-color] duration-500 ${active === index ? 'bg-stock' : 'bg-tungsten'}`}
                style={{ height: `${(sold / top) * 100}%` }}
              />
            </div>
          ))}
        </div>
        <div className="col-start-2 mt-2 flex justify-between text-mist text-sm tabular-nums">
          <span>{timeOf(0)}</span>
          <span>{timeOf(30)}</span>
          <span>Now</span>
        </div>
      </div>
      <div className="sr-only">
        <table>
          <caption>Tickets sold per minute, only the minutes with sales</caption>
          <thead>
            <tr>
              <th scope="col">Time</th>
              <th scope="col">Tickets</th>
            </tr>
          </thead>
          <tbody>
            {pace.map(
              (sold, index) =>
                sold > 0 && (
                  // biome-ignore lint/suspicious/noArrayIndexKey: each row is one minute of the hour
                  <tr key={index}>
                    <td>{timeOf(index)}</td>
                    <td>{sold}</td>
                  </tr>
                ),
            )}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
