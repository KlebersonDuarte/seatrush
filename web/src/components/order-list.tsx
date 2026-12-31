'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type SubmitEvent, useCallback, useEffect, useState } from 'react';
import { api, messageOf } from '@/lib/api';
import { formatCount, formatDay, formatMoment, formatMoney, formatMonth } from '@/lib/format';
import { isUuid } from '@/lib/ids';
import type { OrderStatus, OrderSummary } from '@/lib/types';
import { useReturn } from '@/lib/use-time';
import { type Message, Notice } from './notice';

const STATUS: Record<OrderStatus, string> = {
  reserved: 'Waiting for payment',
  paying: 'Waiting for the bank',
  paid: 'Paid',
  released: 'Released',
  expired: 'Time ended',
  cancelled: 'Cancelled',
};

export function OrderList() {
  const [orders, setOrders] = useState<OrderSummary[] | null>(null);
  const [message, setMessage] = useState<Message | null>(null);

  const read = useCallback(async () => {
    try {
      setOrders(await api.listOrders());
      setMessage(null);
    } catch (error) {
      setMessage({ text: messageOf(error), isProblem: true });
    }
  }, []);

  useEffect(() => void read(), [read]);
  useReturn(read);

  return (
    <div className="grid gap-x-12 gap-y-10 px-4 pt-6 sm:px-8 sm:pt-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
      <section className="min-w-0">
        <h1 className="title-big">My tickets</h1>
        <div className="mt-5 space-y-4">
          <Notice message={message} />
          {message && (
            <button type="button" className="button button-main" onClick={read}>
              Try again
            </button>
          )}
        </div>
        {orders === null && !message && (
          <p className="animate-breathe text-mist">Looking for your purchases</p>
        )}
        {orders?.length === 0 && (
          <div className="space-y-5 text-lg text-mist">
            <p>No purchases in this browser in the last 24 hours. Your tickets appear here after you pay.</p>
            <Link href="/" className="button button-main">
              See the events
            </Link>
          </div>
        )}
        <ul className="animate-rise space-y-3">
          {orders?.map((order) => (
            <li
              key={order.id}
              className="relative grid grid-cols-[4.5rem_minmax(0,1fr)] rounded-lg bg-pit transition-colors hover:bg-velvet/40"
            >
              <span className="border-house border-r-3 border-dashed p-3 text-center font-display">
                <span className="block font-black text-4xl leading-none">{formatDay(order.startsAt)}</span>
                <span className="font-bold text-mist">{formatMonth(order.startsAt)}</span>
              </span>
              <span className="flex min-w-0 flex-wrap items-center justify-between gap-x-6 p-4">
                <span className="min-w-0">
                  <Link
                    href={`/orders/${order.id}`}
                    className="wrap-anywhere font-bold font-display text-2xl leading-tight after:absolute after:inset-0"
                  >
                    {order.eventName}
                  </Link>
                  <span className="block text-mist">{formatMoment(order.startsAt)}</span>
                </span>
                <span>
                  <span className="block font-bold">{STATUS[order.status]}</span>
                  {formatCount(order.seats, 'seat')}, {formatMoney(order.totalCents)}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </section>
      <OpenOrder />
    </div>
  );
}

function OpenOrder() {
  const router = useRouter();
  const [message, setMessage] = useState<Message | null>(null);

  const open = (submit: SubmitEvent<HTMLFormElement>) => {
    submit.preventDefault();
    const data = new FormData(submit.currentTarget);
    const order = String(data.get('order')).trim();
    const code = String(data.get('code')).trim();
    if (!isUuid(order) || !isUuid(code))
      return setMessage({ text: 'Check the number and the code. Both have 36 characters.', isProblem: true });
    router.push(`/orders/${order}#code=${code}`);
  };

  return (
    <form onSubmit={open} className="min-w-0 space-y-4 self-start rounded-lg bg-velvet/20 p-5 sm:p-6">
      <h2 className="text-[min(1.875rem,11vw)]">Bought on another device?</h2>
      <p className="text-mist">Both values are on the purchase page.</p>
      <label className="block">
        <span className="font-bold">Order number</span>
        <input name="order" required autoComplete="off" spellCheck={false} className="field mt-1" />
      </label>
      <label className="block">
        <span className="font-bold">Access code</span>
        <input name="code" required autoComplete="off" spellCheck={false} className="field mt-1" />
      </label>
      <Notice message={message} />
      <button type="submit" className="button button-quiet">
        Open order
      </button>
    </form>
  );
}
