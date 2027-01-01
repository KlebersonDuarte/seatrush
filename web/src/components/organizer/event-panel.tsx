'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { formatCount, formatMoment, formatMoney } from '@/lib/format';
import type { EventDetails, MapSeat, OwnEvent, SalesUpdate } from '@/lib/types';
import { useLiveRoom } from '@/lib/use-live-room';
import { type PanelState, useSales } from '@/lib/use-sales';
import { MessagePage } from '../message-page';
import { Notice } from '../notice';
import { CueDesk } from './cue-desk';
import { cueOf } from './cue-light';
import { HouseView } from './house-view';
import { PaceChart } from './pace-chart';
import { SalesByArea } from './sales-by-area';

const CONNECTION: Partial<Record<PanelState, string>> = {
  offline: 'The connection dropped. These are the last numbers, and the page is trying again.',
  paused: 'The box office is not answering. These are the last numbers, and the page is trying again.',
};

export function EventPanel({ own, event, seats }: { own: OwnEvent; event: EventDetails; seats: MapSeat[] }) {
  const { state, sales } = useSales(own.id);
  const room = useLiveRoom(event, seats);
  const report = sales?.report;
  const status = report?.status ?? own.status;
  const entryPaused = report?.entryPaused ?? own.entryPaused;
  const revenue = report?.revenueCents ?? own.revenueCents;
  const sold = report?.areas.reduce((total, area) => total + area.sold, 0) ?? own.ticketsSold;

  const areas = (
    <Module title="Seats by area">
      <SalesByArea areas={report?.areas ?? []} isWide={status !== 'scheduled'} />
      {report && report.returnedTickets > 0 && (
        <p className="mt-4 text-mist">
          {formatCount(report.returnedTickets, 'ticket was', 'tickets were')} cancelled, and{' '}
          {formatMoney(report.returnedCents)} went back to the buyers.
        </p>
      )}
    </Module>
  );

  if (state === 'removed')
    return (
      <MessagePage title="This event was removed">
        <p>It left the box office before the sale opened, so nobody had bought a ticket.</p>
        <Link href="/organizer" className="button button-main">
          Your events
        </Link>
      </MessagePage>
    );

  return (
    <div
      data-page-show={own.artwork}
      className="mx-auto grid max-w-[112rem] gap-5 px-4 pt-4 sm:px-8 lg:grid-cols-[minmax(0,1fr)_23rem] lg:gap-6 xl:grid-cols-[minmax(0,1fr)_27rem]"
    >
      <header className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4 lg:col-span-2">
        <div className="min-w-0">
          <h1 className="wrap-anywhere sign text-[min(3.75rem,13vw)]">{own.name}</h1>
          <p className="mt-2 text-mist">
            {own.room}, {own.city}. {formatMoment(own.startsAt)}
          </p>
        </div>
        <p>
          <span className="block font-black font-display text-[min(3.75rem,13vw)] text-tungsten tabular-nums leading-none">
            {formatMoney(revenue)}
          </span>
          <span className="text-mist">
            from {formatCount(sold, 'ticket')} of {own.totalTickets.toLocaleString('en-US')}
          </span>
        </p>
      </header>
      <div className="relative flex min-w-0 flex-col [&>figure]:flex-1">
        <HouseView
          artwork={own.artwork}
          seats={seats}
          areas={event.areas}
          statuses={room.statuses}
          isLit={status === 'on_sale'}
        />
        <div className="absolute inset-x-5 top-5 sm:inset-x-8 sm:top-8">
          <Notice message={CONNECTION[state] ? { text: CONNECTION[state], isProblem: true } : null} />
        </div>
      </div>

      <div className="desk grid min-w-0 content-start gap-x-10 gap-y-7 p-5 sm:p-6 md:grid-cols-2 lg:grid-cols-1">
        <div className="min-w-0 space-y-7">
          <CueDesk
            own={own}
            cue={cueOf(status, entryPaused)}
            salesOpenAt={report?.salesOpenAt ?? own.salesOpenAt}
            revenue={revenue}
            sold={sold}
            isStale={state !== 'live'}
          />
          {status !== 'closed' && (
            <Module title="At the door">
              <Door own={own} sales={sales} />
            </Module>
          )}
        </div>
        {status === 'scheduled' ? (
          areas
        ) : (
          <Module title="Tickets sold in the last hour">
            <PaceChart pace={report?.pace ?? []} now={report?.now ?? null} />
          </Module>
        )}
      </div>

      {status !== 'scheduled' && <div className="desk min-w-0 p-5 sm:p-6 lg:col-span-2">{areas}</div>}
    </div>
  );
}

const Module = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="min-w-0">
    <h2 className="tape">{title}</h2>
    <div className="mt-4">{children}</div>
  </section>
);

function Door({ own, sales }: { own: OwnEvent; sales: SalesUpdate | null }) {
  if (own.admissionLimit === null)
    return (
      <p className="text-mist">This event has no waiting line. Everyone goes straight to the seat map.</p>
    );
  if (!sales) return <p className="text-mist">Counting the people at the door.</p>;
  const { line } = sales;
  if (!line)
    return (
      <p className="text-mist">The line is not answering, so its numbers are unknown. Sales continue.</p>
    );
  return (
    <dl className="grid grid-cols-3 gap-3">
      <Count name="In line" value={line.waiting} />
      <Count name="Called" value={line.called} />
      <Count name={`Inside, of ${own.admissionLimit.toLocaleString('en-US')}`} value={line.inside} />
    </dl>
  );
}

const Count = ({ name, value }: { name: string; value: number }) => (
  <div className="flex min-w-0 flex-col-reverse justify-end">
    <dt className="text-mist text-sm leading-snug">{name}</dt>
    <dd className="font-black font-display text-[min(2.75rem,11vw)] tabular-nums leading-none">
      {value.toLocaleString('en-US')}
    </dd>
  </div>
);
