'use client';

import Link from 'next/link';
import type { EventDetails, MapSeat } from '@/lib/types';
import { useLine } from '@/lib/use-line';
import { MessagePage, RemovedEvent } from './message-page';
import { SeatPicker } from './seat-picker';
import { WaitingRoom } from './waiting-room';

export function Entrance({ event, seats }: { event: EventDetails; seats: MapSeat[] }) {
  const { line, problem, isBusy, accept, leave, returnToLine, endTime } = useLine(event);

  if (line.stage === 'in_line')
    return (
      <WaitingRoom
        event={event}
        place={line.place}
        isOffline={line.isOffline}
        isPaused={line.isPaused}
        problem={problem}
        isBusy={isBusy}
        onEnter={accept}
        onLeave={leave}
      />
    );

  if (line.stage === 'removed') return <RemovedEvent />;

  if (line.stage === 'time_over')
    return (
      <MessagePage title="Your time inside ended">
        <p>
          Someone else is choosing now. Nothing was charged, and the seats you had chosen but not reserved are
          free for everyone.
        </p>
        <button type="button" className="button button-main" onClick={returnToLine}>
          Enter the line again
        </button>
      </MessagePage>
    );

  if (line.stage === 'left')
    return (
      <MessagePage title="You left the line">
        <p>You gave up your place in another tab of this browser.</p>
        <button type="button" className="button button-main" onClick={returnToLine}>
          Enter the line again
        </button>
      </MessagePage>
    );

  if (line.stage === 'ended')
    return (
      <MessagePage title="The sale has ended">
        <p>The event started, so nobody else can go in. Nothing was charged.</p>
        <Link href="/" className="button button-main">
          See the events
        </Link>
      </MessagePage>
    );

  return (
    <SeatPicker
      event={event}
      seats={seats}
      line={line}
      problem={problem}
      onReturn={returnToLine}
      onTimeOver={endTime}
    />
  );
}
