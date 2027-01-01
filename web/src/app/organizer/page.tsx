import type { Metadata } from 'next';
import Link from 'next/link';
import { CUE_NAMES, CueLight, cueOf } from '@/components/organizer/cue-light';
import { Meter } from '@/components/organizer/meter';
import { PosterArt } from '@/components/poster-art';
import { ShowName } from '@/components/show-name';
import { readOwnEvents } from '@/lib/box-office';
import { formatCount, formatMoment, formatMoney } from '@/lib/format';
import type { OwnEvent } from '@/lib/types';

export const metadata: Metadata = { title: 'Your events' };

export default async function OrganizerPage() {
  const events = await readOwnEvents();
  return (
    <div className="mx-auto max-w-[96rem] px-4 pt-6 sm:px-8 sm:pt-10">
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <h1 className="title-big sign">Your events</h1>
        {events.length > 0 && <NewEventLink />}
      </div>
      {events.length === 0 ? (
        <div className="call-board mt-8 flex flex-col items-start gap-5 px-6 py-12 sm:px-12">
          <p className="max-w-[40ch] text-lg">
            The call board is empty. Publish your first show and it appears here and in the box office.
          </p>
          <NewEventLink />
        </div>
      ) : (
        <div className="call-board @container mt-8 p-[min(0.75rem,2vw)] sm:p-5">
          <ul className="grid gap-4">
            {events.map((event, index) => (
              <Strip key={event.id} event={event} index={index} />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

const NewEventLink = () => (
  <Link href="/organizer/new" className="button button-main min-h-12 px-7 text-lg">
    Publish a new event
  </Link>
);

function Strip({ event, index }: { event: OwnEvent; index: number }) {
  const cue = cueOf(event.status, event.entryPaused);
  return (
    <li
      data-show={event.artwork}
      className="strip group relative isolate flex animate-rise flex-wrap gap-4 overflow-hidden p-[min(0.75rem,3vw)] @xl:grid @xl:grid-cols-[7rem_minmax(0,1fr)] @xl:gap-x-6 @4xl:grid-cols-[7rem_minmax(0,1.5fr)_minmax(0,1fr)_minmax(9rem,auto)] @4xl:items-center @4xl:pr-8"
      style={{ animationDelay: `${Math.min(index, 8) * 60}ms`, animationFillMode: 'backwards' }}
    >
      <PosterArt
        artwork={event.artwork}
        className="aspect-[4/5] w-[min(5.5rem,26vw)] shrink-0 self-start @4xl:self-center rounded-sm @xl:w-full transition-[scale] duration-500 group-hover:scale-105 @xl:row-span-2 @4xl:row-span-1"
      />
      <div className="min-w-0 flex-1 basis-28 self-center">
        <ShowName as="h2" name={event.name} className="[--largest:2.25rem]">
          <Link href={`/organizer/events/${event.id}`} className="after:absolute after:inset-0">
            {event.name}
          </Link>
        </ShowName>
        <p className="mt-1.5 text-mist">
          {event.room}, {event.city}. {formatMoment(event.startsAt)}
        </p>
        <p className="mt-2.5 flex items-center gap-2.5 font-bold">
          <CueLight cue={cue} className="size-5 shrink-0" />
          <span>
            {CUE_NAMES[cue]}
            {cue === 'ready' && (
              <span className="font-normal text-mist">, opens {formatMoment(event.salesOpenAt)}</span>
            )}
          </span>
        </p>
      </div>
      <div className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-end gap-5 @xl:col-span-1 @xl:col-start-2 @4xl:contents">
        <div className="min-w-0">
          <p className="mb-2">
            <span className="font-black font-display text-[min(1.875rem,8vw)] tabular-nums">
              {event.ticketsSold.toLocaleString('en-US')}
            </span>{' '}
            of {formatCount(event.totalTickets, 'ticket')} sold
          </p>
          <Meter sold={event.ticketsSold} total={event.totalTickets} />
        </div>
        <p className="text-right">
          <span className="block font-black font-display text-[min(1.875rem,8vw)] tabular-nums">
            {formatMoney(event.revenueCents)}
          </span>
          <span className="text-mist">in sales</span>
        </p>
      </div>
    </li>
  );
}
