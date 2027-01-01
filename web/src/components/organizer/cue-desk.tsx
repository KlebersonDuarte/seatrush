'use client';

import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { messageOf } from '@/lib/api';
import { localTime } from '@/lib/event-draft';
import { formatMoment, formatMoney } from '@/lib/format';
import { organizer, signInAgain } from '@/lib/organizer';
import type { OwnEvent } from '@/lib/types';
import { useReady } from '@/lib/use-ready';
import { type Message, Notice } from '../notice';
import { CUE_NAMES, type Cue, CueLight } from './cue-light';

const LATE_ANSWER = 4_000;

interface Props {
  own: OwnEvent;
  cue: Cue;
  salesOpenAt: string;
  revenue: number;
  sold: number;
  isStale: boolean;
}

export function CueDesk({ own, cue: reported, salesOpenAt, revenue, sold, isStale }: Props) {
  const isReady = useReady();
  const [wanted, setWanted] = useState<Cue | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  const cue = wanted ?? reported;

  useEffect(() => {
    if (wanted === null) return;
    if (wanted === reported) return setWanted(null);
    const timer = setTimeout(() => setWanted(null), LATE_ANSWER);
    return () => clearTimeout(timer);
  }, [wanted, reported]);

  const act = async (action: () => Promise<void>) => {
    if (isBusy) return false;
    setIsBusy(true);
    setMessage(null);
    try {
      await action();
      return true;
    } catch (error) {
      if (!signInAgain(error)) setMessage({ text: messageOf(error), isProblem: true });
      return false;
    } finally {
      setIsBusy(false);
    }
  };

  const pause = async (paused: boolean) => {
    if (await act(() => organizer.pauseEntry(own.id, paused))) setWanted(paused ? 'hold' : 'go');
  };

  return (
    <section aria-label="Sale control">
      <div className="flex items-center gap-5">
        <CueLight cue={cue} className="size-24 shrink-0 sm:size-28" />
        <div className="min-w-0" aria-live="polite">
          <p className="font-black font-display text-4xl leading-none">{CUE_NAMES[cue]}</p>
          <p className="mt-2 text-mist">
            {describe(cue, own, salesOpenAt)}
            {cue === 'off' && ` It sold ${sold.toLocaleString('en-US')} tickets for ${formatMoney(revenue)}.`}
          </p>
        </div>
      </div>
      <div className="mt-5 flex flex-wrap gap-3 empty:hidden" inert={!isReady}>
        {cue === 'go' && (
          <button
            type="button"
            className="button button-stop min-h-14 flex-1 px-6 text-lg"
            disabled={isBusy}
            onClick={() => pause(true)}
          >
            Pause the entry
          </button>
        )}
        {cue === 'hold' && (
          <button
            type="button"
            className="button button-go min-h-14 flex-1 px-6 text-lg"
            disabled={isBusy}
            onClick={() => pause(false)}
          >
            Let people in again
          </button>
        )}
        {cue === 'ready' && (
          <>
            <OpenNow own={own} isBusy={isBusy} act={act} />
            <ChangeOpening own={own} salesOpenAt={salesOpenAt} isBusy={isBusy} act={act} />
            <Remove own={own} isBusy={isBusy} act={act} />
          </>
        )}
      </div>
      <div className="mt-4 empty:hidden">
        <Notice message={message} />
      </div>
      {isStale && <p className="sr-only">The numbers may be old.</p>}
    </section>
  );
}

function describe(cue: Cue, own: OwnEvent, salesOpenAt: string) {
  const hasLine = own.admissionLimit !== null;
  if (cue === 'go') return hasLine ? 'The line is moving and people can buy.' : 'People can buy.';
  if (cue === 'hold')
    return hasLine
      ? 'Nobody new goes in. Whoever is inside can finish.'
      : 'Nobody can reserve. Whoever has reserved can still pay.';
  if (cue === 'ready') return `The sale opens ${formatMoment(salesOpenAt)}.`;
  return 'The show has started.';
}

interface ActionProps {
  own: OwnEvent;
  isBusy: boolean;
  act: (action: () => Promise<void>) => Promise<boolean>;
}

const OpenNow = ({ own, isBusy, act }: ActionProps) => (
  <Confirmation
    button="Open the sale now"
    look="button-main min-h-14 flex-1 basis-full px-6 text-lg"
    title="Open the sale now?"
    isBusy={isBusy}
    confirm="Open the sale"
    onConfirm={() => act(() => organizer.changeOpening(own.id, null))}
  >
    <p>
      It opens in 5 seconds, and people can buy. After that you can pause the entry, but the sale cannot go
      back to closed and the event cannot be removed.
    </p>
  </Confirmation>
);

function ChangeOpening({ own, salesOpenAt, isBusy, act }: ActionProps & { salesOpenAt: string }) {
  const [time, setTime] = useState('');
  return (
    <Confirmation
      button="Change opening"
      look="button-quiet flex-1"
      title="When does the sale open?"
      isBusy={isBusy || time === ''}
      confirm="Save"
      onOpen={() => setTime(localTime(new Date(salesOpenAt)))}
      onConfirm={() => act(() => organizer.changeOpening(own.id, time))}
    >
      <label className="block">
        <span className="mb-1.5 block font-bold">Day and time in São Paulo</span>
        <input
          type="datetime-local"
          className="field text-[min(1.125rem,5.5vw)]"
          value={time}
          onChange={({ target }) => setTime(target.value)}
        />
      </label>
      <p className="mt-3 text-mist">
        At least 48 hours before the show. People already waiting see the new time.
      </p>
    </Confirmation>
  );
}

function Remove({ own, isBusy, act }: ActionProps) {
  const router = useRouter();
  return (
    <Confirmation
      button="Remove event"
      look="button-quiet flex-1"
      title="Remove this event?"
      isBusy={isBusy}
      confirm="Remove event"
      onConfirm={async () => {
        const isDone = await act(() => organizer.remove(own.id));
        if (isDone) router.replace('/organizer');
        return isDone;
      }}
    >
      <p>{own.name} leaves the box office, and people waiting for it are told. This cannot be undone.</p>
    </Confirmation>
  );
}

function Confirmation({
  button,
  look,
  title,
  confirm,
  isBusy,
  onOpen,
  onConfirm,
  children,
}: {
  button: string;
  look: string;
  title: string;
  confirm: string;
  isBusy: boolean;
  onOpen?: () => void;
  onConfirm: () => Promise<boolean>;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        type="button"
        className={`button ${look}`}
        onClick={() => {
          onOpen?.();
          dialog.current?.showModal();
        }}
      >
        {button}
      </button>
      <dialog
        ref={dialog}
        aria-label={title}
        className="dialog m-auto w-[min(32rem,calc(100vw-2rem))] rounded-lg bg-house p-6 text-haze"
      >
        <h2 className="text-4xl">{title}</h2>
        <div className="mt-4">{children}</div>
        <div className="mt-6 flex flex-wrap gap-3">
          <button
            type="button"
            className="button button-main"
            disabled={isBusy}
            onClick={async () => {
              await onConfirm();
              dialog.current?.close();
            }}
          >
            {confirm}
          </button>
          <button type="button" className="button button-quiet" onClick={() => dialog.current?.close()}>
            Go back
          </button>
        </div>
      </dialog>
    </>
  );
}
