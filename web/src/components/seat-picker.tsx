'use client';

import { AnimatePresence, motion } from 'motion/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ReactNode, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { ApiProblem, api, hasCode, messageOf } from '@/lib/api';
import { formatClock, formatCount, formatMoment, formatMoney, formatWait } from '@/lib/format';
import { findBestSeats, findGroupAt, layOutRoom, type PlacedSeat, seatName } from '@/lib/room';
import { loadChoices, saveChoices } from '@/lib/tab-storage';
import type { EventDetails, MapSeat, PriceType, Reservation } from '@/lib/types';
import type { Line } from '@/lib/use-line';
import { type LiveState, useLiveRoom } from '@/lib/use-live-room';
import { useReady } from '@/lib/use-ready';
import { secondsUntil, useCountdown, useInsistence, useReturn } from '@/lib/use-time';
import { Fader } from './fader';
import { RemovedEvent } from './message-page';
import { type Message, Notice } from './notice';
import { RoomMap } from './room-map';
import type { SeatLook } from './seat-shapes';
import { ShowBanner } from './show-banner';
import { ShowName } from './show-name';

const COUNTS = [1, 2, 3, 4, 5, 6];
const MOST_SEATS = COUNTS.length;
const RESERVATION_TIME = 300;

const LIVE_NOTICE: Partial<Record<LiveState, string>> = {
  offline: 'Live updates paused. Your choices are kept and the map is read again every few seconds.',
  paused: 'The sale is paused for a moment. Your choices are kept, so wait here.',
};

const ENTRY_PAUSED =
  'The organizer paused the sale for a moment. Keep your choices here and reserve them when it returns.';

async function explainEnd(reservationId: string) {
  const order = await api.readOrder(reservationId).catch(() => null);
  if (order?.status === 'paid')
    return 'The payment was approved and the seats are yours. See them in My tickets.';
  if (order?.status === 'released') return 'You released these seats. They are free for everyone again.';
  const isOver = order?.status === 'expired' || order?.status === 'reserved';
  if (isOver && (!order.paymentStatus || order.paymentStatus === 'declined'))
    return 'The time ended and your seats are free for everyone again. Choose again if you want.';
  return 'Your reservation ended.';
}

type Admission = Extract<Line, { stage: 'checking' | 'inside' | 'not_open' }>;

