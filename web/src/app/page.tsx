import Link from 'next/link';
import { PosterArt } from '@/components/poster-art';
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
    <div className="facade">
      <section className="mx-auto max-w-[104rem] px-3 pt-2 sm:px-8 sm:pt-4">
        <div className="marquee">
          <div className="lightbox animate-switch-on px-2 py-5 text-center sm:px-8 sm:py-7">
            <h1 className="letters title-huge">Pick a show, then pick your seat</h1>
            <p className="mx-auto mt-3 max-w-[80ch] sm:text-lg">
              See the room from the stage, choose your place on the live map and keep it for five minutes
              while you pay.
            </p>
          </div>
        </div>
        <div className="soffit" aria-hidden="true" />
      </section>
      <section aria-labelledby="events" className="mx-auto max-w-[104rem] px-4 pt-6 sm:px-8 sm:pt-8">
        <h2 id="events" className="sr-only">
          Next events
        </h2>
        {events.length === 0 ? (
          <p className="py-16 text-center text-lg text-mist">
            No events are on sale. New ones appear here when they are announced.
          </p>
        ) : (
          <ul className="flex flex-wrap justify-center gap-x-10 gap-y-14">
            {events.map((event, index) => (
              <Poster key={event.id} event={event} index={index} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Poster({ event, index }: { event: EventSummary; index: number }) {
  const isSoldOut = event.ticketsLeft <= 0;
  const canBuy = event.status === 'on_sale' && !isSoldOut;
  return (
    <li
      data-show={event.artwork}
      className="group relative flex w-full max-w-120 min-w-0 animate-hang flex-col sm:w-[calc((100%-2.5rem)/2)] lg:w-[calc((100%-5rem)/3)]"
      style={{ animationDelay: `${450 + Math.min(index, 8) * 110}ms` }}
    >
      <div className="case">
        <div className="case-glass relative isolate flex aspect-[4/5] flex-col justify-between overflow-hidden rounded-sm p-4 sm:p-5">
          <PosterArt
            artwork={event.artwork}
            className="absolute inset-0 -z-10 size-full transition-[scale] duration-700 group-hover:scale-105"
          />
          <div className="absolute inset-x-0 bottom-0 -z-10 h-3/5 bg-linear-to-t from-pit via-pit/75 to-transparent" />
          <p className="w-fit rounded-sm bg-stock px-3 pt-2 pb-1.5 text-center font-display text-ink shadow-lg">
            <span className="block font-black text-4xl leading-none">{formatDay(event.startsAt)}</span>
            <span className="block font-bold text-lg leading-tight">{formatMonth(event.startsAt)}</span>
          </p>
          <div className="@container">
            <h3 className="wrap-anywhere sign text-[min(3.75rem,24cqw)]">
              <Link href={`/events/${event.id}`} className="after:absolute after:inset-0">
                {event.name}
              </Link>
            </h3>
          </div>
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-4 px-1 pt-5">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
          <p>
            <span className="block font-bold">
              {event.room}, {event.city}
            </span>
            <time dateTime={event.startsAt} className="text-mist">
              {formatDate(event.startsAt)} at {formatTime(event.startsAt)}
            </time>
          </p>
          <p className="font-black font-display text-2xl leading-snug">{describePrice(event)}</p>
        </div>
        <div className="mt-auto space-y-3">
          <p className="text-mist">{describeSale(event, isSoldOut)}</p>
          <span
            aria-hidden="true"
            className={`button w-full ${canBuy ? 'button-main group-hover:bg-stock' : 'button-quiet group-hover:bg-velvet'}`}
          >
            {canBuy ? 'Choose seats' : 'See the room'}
          </span>
        </div>
      </div>
    </li>
  );
}

const describePrice = ({ lowestPriceCents, highestPriceCents }: EventSummary) =>
  lowestPriceCents === highestPriceCents
    ? formatMoney(lowestPriceCents)
    : `${formatMoney(lowestPriceCents)} to ${formatMoney(highestPriceCents)}`;

function describeSale({ status, salesOpenAt, ticketsLeft, totalTickets }: EventSummary, isSoldOut: boolean) {
  if (status === 'closed') return 'The sale has ended';
  if (status === 'scheduled') return `On sale from ${formatMoment(salesOpenAt)}`;
  if (isSoldOut) return 'Sold out. Seats can still come back';
  return `${ticketsLeft.toLocaleString('en-US')} of ${formatCount(totalTickets, 'ticket')} left`;
}
