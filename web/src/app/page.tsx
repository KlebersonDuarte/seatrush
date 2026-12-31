import Link from 'next/link';
import { Audience } from '@/components/audience';
import { readEvents } from '@/lib/box-office';
import {
  formatCount,
  formatDate,
  formatDay,
  formatMoment,
  formatMoney,
  formatMonth,
  formatTime,
} from '@/lib/format';
import type { EventSummary } from '@/lib/types';

export default async function Home() {
  const events = await readEvents();
  return (
    <>
      <section className="relative isolate overflow-hidden px-4 pt-10 pb-64 sm:px-8 sm:pt-14 sm:pb-80">
        <h1 className="max-w-[13ch] title-huge">Find your seat in the dark</h1>
        <p className="mt-5 max-w-[46ch] text-lg text-mist">
          This is the room as the artist sees it. Pick a seat on the live map, hold it for five minutes and
          pay before the light goes out.
        </p>
        <Audience
          id="room"
          rows={7}
          taken={0.74}
          lit={[4, 6]}
          className="absolute inset-x-0 bottom-0 -z-10 h-60 w-full sm:h-80"
        />
      </section>
      <section aria-labelledby="events" className="px-4 pt-12 sm:px-8">
        <h2 id="events" className="text-4xl">
          Next events
        </h2>
        {events.length === 0 ? (
          <p className="mt-6 text-mist">
            No events are on sale. New ones appear here when they are announced.
          </p>
        ) : (
          <ul className="mt-6 grid gap-5">
            {events.map((event) => (
              <EventStub key={event.id} event={event} />
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function EventStub({ event }: { event: EventSummary }) {
  const isSoldOut = event.ticketsLeft <= 0;
  const price =
    event.lowestPriceCents === event.highestPriceCents
      ? formatMoney(event.lowestPriceCents)
      : `${formatMoney(event.lowestPriceCents)} to ${formatMoney(event.highestPriceCents)}`;
  return (
    <li className="group relative grid overflow-hidden rounded-lg bg-pit sm:grid-cols-[9rem_1fr]">
      <div className="flex items-baseline gap-2 border-house border-dashed px-5 pt-5 font-display sm:flex-col sm:gap-0 sm:border-r-3 sm:py-6">
        <span className="font-black text-6xl leading-none sm:text-7xl">{formatDay(event.startsAt)}</span>
        <span className="font-bold text-2xl text-mist">{formatMonth(event.startsAt)}</span>
      </div>
      <div className="relative isolate flex min-w-0 flex-col justify-between gap-5 p-5 sm:p-6 lg:flex-row lg:items-end">
        <Audience
          id={`room-${event.id}`}
          rows={4}
          taken={1 - event.ticketsLeft / Math.max(1, event.totalTickets)}
          className="absolute inset-0 -z-10 size-full opacity-50 transition-opacity duration-300 [mask-image:linear-gradient(to_right,transparent_15%,#000_60%)] group-hover:opacity-90"
        />
        <div className="min-w-0">
          <h3 className="wrap-anywhere text-[min(3rem,12vw)]">
            <Link href={`/events/${event.id}`} className="after:absolute after:inset-0 hover:text-tungsten">
              {event.name}
            </Link>
          </h3>
          <p className="mt-2 text-haze">
            {event.room}, {event.city}
          </p>
          <p className="text-haze">
            <time dateTime={event.startsAt}>
              {formatDate(event.startsAt)} at {formatTime(event.startsAt)}
            </time>
          </p>
        </div>
        <div className="shrink-0 self-start lg:self-end lg:text-right">
          <p className="font-bold">{price}</p>
          <p>{describeSale(event, isSoldOut)}</p>
          {event.status === 'on_sale' && !isSoldOut && (
            <span className="button button-main mt-3 group-hover:bg-stock" aria-hidden="true">
              Choose seats
            </span>
          )}
        </div>
      </div>
    </li>
  );
}

function describeSale({ status, salesOpenAt, ticketsLeft, totalTickets }: EventSummary, isSoldOut: boolean) {
  if (status === 'closed') return 'The sale has ended';
  if (status === 'scheduled') return `On sale from ${formatMoment(salesOpenAt)}`;
  if (isSoldOut) return 'Sold out. Seats can still come back';
  return `${ticketsLeft.toLocaleString('en-US')} of ${formatCount(totalTickets, 'ticket')} left`;
}
