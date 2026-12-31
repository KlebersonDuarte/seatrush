'use client';

import { AnimatePresence, motion } from 'motion/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiProblem, api, hasCode, messageOf } from '@/lib/api';
import { formatCount, formatMoment, formatMoney, formatWait } from '@/lib/format';
import { findBestSeats, layOutRoom, type PlacedSeat, seatName } from '@/lib/room';
import { loadChoices, saveChoices } from '@/lib/tab-storage';
import type { EventDetails, MapSeat, PriceType, Reservation } from '@/lib/types';
import { type LiveState, useLiveRoom } from '@/lib/use-live-room';
import { useCountdown, useReturn } from '@/lib/use-time';
import { Fader } from './fader';
import { MessagePage } from './message-page';
import { type Message, Notice } from './notice';
import { RoomMap } from './room-map';
import type { SeatLook } from './seat-shapes';

const COUNTS = [1, 2, 3, 4, 5, 6];
const MOST_SEATS = COUNTS.length;
const RESERVATION_TIME = 300;

const LIVE_NOTICE: Partial<Record<LiveState, string>> = {
  offline: 'Live updates paused. Your choices are kept and the map is read again every few seconds.',
  paused: 'The sale is paused for a moment. Your choices are kept, so wait here.',
};

export function SeatPicker({ event, seats }: { event: EventDetails; seats: MapSeat[] }) {
  const router = useRouter();
  const room = useLiveRoom(event, seats);
  const layout = useMemo(() => layOutRoom(seats, event.areas), [seats, event.areas]);
  const places = useMemo(
    () => new Map(layout.rows.flatMap((row) => row.seats).map((seat) => [seat.id, seat])),
    [layout],
  );
  const [choices, setChoices] = useState<ReadonlyMap<string, PriceType>>(new Map());
  const [reservation, setReservation] = useState<Reservation | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const { statuses } = room;

  const readReservation = useCallback(async () => {
    const current = await api.readReservation(event.id).catch(() => undefined);
    if (current !== undefined) setReservation(current);
    return current;
  }, [event.id]);

  useEffect(() => {
    const saved = [...loadChoices(event.id)].filter(([id]) => places.has(id)).slice(0, MOST_SEATS);
    if (saved.length > 0) setChoices(new Map(saved));
    void readReservation();
  }, [event.id, places, readReservation]);

  useReturn(() => {
    void readReservation();
    router.refresh();
  });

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

  const toggle = (seat: PlacedSeat) => {
    if (reservation)
      return setMessage({ text: 'Your seats are already reserved. Release them to choose other ones.' });
    if (event.status !== 'on_sale') return;
    if (choices.has(seat.id)) {
      const next = new Map(choices);
      next.delete(seat.id);
      setMessage(null);
      return change(next);
    }
    if (statuses.has(seat.id)) {
      const reason = statuses.get(seat.id) === 'sold' ? 'is sold' : 'is with someone who is still deciding';
      return setMessage({ text: `${seatName(seat)} ${reason}. Choose another seat.` });
    }
    if (choices.size === MOST_SEATS)
      return setMessage({
        text: `Each purchase has up to ${MOST_SEATS} seats. Remove one to choose another.`,
      });
    setMessage(null);
    change(new Map(choices).set(seat.id, 'full'));
  };

  const suggest = (count: number, area: string) => {
    const best = findBestSeats(layout, ({ id }) => !statuses.has(id), count, area || undefined);
    if (!best)
      return setMessage({ text: `There are not ${count} free seats here. Try fewer seats or another area.` });
    change(new Map(best.seats.map(({ id }) => [id, 'full'])));
    setMessage({
      text: best.together
        ? `Best seats found: ${best.seats.map(seatName).join(', ')}.`
        : `No ${count} seats together. These are the closest: ${best.seats.map(seatName).join(', ')}.`,
    });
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

  const endReservation = async () => {
    if ((await readReservation()) === null)
      setMessage({
        text: 'The time ended and your seats are free for everyone again. Choose again if you want.',
      });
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

  if (room.state === 'gone')
    return (
      <MessagePage title="This event left the program">
        <p>It was removed while you were here. Nothing was charged.</p>
        <Link href="/" className="button button-main">
          See the events
        </Link>
      </MessagePage>
    );

  const total = [...choices].reduce((sum, [id, type]) => {
    const seat = places.get(id);
    return sum + (seat ? priceOf(seat, type) : 0);
  }, 0);
  const connection = LIVE_NOTICE[room.state];

  return (
    <div className="flex flex-col gap-5 px-4 sm:px-8 lg:grid lg:h-[calc(100dvh-4rem)] lg:min-h-[44rem] lg:grid-cols-[minmax(0,1fr)_23rem] lg:grid-rows-[auto_minmax(0,1fr)_auto] lg:gap-x-8 xl:grid-cols-[minmax(0,1fr)_26rem]">
      <section className="lg:col-start-2">
        <h1 className="wrap-anywhere text-[min(3rem,15vw)]">{event.name}</h1>
        <p className="mt-2">
          {event.room}, {event.city}
        </p>
        <p>
          <time dateTime={event.startsAt}>{formatMoment(event.startsAt)}</time>
        </p>
        <TicketCount event={event} left={room.ticketsLeft} halfLeft={room.halfPriceTicketsLeft} />
      </section>

      <section
        aria-label="Seat map"
        className="flex min-h-0 flex-col gap-3 lg:col-start-1 lg:row-span-3 lg:row-start-1"
      >
        <Notice message={connection ? { text: connection, isProblem: true } : null} />
        <div className="flex min-h-0 flex-1 flex-col [&>*]:flex-1">
          <RoomMap layout={layout} areas={event.areas} lookOf={lookOf} lit={lit} onToggle={toggle} />
        </div>
      </section>

      <section
        aria-label="Your seats"
        className="min-h-0 space-y-5 lg:col-start-2 lg:overflow-y-auto lg:pr-1"
      >
        <Notice message={message} />
        {event.status === 'scheduled' ? (
          <Opening event={event} onOpen={() => router.refresh()} />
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
        ) : (
          <>
            <BestSeats event={event} onSuggest={suggest} />
            <ChosenSeats
              choices={choices}
              places={places}
              priceOf={priceOf}
              onType={(id, type) => change(new Map(choices).set(id, type))}
              onRemove={toggle}
            />
          </>
        )}
      </section>

      {event.status === 'on_sale' && !reservation && (
        <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 bg-pit px-4 py-3 sm:-mx-8 sm:px-8 lg:static lg:col-start-2 lg:mx-0 lg:mb-4 lg:rounded-lg lg:px-5 lg:py-4">
          <p>
            <span className="block text-mist text-sm">Total</span>
            <span className="font-black font-display text-3xl leading-none tabular-nums">
              {formatMoney(total)}
            </span>
          </p>
          <button
            type="button"
            className="button button-main"
            disabled={choices.size === 0 || isBusy}
            onClick={reserve}
          >
            {isBusy
              ? 'Reserving'
              : choices.size === 0
                ? 'Choose a seat'
                : `Reserve ${formatCount(choices.size, 'seat')}`}
          </button>
        </div>
      )}
    </div>
  );
}

function TicketCount({ event, left, halfLeft }: { event: EventDetails; left: number; halfLeft: number }) {
  if (left <= 0)
    return (
      <p className="mt-3 font-bold text-tungsten">Sold out. A seat that comes back appears on the map.</p>
    );
  return (
    <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-2">
      <div>
        <dt className="text-mist text-sm">Tickets left</dt>
        <dd className="font-bold tabular-nums">
          {left.toLocaleString('en-US')} of {event.totalTickets.toLocaleString('en-US')}
        </dd>
      </div>
      <div>
        <dt className="text-mist text-sm">Half price left</dt>
        <dd className="font-bold tabular-nums">
          {halfLeft > 0
            ? `${halfLeft.toLocaleString('en-US')} of ${event.halfPriceTickets.toLocaleString('en-US')}`
            : 'None now'}
        </dd>
      </div>
    </dl>
  );
}

function Opening({ event, onOpen }: { event: EventDetails; onOpen: () => void }) {
  const source = useMemo(
    () => ({ secondsLeft: (Date.parse(event.salesOpenAt) - Date.parse(event.now)) / 1000 }),
    [event.salesOpenAt, event.now],
  );
  const left = useCountdown(source, onOpen);
  return (
    <div>
      <p className="text-mist">The sale opens in</p>
      <p role="timer" className="font-black font-display text-5xl text-tungsten tabular-nums">
        {formatWait(left)}
      </p>
      <p className="mt-2">
        {formatMoment(event.salesOpenAt)}. You can look around the room now, and this page opens by itself.
      </p>
    </div>
  );
}

function BestSeats({
  event,
  onSuggest,
}: {
  event: EventDetails;
  onSuggest: (count: number, area: string) => void;
}) {
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={(submit) => {
        submit.preventDefault();
        const data = new FormData(submit.currentTarget);
        onSuggest(Number(data.get('count')), String(data.get('area') ?? ''));
      }}
    >
      <h2 className="w-full text-2xl">Find the best seats together</h2>
      <label className="min-w-20 flex-1">
        <span className="text-mist text-sm">Seats</span>
        <select name="count" defaultValue="2" className="field">
          {COUNTS.map((count) => (
            <option key={count}>{count}</option>
          ))}
        </select>
      </label>
      <label className="min-w-28 flex-2">
        <span className="text-mist text-sm">Area</span>
        <select name="area" className="field">
          <option value="">Any area</option>
          {event.areas.map(({ area }) => (
            <option key={area}>{area}</option>
          ))}
        </select>
      </label>
      <button type="submit" className="button button-quiet">
        Find
      </button>
    </form>
  );
}

function ChosenSeats({
  choices,
  places,
  priceOf,
  onType,
  onRemove,
}: {
  choices: ReadonlyMap<string, PriceType>;
  places: ReadonlyMap<string, PlacedSeat>;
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
      <h2 className="text-2xl">Your seats</h2>
      {chosen.length === 0 && (
        <p className="mt-2 text-mist">Choose up to {MOST_SEATS} seats on the map. The light follows you.</p>
      )}
      <ul className="mt-3 space-y-2">
        <AnimatePresence initial={false}>
          {chosen.map(({ seat, type }) => (
            <motion.li
              key={seat.id}
              layout
              initial={{ opacity: 0, x: 24 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 24 }}
              transition={{ duration: 0.2 }}
              className="flex flex-wrap items-center gap-2 border-tungsten border-l-4 bg-pit py-1.5 pr-1.5 pl-3"
            >
              <span className="min-w-20 flex-1 font-bold font-display text-2xl leading-tight">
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
                className="button button-quiet px-3 text-sm"
                aria-label={`Remove ${seatName(seat)}`}
                onClick={() => onRemove(seat)}
              >
                Remove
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
