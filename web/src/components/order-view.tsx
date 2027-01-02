'use client';

import { motion } from 'motion/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { QRCodeSVG } from 'qrcode.react';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { api, hasCode, messageOf } from '@/lib/api';
import { formatClock, formatCount, formatDate, formatMoment, formatMoney, formatTime } from '@/lib/format';
import { isUuid } from '@/lib/ids';
import { seatName } from '@/lib/room';
import { forgetPaymentKey } from '@/lib/tab-storage';
import type { OrderDetails, OrderSeat } from '@/lib/types';
import { useCountdown, useInsistence, useReturn } from '@/lib/use-time';
import { PRICE_NAMES } from './checkout';
import { MessagePage } from './message-page';
import { type Message, Notice } from './notice';
import { PosterArt } from './poster-art';

const ASK_AGAIN = 1_000;
const ASK_FOR_LATE_ANSWER = 5_000;

function readCode() {
  const code = new URLSearchParams(window.location.hash.slice(1)).get('code') ?? '';
  return isUuid(code) ? code : undefined;
}

function timeToAsk(order: OrderDetails | null | undefined) {
  if (order === null) return undefined;
  if (!order || order.status === 'paying' || order.paymentStatus === 'refunding') return ASK_AGAIN;
  return order.status === 'expired' && order.paymentStatus === 'requested' ? ASK_FOR_LATE_ANSWER : undefined;
}

