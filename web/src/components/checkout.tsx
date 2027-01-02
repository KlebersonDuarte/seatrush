'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type SubmitEvent, useCallback, useEffect, useRef, useState } from 'react';
import { api, hasCode, messageOf } from '@/lib/api';
import { formatMoment, formatMoney } from '@/lib/format';
import { seatName } from '@/lib/room';
import { forgetPaymentKey, paymentKey } from '@/lib/tab-storage';
import type { EventDetails, PaymentScenario, PaymentStatus, PriceType, Reservation } from '@/lib/types';
import { useCountdown, useInsistence, useReturn } from '@/lib/use-time';
import { Fader } from './fader';
import { MessagePage } from './message-page';
import { type Message, Notice } from './notice';
import { ShowBanner } from './show-banner';
import { ShowName } from './show-name';

const RESERVATION_TIME = 300;

export const PRICE_NAMES: Record<PriceType, string> = {
  full: 'Full price',
  half: 'Half price',
  senior: 'Senior',
};

const WITHOUT_CHARGE: (PaymentStatus | null)[] = [null, 'declined', 'not_sent'];

const SCENARIOS: [PaymentScenario, string, string][] = [
  ['approve', 'Approve', 'The tickets arrive in a moment.'],
  ['decline', 'Decline', 'You can try again while the light is on.'],
  ['repeat', 'Answer several times', 'You are still charged only once.'],
  ['late', 'Answer too late', 'The seats go back on sale and the money is returned.'],
  ['silent', 'Never answer', 'The seats go back on sale when the time ends.'],
];

