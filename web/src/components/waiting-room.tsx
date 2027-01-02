'use client';

import { type ReactNode, useEffect, useEffectEvent, useState } from 'react';
import { formatClock, formatCount, formatMoment } from '@/lib/format';
import { ring, useSoundPermission } from '@/lib/ring';
import type { EventDetails, LinePlace } from '@/lib/types';
import { useCountdown } from '@/lib/use-time';
import { Notice } from './notice';
import { Pavement } from './pavement';

const MOST_EARLY = 7;

export function WaitingRoom({
  event,
  place,
  isOffline,
  isPaused,
  problem,
  isBusy,
  onEnter,
  onLeave,
}: {
  event: EventDetails;
  place: LinePlace;
  isOffline: boolean;
  isPaused: boolean;
  problem: string | null;
  isBusy: boolean;
  onEnter: () => void;
  onLeave: () => void;
}) {
  const { phase, position, people } = place;
  const isCalled = phase === 'called';
  const isEarly = phase === 'early';
  const ahead = isEarly ? Math.min(people - 1, MOST_EARLY) : Math.max(0, position - 1);
  const behind = isCalled ? people : isEarly ? people - 1 - ahead : people - position;
  const [mustRing, setMustRing] = useState(true);
  const canRing = useSoundPermission();
  useCall(isCalled, isCalled ? 'Your turn' : isEarly ? 'Waiting room' : `${position} in line`, mustRing);

  return (
    <section
      data-page-show={event.artwork}
      className="waiting-room -mt-16 -mb-16 flex min-h-[calc(100dvh-4.5rem)] flex-col overflow-hidden pt-16"
    >
      <div className="grid gap-x-12 gap-y-6 px-4 pt-6 sm:px-8 lg:grid-cols-[minmax(0,1fr)_24rem] lg:pt-10 xl:px-16">
        <div className="min-w-0">
          <p className="flex flex-wrap gap-x-3 font-bold text-lg">
            {event.name}
            <span className="font-normal text-mist">{formatMoment(event.startsAt)}</span>
          </p>
          <div className="mt-3" aria-live="polite" aria-atomic="true">
            {isCalled ? (
              <Headline text="It is your turn">
                Go in to choose your seats. You have 10 minutes inside, and the place is yours for{' '}
                <Countdown place={place} />.
              </Headline>
            ) : isEarly ? (
              <Headline text={<OpeningClock place={place} />} label="The sale opens in">
                Everyone who is here at that moment gets a place by a draw. Arriving first gives no advantage,
                so just stay.
              </Headline>
            ) : ahead === 0 ? (
              <Headline text="You are next">
                {place.soldOut
                  ? 'Every seat is taken right now. If someone gives up a seat, you go in.'
                  : 'As soon as someone leaves, you go in.'}
              </Headline>
            ) : (
              <Headline
                text={ahead.toLocaleString('en-US')}
                rest={ahead === 1 ? 'person ahead of you' : 'people ahead of you'}
              >
                {place.soldOut
                  ? 'Every seat is taken right now. If someone gives up a seat, the line moves again.'
                  : 'Keep this page open. It holds your place and calls you when your turn comes.'}
              </Headline>
            )}
          </div>
        </div>
        <div className="flex min-w-0 flex-col items-start gap-4 lg:pt-10">
          <Notice message={explain(place, isOffline, isPaused, problem)} />
          {isCalled ? (
            <button
              type="button"
              className="button button-main min-h-16 w-full animate-rise px-8 text-xl sm:w-auto lg:w-full"
              disabled={isBusy || isOffline || isPaused}
              onClick={onEnter}
            >
              {isBusy ? 'Going in' : 'Go in'}
            </button>
          ) : (
            <>
              <p className="tabular-nums">
                {isEarly
                  ? `${formatCount(people, 'person is', 'people are')} here now.`
                  : `${formatCount(people, 'person is', 'people are')} in line, and you are number ${position.toLocaleString('en-US')}.`}
              </p>
              <label className="flex cursor-pointer items-center gap-3">
                <input
                  type="checkbox"
                  className="size-6 accent-tungsten"
                  checked={mustRing}
                  onChange={(change) => setMustRing(change.target.checked)}
                />
                Ring when it is my turn
              </label>
              {mustRing && !canRing && (
                <p className="text-mist">Tap this page once, so the browser lets it ring.</p>
              )}
            </>
          )}
          <button type="button" className="button button-quiet" disabled={isBusy} onClick={onLeave}>
            Leave the line
          </button>
        </div>
      </div>
      <Pavement ahead={ahead} behind={behind} event={event} isDoorOpen={!isEarly} />
    </section>
  );
}

function Headline({
  text,
  rest,
  label,
  children,
}: {
  text: ReactNode;
  rest?: string;
  label?: string;
  children: ReactNode;
}) {
  return (
    <>
      <h1 className="sign flex flex-wrap items-end gap-x-5 gap-y-2">
        {label && (
          <span className="w-full font-sans font-normal text-lg text-mist leading-normal">{label}</span>
        )}
        <span className="text-[min(9.5rem,23vw)] text-tungsten tabular-nums leading-[0.9] lg:text-[clamp(5rem,(100vw-35rem)/5.6,12rem)]">
          {text}
        </span>
        {rest && (
          <span className="max-w-[9ch] text-[min(3.5rem,10vw)] leading-[0.95] max-sm:max-w-none">{rest}</span>
        )}
      </h1>
      <p className="mt-5 max-w-[52ch] text-lg text-pretty lg:mt-7">{children}</p>
    </>
  );
}

const OpeningClock = ({ place }: { place: LinePlace }) => (
  <span role="timer">{formatClock(useCountdown(place, () => undefined))}</span>
);

const Countdown = ({ place }: { place: LinePlace }) => (
  <span role="timer" className="font-bold text-tungsten tabular-nums">
    {formatClock(useCountdown(place, () => undefined))}
  </span>
);

function explain(place: LinePlace, isOffline: boolean, isPaused: boolean, problem: string | null) {
  if (isOffline)
    return {
      text: 'The connection dropped. This page is trying again, and your place is kept for 2 minutes.',
      isProblem: true,
    };
  if (isPaused)
    return { text: 'The line is paused for a moment. Your place is kept, so wait here.', isProblem: true };
  if (place.entryPaused && place.phase === 'waiting')
    return { text: 'The organizer paused the entry for a moment. Your place in the line is kept.' };
  return problem ? { text: problem } : null;
}

function useCall(isCalled: boolean, title: string, mustRing: boolean) {
  const call = useEffectEvent(() => {
    if (mustRing) ring();
  });

  useEffect(() => {
    const before = document.title;
    document.title = `${title} | SeatRush`;
    return () => {
      document.title = before;
    };
  }, [title]);

  useEffect(() => {
    if (isCalled) call();
  }, [isCalled]);
}