export function OrderView({ orderId }: { orderId: string }) {
  const [order, setOrder] = useState<OrderDetails | null | undefined>(undefined);
  const [message, setMessage] = useState<Message | null>(null);
  const lastCode = useRef<string>(undefined);

  // The cookie ends before the tickets do, and a page that is already open keeps its order.
  const read = useCallback(async () => {
    try {
      const current = await api.readOrder(orderId, readCode() ?? lastCode.current);
      if (current) lastCode.current = current.accessCode;
      if (current?.paymentStatus === 'declined') forgetPaymentKey(orderId);
      setOrder(current);
      setMessage((before) => (before?.isProblem ? null : before));
      return true;
    } catch (error) {
      setMessage({ text: messageOf(error), isProblem: true });
      return false;
    }
  }, [orderId]);

  useEffect(() => {
    void read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, [read]);
  useReturn(read);

  const wait = timeToAsk(order);
  useEffect(() => {
    if (!wait) return;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const ask = async () => {
      await read();
      if (!stopped) timer = setTimeout(ask, wait);
    };
    timer = setTimeout(ask, wait);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [wait, read]);

  if (order === null)
    return (
      <MessagePage title="This order is not in this browser">
        <p>
          Open it with the order number and the access code, or with the link copied from the purchase page.
        </p>
        <Link href="/orders" className="button button-main">
          Open an order
        </Link>
      </MessagePage>
    );

  return (
    <div data-page-show={order?.artwork} className="mx-auto max-w-[96rem] px-4 pt-6 sm:px-8 sm:pt-10">
      <Notice message={message} />
      {order ? (
        <Order order={order} onChange={setOrder} onMessage={setMessage} onRead={read} />
      ) : (
        <h1 className="mt-4 title-big animate-breathe">Opening your order</h1>
      )}
    </div>
  );
}

function Order({
  order,
  onChange,
  onMessage,
  onRead,
}: {
  order: OrderDetails;
  onChange: (order: OrderDetails) => void;
  onMessage: (message: Message | null) => void;
  onRead: () => Promise<boolean>;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const isPaid = order.status === 'paid';
  const { title, body } = tell(order);

  const copyLink = async () => {
    const link = `${window.location.origin}/orders/${order.id}#code=${order.accessCode}`;
    try {
      await navigator.clipboard.writeText(link);
      onMessage({ text: 'Link copied. Anyone with it can see and cancel this order, so keep it private.' });
    } catch {
      onMessage({ text: `Copy this private link: ${link}` });
    }
  };

  return (
    <div className="mt-4 space-y-8">
      <p className="sr-only" aria-live="polite">
        {title}
      </p>
      <motion.header
        key={title}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.3 }}
      >
        <h1 ref={heading} tabIndex={-1} className="max-w-[18ch] title-big sign outline-none">
          {title}
        </h1>
        <div className="mt-4 max-w-[60ch] text-lg text-mist">{body}</div>
      </motion.header>

      {order.status === 'paying' && <Waiting order={order} />}
      {order.status === 'reserved' && <TryAgain order={order} onEnd={onRead} />}

      {isPaid && (
        <ul className="grid gap-5 xl:grid-cols-2">
          {order.seats.map((seat, index) => (
            <Ticket key={seat.seatId} order={order} seat={seat} index={index} />
          ))}
        </ul>
      )}

      <section aria-labelledby="purchase" className="rounded-xl bg-pit p-5 sm:p-7">
        <h2 id="purchase" className="text-3xl">
          Purchase
        </h2>
        <dl className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-[8rem_minmax(0,1fr)] xl:grid-cols-[8rem_minmax(0,1fr)_8rem_minmax(0,1fr)] max-sm:gap-y-0 max-sm:[&_dt]:mt-2 [&_dt]:text-mist">
          <dt>Event</dt>
          <dd>
            {order.eventName}, {formatMoment(order.startsAt)}
          </dd>
          <dt>Seats</dt>
          <dd>
            {order.seats.map((seat) => `${seatName(seat)} (${PRICE_NAMES[seat.priceType]})`).join(', ')}
          </dd>
          <dt>Total</dt>
          <dd>{formatMoney(order.totalCents)}</dd>
          {order.buyerName && (
            <>
              <dt>Name</dt>
              <dd className="wrap-anywhere">{order.buyerName}</dd>
            </>
          )}
          {order.paidAt && (
            <>
              <dt>Bought on</dt>
              <dd>{formatMoment(order.paidAt)}</dd>
            </>
          )}
          <dt>Order number</dt>
          <dd className="break-all">{order.id}</dd>
          <dt>Access code</dt>
          <dd className="break-all">{order.accessCode}</dd>
        </dl>
        <div className="mt-5 flex flex-wrap gap-3">
          <button type="button" className="button button-quiet" onClick={copyLink}>
            Copy private link
          </button>
          {isPaid && order.cancelUntil && (
            <Cancellation
              order={order}
              onCancelled={(next) => {
                onMessage(null);
                onChange(next);
                heading.current?.focus();
              }}
            />
          )}
          {!isPaid && order.status !== 'paying' && order.status !== 'reserved' && (
            <Link href={`/events/${order.eventId}`} className="button button-main">
              Choose other seats
            </Link>
          )}
        </div>
      </section>
    </div>
  );
}

function tell({ status, paymentStatus, seats, totalCents }: OrderDetails): {
  title: string;
  body: ReactNode;
} {
  const money = formatMoney(totalCents);
  const returned =
    paymentStatus === 'refunding'
      ? `The ${money} is on its way back to you.`
      : paymentStatus === 'refunded'
        ? `The ${money} was returned.`
        : 'Nothing was charged.';
  switch (status) {
    case 'paid':
      return {
        title: seats.length === 1 ? 'The seat is yours' : `The ${seats.length} seats are yours`,
        body: 'Show each code at the door. Discounted tickets also need the proof. Copy the private link below to open this order later or on another device. The browser used to buy forgets it after 24 hours.',
      };
    case 'paying':
      return {
        title: 'Waiting for the bank',
        body: 'You can close this page. The order keeps going without it.',
      };
    case 'reserved':
      return paymentStatus === 'declined'
        ? {
            title: 'The bank declined the payment',
            body: 'Nothing was charged and your seats are still held.',
          }
        : { title: 'Your seats are waiting', body: 'They are held for you, but not paid yet.' };
    case 'cancelled':
      return {
        title: 'Order cancelled',
        body: `The tickets no longer work and the seats are on sale. ${returned}`,
      };
    case 'released':
      return { title: 'You released these seats', body: returned };
    default:
      return {
        title: 'The time ended before the payment',
        body:
          paymentStatus === 'refunding' || paymentStatus === 'refunded'
            ? `The bank approved the payment after the seats went back on sale, so you did not get them. ${returned}`
            : paymentStatus === 'requested'
              ? 'The bank did not answer in time and the seats are on sale again. If it still charges you, the money comes back.'
              : `The seats are on sale again. ${returned}`,
      };
  }
}

function Waiting({ order }: { order: OrderDetails }) {
  const left = useCountdown(order, () => {});
  return (
    <div className="flex max-w-xl items-center gap-4">
      <span className="size-4 shrink-0 animate-breathe rounded-full bg-tungsten" aria-hidden="true" />
      <p>
        {left > 0
          ? `Your seats are held for ${formatClock(left)} more.`
          : 'The time ended. Checking the final answer.'}
      </p>
    </div>
  );
}

function TryAgain({ order, onEnd }: { order: OrderDetails; onEnd: () => Promise<boolean> }) {
  const askForEnd = useInsistence(onEnd);
  const left = useCountdown(order, () => setTimeout(askForEnd, ASK_AGAIN));
  return (
    <div className="flex flex-wrap items-center gap-4">
      <Link href={`/events/${order.eventId}/checkout`} className="button button-main">
        {order.paymentStatus === 'declined' ? 'Try again' : 'Continue to payment'}
      </Link>
      <p className="tabular-nums">{formatClock(left)} left</p>
    </div>
  );
}

function Ticket({ order, seat, index }: { order: OrderDetails; seat: OrderSeat; index: number }) {
  const name = seatName(seat);
  return (
    <motion.li
      initial={{ opacity: 0, y: -28, rotate: -1.5 }}
      animate={{ opacity: 1, y: 0, rotate: 0 }}
      transition={{ duration: 0.45, delay: Math.min(index * 0.09, 0.5), ease: [0.2, 0.8, 0.2, 1] }}
      className="ticket grid text-ink sm:grid-cols-[minmax(0,9rem)_minmax(0,1fr)_auto]"
    >
      <div className="relative h-40 sm:h-auto">
        <PosterArt artwork={order.artwork} className="absolute inset-0 size-full" />
      </div>
      <div className="flex min-w-0 flex-col justify-between gap-4 p-5 sm:p-6">
        <div>
          <h2 className="wrap-anywhere text-3xl">{order.eventName}</h2>
          <p className="mt-1">
            {order.room}, {order.city}
          </p>
          <p>
            {formatDate(order.startsAt)} at {formatTime(order.startsAt)}
          </p>
        </div>
        <p className="font-black font-display text-7xl leading-none">
          <span className="block font-bold text-2xl">{seat.area}</span>
          {seat.row}
          {seat.number}
        </p>
        <p>
          {PRICE_NAMES[seat.priceType]}, {formatMoney(seat.priceCents)}
          {order.buyerName && <span className="wrap-anywhere block font-bold">{order.buyerName}</span>}
        </p>
      </div>
      <div className="flex items-center justify-center border-ink/40 border-t-2 border-dashed p-5 sm:border-t-0 sm:border-l-2 sm:p-6">
        {seat.ticketCode && (
          <QRCodeSVG
            value={seat.ticketCode}
            title={`Entrance code of ${name}`}
            size={148}
            className="h-auto w-full max-w-40"
            level="M"
            bgColor="#fff1d6"
            fgColor="#17112b"
          />
        )}
      </div>
    </motion.li>
  );
}

function Cancellation({
  order,
  onCancelled,
}: {
  order: OrderDetails;
  onCancelled: (order: OrderDetails) => void;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);

  const cancel = async () => {
    if (isBusy) return;
    setIsBusy(true);
    setMessage(null);
    try {
      const next = await api.cancelOrder(order.id, order.accessCode);
      dialog.current?.close();
      onCancelled(next);
      router.refresh();
    } catch (error) {
      setMessage({
        text: hasCode(error, 'not_found') ? 'This order can no longer be opened here.' : messageOf(error),
        isProblem: true,
      });
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <>
      <button type="button" className="button button-quiet" onClick={() => dialog.current?.showModal()}>
        Cancel order
      </button>
      <dialog
        ref={dialog}
        aria-labelledby="cancel-title"
        className="dialog m-auto w-[min(32rem,calc(100vw-2rem))] rounded-lg bg-house p-6 text-haze"
      >
        <h2 id="cancel-title" className="text-4xl">
          Cancel this order?
        </h2>
        <p className="mt-3">
          {formatCount(order.seats.length, 'ticket')} will stop working and {formatMoney(order.totalCents)}{' '}
          will be returned. This cannot be undone.
        </p>
        {order.cancelUntil && (
          <p className="mt-2 text-mist">You can cancel until {formatMoment(order.cancelUntil)}.</p>
        )}
        <div className="mt-4">
          <Notice message={message} />
        </div>
        <div className="mt-5 flex flex-wrap gap-3">
          <button type="button" className="button button-main" onClick={() => dialog.current?.close()}>
            Keep the tickets
          </button>
          <button type="button" className="button button-quiet" disabled={isBusy} onClick={cancel}>
            {isBusy ? 'Cancelling' : 'Cancel order'}
          </button>
        </div>
      </dialog>
    </>
  );
}