export function Checkout({ event }: { event: EventDetails }) {
  const router = useRouter();
  const [reservation, setReservation] = useState<Reservation | null | undefined>(undefined);
  const [message, setMessage] = useState<Message | null>(null);
  const [failure, setFailure] = useState<Message | null>(null);
  const [isPaying, setIsPaying] = useState(false);
  const [hasTickets, setHasTickets] = useState(false);
  const known = useRef<string>(undefined);

  // A payment whose answer was lost may be approved already, so the order is asked before saying that nothing is left.
  const end = useCallback(async () => {
    const order = known.current ? await api.readOrder(known.current) : null;
    if (order && !WITHOUT_CHARGE.includes(order.paymentStatus)) return router.replace(`/orders/${order.id}`);
    const orders = order ? [] : await api.listOrders();
    setHasTickets(orders.some(({ eventId, status }) => eventId === event.id && status === 'paid'));
    setReservation(null);
  }, [event.id, router]);

  const read = useCallback(async () => {
    try {
      const current = await api.readReservation(event.id);
      if (current?.status === 'paying') router.replace(`/orders/${current.id}`);
      else if (current) {
        known.current = current.id;
        setReservation(current);
      } else await end();
      setFailure(null);
      return true;
    } catch (error) {
      setFailure({ text: messageOf(error), isProblem: true });
      return false;
    }
  }, [event.id, router, end]);

  useEffect(() => void read(), [read]);
  useReturn(read);
  const left = useCountdown(reservation ?? null, useInsistence(read));

  if (reservation === undefined)
    return (
      <div className="px-4 pt-10 sm:px-8">
        <h1 className="title-big">Payment</h1>
        <div className="mt-6 max-w-xl space-y-4">
          <Notice message={failure} />
          {failure ? (
            <button type="button" className="button button-main" onClick={read}>
              Try again
            </button>
          ) : (
            <p className="animate-breathe text-mist">Looking for your seats</p>
          )}
        </div>
      </div>
    );

  if (reservation === null && hasTickets)
    return (
      <MessagePage title="Your tickets are ready">
        <p>You already bought tickets for {event.name}, and nothing is waiting for payment.</p>
        <Link href="/orders" className="button button-main">
          See my tickets
        </Link>
        <Link href={`/events/${event.id}`} className="button button-quiet">
          Choose more seats
        </Link>
      </MessagePage>
    );

  if (reservation === null)
    return (
      <MessagePage title="The light went out">
        <p>
          You have no seats reserved for {event.name}. If the time ended, they are free for everyone again.
        </p>
        <Link href={`/events/${event.id}`} className="button button-main">
          Choose seats
        </Link>
      </MessagePage>
    );

  const pay = async (submit: SubmitEvent<HTMLFormElement>) => {
    submit.preventDefault();
    if (isPaying) return;
    const data = new FormData(submit.currentTarget);
    const name = String(data.get('name')).trim();
    if (!name) return setMessage({ text: 'Type the name that goes on the tickets.', isProblem: true });
    setIsPaying(true);
    setMessage(null);
    try {
      const key = paymentKey(reservation.id);
      const order = await api.pay(event.id, key, name, data.get('scenario') as PaymentScenario);
      forgetPaymentKey(reservation.id);
      router.push(`/orders/${order.id}`);
    } catch (error) {
      setIsPaying(false);
      if (hasCode(error, 'payment_in_progress')) return router.push(`/orders/${reservation.id}`);
      if (hasCode(error, 'reservation_expired', 'not_found', 'buyer_session_required')) return void read();
      setMessage({ text: messageOf(error), isProblem: true });
    }
  };

  const release = async () => {
    setIsPaying(true);
    try {
      await api.release(event.id);
      router.push(`/events/${event.id}`);
    } catch (error) {
      setIsPaying(false);
      setMessage({ text: messageOf(error), isProblem: true });
      await read();
    }
  };

  const hasDiscount = reservation.seats.some(({ priceType }) => priceType !== 'full');

  return (
    <form
      onSubmit={pay}
      data-page-show={event.artwork}
      className="mx-auto flex max-w-[96rem] flex-col gap-x-14 gap-y-7 px-4 sm:px-8 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,28rem)] lg:grid-rows-[auto_1fr] lg:pt-8"
    >
      <div className="sticky top-0 z-10 -mx-4 bg-house px-4 py-3 sm:-mx-8 sm:px-8 lg:static lg:col-start-2 lg:mx-0 lg:p-0">
        <Fader left={left} total={RESERVATION_TIME} label="The light goes out in" />
      </div>
      <div className="min-w-0 space-y-7 lg:col-start-1 lg:row-span-2 lg:row-start-1">
        <header>
          <h1 className="title-big sign">Pay for your seats</h1>
          <p className="mt-3 max-w-[52ch] text-lg text-mist">
            They are held for you while the lights are on. One light goes out every minute.
          </p>
        </header>
        <label className="block max-w-xl">
          <span className="font-bold">Name on the tickets</span>
          <input name="name" className="field mt-1" required maxLength={100} autoComplete="name" />
          <span className="text-mist text-sm">This is a demonstration, so an invented name works.</span>
        </label>
        {hasDiscount && (
          <label className="flex max-w-xl items-start gap-3 rounded-md bg-pit p-4">
            <input type="checkbox" required className="mt-1 size-5 shrink-0 accent-tungsten" />
            <span>
              I declare that the people in these seats have the right to the discount and will show the proof
              at the door.
            </span>
          </label>
        )}
        <fieldset>
          <legend className="font-bold">How should the simulated bank answer?</legend>
          <p className="text-mist text-sm">
            No real money is involved. Each answer shows how the site reacts.
          </p>
          <div className="mt-3 grid max-w-3xl gap-2 sm:grid-cols-2">
            {SCENARIOS.map(([value, name, result], index) => (
              <label
                key={value}
                className="flex cursor-pointer items-start gap-3 rounded-md bg-velvet/25 p-4 transition-colors hover:bg-velvet/40 has-checked:bg-velvet/40 has-checked:outline-2 has-checked:outline-tungsten"
              >
                <input
                  type="radio"
                  name="scenario"
                  value={value}
                  defaultChecked={index === 0}
                  className="mt-1 size-5 shrink-0 accent-tungsten"
                />
                <span>
                  <span className="block font-bold">{name}</span>
                  <span className="text-mist text-sm">{result}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      </div>

      <aside aria-label="Purchase" className="receipt min-w-0 pb-8 lg:col-start-2 lg:self-start">
        <ShowBanner artwork={event.artwork} className="min-h-40 rounded-t-[10px] p-5 text-haze sm:min-h-48">
          <ShowName as="h2" name={event.name} className="[--largest:2.75rem]" />
          <p className="mt-2">{event.room}</p>
          <p>{formatMoment(event.startsAt)}</p>
        </ShowBanner>
        <div className="space-y-5 p-5 sm:p-6">
          <ul className="space-y-2">
            {reservation.seats.map((seat) => (
              <li key={seat.seatId} className="flex flex-wrap items-baseline justify-between gap-x-4">
                <span className="font-bold font-display text-2xl">{seatName(seat)}</span>
                <span>
                  {PRICE_NAMES[seat.priceType]}{' '}
                  <span className="font-bold tabular-nums">{formatMoney(seat.priceCents)}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="flex flex-wrap items-baseline justify-between gap-x-4 border-ink/40 border-t-2 border-dashed pt-4">
            <span className="font-bold">Total</span>
            <span className="font-black font-display text-4xl tabular-nums">
              {formatMoney(reservation.totalCents)}
            </span>
          </p>
          <Notice message={failure ?? message} />
          <div className="grid gap-3">
            <button type="submit" className="button button-ink min-h-13 text-lg" disabled={isPaying}>
              {isPaying ? 'Sending the payment' : `Pay ${formatMoney(reservation.totalCents)}`}
            </button>
            <button
              type="button"
              className="button border-2 border-ink/50 hover:border-ink"
              disabled={isPaying}
              onClick={release}
            >
              Release seats and choose again
            </button>
          </div>
        </div>
      </aside>
    </form>
  );
}