export function SeatPicker({
  event,
  seats,
  line,
  problem,
  onReturn,
  onTimeOver,
}: {
  event: EventDetails;
  seats: MapSeat[];
  line: Admission;
  problem: string | null;
  onReturn: () => void;
  onTimeOver: () => void;
}) {
  const router = useRouter();
  const isReady = useReady();
  const room = useLiveRoom(event, seats);
  const layout = useMemo(() => layOutRoom(seats, event.areas), [seats, event.areas]);
  const places = useMemo(
    () => new Map(layout.rows.flatMap((row) => row.seats).map((seat) => [seat.id, seat])),
    [layout],
  );
  const [choices, setChoices] = useState<ReadonlyMap<string, PriceType>>(new Map());
  const [count, setCount] = useState(1);
  const [reservation, setReservation] = useState<Reservation | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const map = useRef<HTMLElement>(null);
  const hasRestored = useRef(false);
  const { statuses } = room;

  const isOpeningNew = Date.parse(room.salesOpenAt) !== Date.parse(event.salesOpenAt);
  const readOpening = useEffectEvent(() => {
    router.refresh();
    if (line.stage === 'not_open') onReturn();
  });
  useEffect(() => {
    if (isOpeningNew) readOpening();
  }, [isOpeningNew]);

  const readReservation = useCallback(async () => {
    const current = await api.readReservation(event.id).catch(() => undefined);
    if (current !== undefined) setReservation(current);
    return current;
  }, [event.id]);

  useEffect(() => {
    void readReservation();
    if (hasRestored.current) return;
    hasRestored.current = true;
    const saved = [...loadChoices(event.id)].filter(([id]) => places.has(id)).slice(0, MOST_SEATS);
    if (saved.length > 0) {
      setChoices(new Map(saved));
      setCount(saved.length);
    }
  }, [event.id, places, readReservation]);

  const checkReservation = async () => {
    const before = reservation;
    const current = await readReservation();
    if (before && current === null) setMessage({ text: await explainEnd(before.id) });
    return current;
  };

  // Without an answer there is no connection, and a refresh would replace this page with the error of the browser.
  useReturn(async () => {
    if ((await checkReservation()) !== undefined) router.refresh();
  });

  const openSale = useInsistence(async () => {
    if ((await readReservation()) === undefined) return false;
    router.refresh();
    return true;
  });
  const endReservation = useInsistence(async () => (await checkReservation()) !== undefined);

  const change = (next: ReadonlyMap<string, PriceType>) => {
    setChoices(next);
    saveChoices(event.id, next);
  };

  const lost = isBusy ? '' : [...choices.keys()].filter((id) => statuses.has(id)).join(' ');
  useEffect(() => {
    if (!lost) return;
    let isStale = false;
    void readReservation().then((current) => {
      if (isStale) return;
      const ids = lost.split(' ');
      setChoices((before) => {
        const next = new Map([...before].filter(([id]) => !ids.includes(id)));
        saveChoices(event.id, next);
        return next;
      });
      if (current?.seats.some(({ seatId }) => ids.includes(seatId))) return;
      const names = ids.flatMap((id) => places.get(id) ?? []).map(seatName);
      setMessage({ text: `Someone was faster and took ${names.join(', ')}. Your other choices are kept.` });
    });
    return () => {
      isStale = true;
    };
  }, [lost, event.id, places, readReservation]);

  const reserved = new Set(reservation?.seats.map(({ seatId }) => seatId));
  const lookOf = (id: string): SeatLook => {
    if (choices.has(id) || reserved.has(id)) return 'mine';
    const status = statuses.get(id);
    return status === 'sold' ? 'sold' : status === 'held' ? 'held' : 'free';
  };
  const lit = [...(reservation ? reserved : choices.keys())].flatMap((id) => places.get(id) ?? []);

  const priceOf = (seat: PlacedSeat, type: PriceType) => {
    const area = event.areas.find(({ area }) => area === seat.area);
    return (type === 'full' ? area?.fullPriceCents : area?.halfPriceCents) ?? 0;
  };

  const isOpen = (seat: PlacedSeat) => !statuses.has(seat.id);

  const placePeople = (seats: PlacedSeat[], people = count) => {
    const types = [...choices.values()];
    change(new Map(seats.map(({ id }, index) => [id, choices.get(id) ?? types[index] ?? 'full'])));
    setCount(people);
  };

  const toggle = (chosen: PlacedSeat) => {
    if (reservation)
      return setMessage({ text: 'Your seats are already reserved. Release them to choose other ones.' });
    if (event.status !== 'on_sale' || line.stage !== 'inside') return;
    if (choices.has(chosen.id)) {
      const next = new Map(choices);
      next.delete(chosen.id);
      setMessage(null);
      return change(next);
    }
    if (statuses.has(chosen.id)) {
      const reason = statuses.get(chosen.id) === 'sold' ? 'is sold' : 'is with someone who is still deciding';
      return setMessage({ text: `${seatName(chosen)} ${reason}. Choose another seat.` });
    }
    setMessage(null);
    const missing = count - choices.size;
    if (choices.size > 0 && missing > 0) {
      const group = findGroupAt(layout, chosen, missing, (other) => isOpen(other) && !choices.has(other.id));
      return placePeople([...lit, ...group]);
    }
    const group = findGroupAt(layout, chosen, count, isOpen);
    placePeople(group);
    if (group.length < count)
      setMessage({
        text: `Only ${formatCount(group.length, 'seat')} together here. Tap another seat for the other ${formatCount(count - group.length, 'person', 'people')}.`,
      });
  };

  const changeCount = (people: number) => {
    setMessage(null);
    const [first] = lit;
    if (!first) return setCount(people);
    if (people <= lit.length) return placePeople(lit.slice(0, people), people);
    const group = findGroupAt(layout, first, people, isOpen);
    const isWhole = group.length === people && lit.every((other) => group.includes(other));
    placePeople(isWhole ? group : lit, people);
  };

  const suggest = (area: string) => {
    const best = findBestSeats(layout, isOpen, count, area || undefined);
    if (!best)
      return setMessage({
        text: `There are not ${count} free seats here. Try fewer people or another area.`,
      });
    placePeople(best.seats);
    setMessage({
      text: best.together
        ? `Best seats found: ${best.seats.map(seatName).join(', ')}.`
        : `No ${count} seats together. These are the closest: ${best.seats.map(seatName).join(', ')}.`,
      isQuiet: best.together,
    });
    const isStill = matchMedia('(prefers-reduced-motion: reduce)').matches;
    map.current?.scrollIntoView({ block: 'nearest', behavior: isStill ? 'instant' : 'smooth' });
  };

  const reserve = async () => {
    if (isBusy) return;
    setIsBusy(true);
    setMessage(null);
    try {
      setReservation(await api.reserve(event.id, choices));
      change(new Map());
      router.push(`/events/${event.id}/checkout`);
    } catch (error) {
      if (hasCode(error, 'turn_required')) return onReturn();
      setMessage({ text: explain(error), isProblem: true });
      if (error instanceof ApiProblem && error.details.seatIds) {
        const taken = new Set(error.details.seatIds);
        change(new Map([...choices].filter(([id]) => !taken.has(id))));
      }
      if (hasCode(error, 'reservation_exists')) await readReservation();
      if (hasCode(error, 'unknown_seat')) change(new Map());
      if (hasCode(error, 'unknown_seat', 'sale_not_open', 'sale_closed', 'not_found')) router.refresh();
    } finally {
      setIsBusy(false);
    }
  };

  const explain = (error: unknown) => {
    if (!(error instanceof ApiProblem)) return messageOf(error);
    const names = error.details.seatIds?.flatMap((id) => places.get(id) ?? []).map(seatName);
    if (names?.length) return `Someone was faster and took ${names.join(', ')}. Your other choices are kept.`;
    if (error.details.reserveReleasedAt)
      return `The remaining tickets are kept for half price until ${formatMoment(error.details.reserveReleasedAt)}. After that, any price can use them.`;
    if (error.code === 'half_price_sold_out')
      return 'There are not enough half-price tickets left. Change some seats to full price or senior.';
    return error.message;
  };

  const release = async () => {
    setIsBusy(true);
    try {
      await api.release(event.id);
      setReservation(null);
      setMessage({ text: 'Seats released. They are free for everyone again.' });
    } catch (error) {
      setMessage({ text: messageOf(error), isProblem: true });
      await readReservation();
    } finally {
      setIsBusy(false);
    }
  };

  if (room.state === 'gone') return <RemovedEvent />;

  const total = [...choices].reduce((sum, [id, type]) => {
    const seat = places.get(id);
    return sum + (seat ? priceOf(seat, type) : 0);
  }, 0);
  const isPaused = room.entryPaused && !event.hasLine && event.status === 'on_sale' && !reservation;
  const connection = LIVE_NOTICE[room.state] ?? (isPaused ? ENTRY_PAUSED : undefined);
  const missing = count - choices.size;
  const canTouchMap = isReady && line.stage !== 'checking';
  const isChoosing = event.status === 'on_sale' && line.stage === 'inside' && !reservation;

  return (
    <div
      data-page-show={event.artwork}
      className="mx-auto grid max-w-[128rem] gap-6 px-4 sm:px-8 md:grid-cols-2 lg:h-[calc(100dvh-4.5rem)] lg:min-h-[52rem] lg:grid-cols-[minmax(0,1fr)_25rem] lg:grid-rows-[auto_auto_minmax(0,1fr)_auto] lg:gap-x-8 lg:gap-y-5 xl:grid-cols-[minmax(0,1fr)_29rem]"
    >
      <ShowBanner
        artwork={event.artwork}
        className="-mx-4 min-h-64 min-w-0 px-4 pt-24 pb-5 sm:mx-0 sm:rounded-xl sm:px-6 lg:col-start-2 lg:min-h-40 lg:pt-6 lg:pb-4"
      >
        <ShowName as="h1" name={event.name} className="[--largest:3.5rem]" />
        <p className="mt-2 flex flex-wrap gap-x-4">
          <span className="font-bold">
            {event.room}, {event.city}
          </span>
          <time dateTime={event.startsAt}>{formatMoment(event.startsAt)}</time>
        </p>
        <TicketCount event={event} left={room.ticketsLeft} halfLeft={room.halfPriceTicketsLeft} />
      </ShowBanner>

      <section aria-label="Sale" className="min-w-0 lg:col-start-2">
        {event.status === 'scheduled' ? (
          <Opening
            event={event}
            waitingRoomAt={line.stage === 'not_open' ? line.opensAt : null}
            onOpen={line.stage === 'not_open' ? onReturn : openSale}
          />
        ) : event.status === 'closed' ? (
          <p className="text-lg">The sale for this event has ended.</p>
        ) : reservation ? (
          <Reserved
            eventId={event.id}
            reservation={reservation}
            isBusy={isBusy}
            onRelease={release}
            onEnd={endReservation}
          />
        ) : line.stage === 'inside' ? (
          <Party event={event} count={count} onCount={changeCount} onSuggest={suggest}>
            {line.stay && <Stay stay={line.stay} onEnd={onTimeOver} />}
          </Party>
        ) : (
          <p className="text-lg text-mist">{problem ?? 'Checking if there is a line at the door.'}</p>
        )}
        {event.status === 'scheduled' && (
          <div className="mt-3">
            <Notice message={problem ? { text: problem, isProblem: true } : null} />
          </div>
        )}
      </section>

      <section
        ref={map}
        aria-label="Seat map"
        className="scroll-mb-36 flex min-h-0 min-w-0 flex-col gap-3 md:col-span-2 lg:col-span-1 lg:col-start-1 lg:row-span-4 lg:row-start-1 lg:pb-5"
      >
        <Notice message={connection ? { text: connection, isProblem: true } : null} />
        <div
          data-waiting={!canTouchMap || undefined}
          inert={!canTouchMap}
          className="flex min-h-0 flex-1 flex-col transition-[filter] duration-500 data-waiting:grayscale [&>*]:flex-1"
        >
          <RoomMap layout={layout} areas={event.areas} lookOf={lookOf} lit={lit} onToggle={toggle} />
        </div>
      </section>

      <section
        aria-label="Your seats"
        className="min-h-0 min-w-0 md:col-span-2 lg:col-span-1 lg:col-start-2 lg:overflow-y-auto lg:pr-1"
      >
        {isChoosing && (
          <ChosenSeats
            choices={choices}
            places={places}
            count={count}
            priceOf={priceOf}
            onType={(id, type) => change(new Map(choices).set(id, type))}
            onRemove={toggle}
          />
        )}
      </section>

      <div className="sticky bottom-0 z-10 -mx-4 min-w-0 sm:-mx-8 md:col-span-2 lg:static lg:col-span-1 lg:col-start-2 lg:mx-0 lg:pb-5">
        <Notice message={message} />
        {isChoosing && (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 bg-stock px-4 py-3 text-ink sm:px-8 lg:rounded-xl lg:px-5 lg:py-4">
            <p>
              <span className="block text-sm">
                {choices.size === 0 ? 'Total' : `Total for ${formatCount(choices.size, 'seat')}`}
              </span>
              <span className="font-black font-display text-4xl leading-none tabular-nums">
                {formatMoney(total)}
              </span>
            </p>
            <button
              type="button"
              className="button button-ink"
              disabled={missing > 0 || isBusy || isPaused}
              onClick={reserve}
            >
              {isBusy
                ? 'Reserving'
                : missing > 0
                  ? `Choose ${choices.size > 0 ? `${missing} more` : formatCount(count, 'seat')}`
                  : `Reserve ${formatCount(count, 'seat')}`}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function TicketCount({ event, left, halfLeft }: { event: EventDetails; left: number; halfLeft: number }) {
  if (left <= 0)
    return (
      <p className="mt-3 font-bold text-tungsten">Sold out. A seat that comes back appears on the map.</p>
    );
  return (
    <p className="mt-1 flex flex-wrap gap-x-4 tabular-nums">
      <span>
        {left.toLocaleString('en-US')} of {event.totalTickets.toLocaleString('en-US')} tickets left
      </span>
      <span>{halfLeft > 0 ? `${halfLeft.toLocaleString('en-US')} at half price` : 'No half price now'}</span>
    </p>
  );
}

function Stay({ stay, onEnd }: { stay: { secondsLeft: number }; onEnd: () => void }) {
  const left = useCountdown(stay, onEnd);
  return (
    <p className="text-mist">
      You are inside. Time to choose:{' '}
      <span
        role="timer"
        className={`font-black font-display text-2xl tabular-nums ${left <= 60 ? 'text-tally' : 'text-haze'}`}
      >
        {formatClock(left)}
      </span>
    </p>
  );
}

function Opening({
  event,
  waitingRoomAt,
  onOpen,
}: {
  event: EventDetails;
  waitingRoomAt: string | null;
  onOpen: () => void;
}) {
  const opensAt = waitingRoomAt ?? event.salesOpenAt;
  const source = useMemo(() => ({ secondsLeft: secondsUntil(opensAt, event.now) }), [opensAt, event.now]);
  const left = useCountdown(source, onOpen);
  return (
    <div>
      <p className="text-mist">{waitingRoomAt ? 'The waiting room opens in' : 'The sale opens in'}</p>
      <p role="timer" className="font-black font-display text-5xl text-tungsten tabular-nums">
        {formatWait(left)}
      </p>
      <p className="mt-2">
        {waitingRoomAt
          ? `The sale opens on ${formatMoment(event.salesOpenAt)}. Everyone in the waiting room at that moment gets a place by a draw.`
          : `${formatMoment(event.salesOpenAt)}. You can look around the room now, and this page opens by itself.`}
      </p>
    </div>
  );
}

function Party({
  event,
  count,
  onCount,
  onSuggest,
  children,
}: {
  event: EventDetails;
  count: number;
  onCount: (count: number) => void;
  onSuggest: (area: string) => void;
  children?: ReactNode;
}) {
  return (
    <form
      className="space-y-4"
      onSubmit={(submit) => {
        submit.preventDefault();
        onSuggest(String(new FormData(submit.currentTarget).get('area') ?? ''));
      }}
    >
      {children}
      <fieldset>
        <legend className="font-display text-3xl font-extrabold">How many people are going?</legend>
        <p id="party-help" className="mt-1 text-mist">
          One seat for each person, up to {MOST_SEATS}.
        </p>
        <div className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(2.75rem,1fr))] gap-2">
          {COUNTS.map((people) => (
            <label
              key={people}
              className="relative flex min-h-12 cursor-pointer items-center justify-center rounded-md bg-velvet/50 font-black font-display text-2xl transition-[background-color,color,scale] duration-150 hover:bg-velvet active:scale-95 has-checked:bg-tungsten has-checked:text-ink has-focus-visible:outline-3 has-focus-visible:outline-phone has-focus-visible:outline-offset-3"
            >
              <input
                type="radio"
                name="count"
                value={people}
                checked={people === count}
                onChange={() => onCount(people)}
                aria-describedby="party-help"
                className="absolute inset-0 cursor-pointer opacity-0"
              />
              {people}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-32 flex-1">
          <span className="text-mist text-sm">Where in the room</span>
          <select name="area" className="field">
            <option value="">Any area</option>
            {event.areas.map(({ area, fullPriceCents }) => (
              <option key={area} value={area}>
                {area}, {formatMoney(fullPriceCents)}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="button button-main flex-auto">
          {count === 1 ? 'Find the best seat' : `Find the best ${count} seats`}
        </button>
      </div>
      <p className="text-mist">
        {count === 1
          ? 'Or tap the seat you want on the map.'
          : `Or tap the map, and the ${count} seats go there together.`}
      </p>
    </form>
  );
}

function ChosenSeats({
  choices,
  places,
  count,
  priceOf,
  onType,
  onRemove,
}: {
  choices: ReadonlyMap<string, PriceType>;
  places: ReadonlyMap<string, PlacedSeat>;
  count: number;
  priceOf: (seat: PlacedSeat, type: PriceType) => number;
  onType: (id: string, type: PriceType) => void;
  onRemove: (seat: PlacedSeat) => void;
}) {
  const chosen = [...choices].flatMap(([id, type]) => {
    const seat = places.get(id);
    return seat ? [{ seat, type }] : [];
  });
  return (
    <div>
      <h2 className="text-3xl">
        Your seats{' '}
        <span className="text-mist tabular-nums">
          {chosen.length} of {count}
        </span>
      </h2>
      {chosen.length === 0 && <p className="mt-1 text-mist">The light on the map shows your choice.</p>}
      <ul className="mt-3 grid gap-2 md:grid-cols-2 lg:grid-cols-1">
        <AnimatePresence initial={false} mode="popLayout">
          {chosen.map(({ seat, type }) => (
            <motion.li
              key={seat.id}
              layout
              initial={{ opacity: 0, x: 24 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 24 }}
              transition={{ duration: 0.2 }}
              className="flex flex-wrap items-center gap-2 rounded-md bg-pit p-2 pl-4"
            >
              <span className="min-w-26 flex-1 font-display font-extrabold text-2xl leading-tight">
                {seatName(seat)}
              </span>
              <select
                aria-label={`Price of ${seatName(seat)}`}
                className="field w-auto max-w-full flex-1 basis-40"
                value={type}
                onChange={(event) => onType(seat.id, event.target.value as PriceType)}
              >
                <option value="full">Full price, {formatMoney(priceOf(seat, 'full'))}</option>
                <option value="half">Half price, {formatMoney(priceOf(seat, 'half'))}</option>
                <option value="senior">Senior 60+, {formatMoney(priceOf(seat, 'senior'))}</option>
              </select>
              <button
                type="button"
                className="button button-quiet px-3"
                aria-label={`Remove ${seatName(seat)}`}
                onClick={() => onRemove(seat)}
              >
                <svg viewBox="0 0 16 16" className="size-4" aria-hidden="true">
                  <path
                    d="M3 3l10 10M13 3L3 13"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
    </div>
  );
}

function Reserved({
  eventId,
  reservation,
  isBusy,
  onRelease,
  onEnd,
}: {
  eventId: string;
  reservation: Reservation;
  isBusy: boolean;
  onRelease: () => void;
  onEnd: () => void;
}) {
  const left = useCountdown(reservation, onEnd);
  const isPaying = reservation.status === 'paying';
  return (
    <div className="animate-rise space-y-4">
      <h2 className="text-3xl">
        {isPaying
          ? 'Payment in progress'
          : `${formatCount(reservation.seats.length, 'seat')} reserved for you`}
      </h2>
      <p>{reservation.seats.map(seatName).join(', ')}</p>
      <Fader left={left} total={RESERVATION_TIME} label="The light goes out in" />
      <div className="flex flex-wrap gap-3">
        <Link
          href={isPaying ? `/orders/${reservation.id}` : `/events/${eventId}/checkout`}
          className="button button-main"
        >
          {isPaying ? 'See the payment' : 'Continue to payment'}
        </Link>
        {!isPaying && (
          <button type="button" className="button button-quiet" disabled={isBusy} onClick={onRelease}>
            Release seats
          </button>
        )}
      </div>
    </div>
  );
}
