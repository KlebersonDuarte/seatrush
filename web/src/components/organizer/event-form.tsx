'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { ApiProblem, hasCode, messageOf } from '@/lib/api';
import {
  checkPrice,
  type DraftProblems,
  type EventDraft,
  parsePrice,
  readDraft,
  toMoment,
} from '@/lib/event-draft';
import { formatCount, formatDay, formatMoment, formatMoney, formatMonth } from '@/lib/format';
import { organizer, signInAgain } from '@/lib/organizer';
import { createKey, loadDraft, saveDraft } from '@/lib/tab-storage';
import type { Artwork, NewEvent, Room } from '@/lib/types';
import { useReady } from '@/lib/use-ready';
import { Notice } from '../notice';
import { PosterArt } from '../poster-art';
import { ShowName } from '../show-name';
import { RoomPlan } from './room-plan';

const POSTERS: [Artwork, string][] = [
  ['signal', 'Signal tower'],
  ['moons', 'Pink moons'],
  ['ghostlight', 'Ghost light'],
  ['beams', 'Light beams'],
];

const FIELDS: (keyof NewEvent)[] = [
  'name',
  'artwork',
  'roomId',
  'startsAt',
  'salesOpenAt',
  'prices',
  'admissionLimit',
];

interface Props {
  rooms: Room[];
  today: string;
  startsAt: string;
  salesOpenAt: string;
}

export function EventForm({ rooms, today, startsAt, salesOpenAt }: Props) {
  const router = useRouter();
  const isReady = useReady();
  const form = useRef<HTMLFormElement>(null);
  const [draft, setDraft] = useState<EventDraft>(() => ({
    id: '',
    name: '',
    artwork: 'signal',
    roomId: rooms[0]?.id ?? '',
    startsAt,
    opensNow: false,
    salesOpenAt,
    prices: {},
    hasLine: true,
    admissionLimit: '100',
  }));
  const [problems, setProblems] = useState<DraftProblems>({});
  const [failure, setFailure] = useState<ReactNode>(null);
  const [isBusy, setIsBusy] = useState(false);
  const room = rooms.find(({ id }) => id === draft.roomId) ?? rooms[0];

  useEffect(() => {
    const saved = readSaved();
    setDraft((fresh) => ({ ...fresh, ...saved, id: saved?.id ?? createKey() }));
  }, []);

  if (!room) return <p className="px-4 pt-10 text-lg sm:px-8">There are no rooms to sell yet.</p>;

  const change = (part: Partial<EventDraft>, ...fields: (keyof NewEvent)[]) => {
    const next = { ...draft, ...part };
    setDraft(next);
    saveDraft(JSON.stringify(next));
    setFailure(null);
    setProblems((before) => ({
      ...before,
      ...Object.fromEntries(fields.map((field) => [field, undefined])),
    }));
  };

  const show = (found: DraftProblems) => {
    setProblems(found);
    const first = FIELDS.find((field) => found[field]);
    requestAnimationFrame(() => {
      const group = form.current?.querySelector(`[data-field="${first}"]`);
      const input = group?.querySelector<HTMLElement>('[aria-invalid="true"], input');
      input?.focus({ preventScroll: true });
      group?.scrollIntoView({ block: 'center' });
    });
  };

  const publish = async (submit: FormEvent) => {
    submit.preventDefault();
    if (isBusy) return;
    const { event, problems: found } = readDraft(draft, room);
    if (Object.values(found).some(Boolean)) return show(found);
    setIsBusy(true);
    setFailure(null);
    setProblems({});
    try {
      await organizer.publish(draft.id, event);
      saveDraft(null);
      router.push(`/organizer/events/${draft.id}`);
      return;
    } catch (error) {
      if (signInAgain(error)) return;
      const field =
        error instanceof ApiProblem ? FIELDS.find((name) => name === error.details.field) : undefined;
      if (field && error instanceof ApiProblem) {
        const { area } = error.details;
        show({ [field]: area ? `${area}: ${error.message}` : error.message });
      } else if (hasCode(error, 'event_exists')) {
        saveDraft(null);
        setDraft((published) => ({ ...published, id: createKey() }));
        setFailure(
          <>
            This event was already published.{' '}
            <Link href={`/organizer/events/${draft.id}`} className="text-link">
              Open it
            </Link>{' '}
            to check the details.
          </>,
        );
      } else setFailure(messageOf(error));
    }
    setIsBusy(false);
  };

  const seats = room.areas.reduce((total, area) => total + area.seats, 0);

  return (
    <div
      data-page-show={draft.artwork}
      className="mx-auto grid max-w-[88rem] gap-x-14 gap-y-8 px-4 pt-6 sm:px-8 sm:pt-10 lg:grid-cols-[minmax(0,1fr)_min(26rem,36vw)]"
    >
      <form ref={form} className="min-w-0" onSubmit={publish} noValidate>
        <h1 className="title-big sign">Publish a new event</h1>
        <p className="mt-3 max-w-[60ch] text-mist">
          Everyone sees it in the box office right away. After that, only the opening of the sale can change,
          so check the prices and the date.
        </p>

        <div inert={!isReady}>
          <Part title="The show">
            <Field name="name" label="Name of the show" problem={problems.name}>
              {(props) => (
                <input
                  {...props}
                  className="field text-lg"
                  maxLength={80}
                  autoComplete="off"
                  value={draft.name}
                  onChange={({ target }) => change({ name: target.value }, 'name')}
                />
              )}
            </Field>
            <fieldset data-field="artwork">
              <legend className="mb-2 font-bold">Poster</legend>
              <div className="grid grid-cols-2 gap-3 min-[26rem]:grid-cols-4 sm:gap-4">
                {POSTERS.map(([artwork, name]) => (
                  <label key={artwork} data-show={artwork} className="pick cursor-pointer rounded-md">
                    <input
                      type="radio"
                      name="artwork"
                      className="sr-only"
                      checked={draft.artwork === artwork}
                      onChange={() => change({ artwork })}
                    />
                    <PosterArt artwork={artwork} className="aspect-[4/5] w-full rounded-sm" />
                    <span className="block px-1 pt-1.5 pb-1 text-sm leading-tight">{name}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          </Part>

          <Part title="The room">
            <fieldset data-field="roomId">
              <legend className="sr-only">Room</legend>
              <div className="grid gap-3 sm:grid-cols-[repeat(auto-fit,minmax(13rem,1fr))] sm:gap-4">
                {rooms.map((option) => (
                  <label
                    key={option.id}
                    className="pick flex cursor-pointer flex-col gap-3 rounded-md bg-pit p-4"
                  >
                    <input
                      type="radio"
                      name="room"
                      className="sr-only"
                      checked={option.id === room.id}
                      onChange={() => change({ roomId: option.id }, 'roomId', 'prices', 'startsAt')}
                    />
                    <RoomPlan room={option} className="h-28 w-full" />
                    <span>
                      <span className="block font-bold">{option.name}</span>
                      <span className="text-mist">
                        {option.city},{' '}
                        {formatCount(
                          option.areas.reduce((sum, area) => sum + area.seats, 0),
                          'seat',
                        )}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
              <Problem id="roomId-problem" text={problems.roomId} />
            </fieldset>
          </Part>

          <Part title="When" note="All times are São Paulo time.">
            <div className="grid grid-cols-[minmax(0,1fr)] gap-5 sm:grid-cols-2">
              <Field name="startsAt" label="The show starts" problem={problems.startsAt}>
                {(props) => (
                  <input
                    {...props}
                    type="datetime-local"
                    className="field text-[min(1rem,5.5vw)]"
                    min={today}
                    value={draft.startsAt}
                    onChange={({ target }) => change({ startsAt: target.value }, 'startsAt', 'salesOpenAt')}
                  />
                )}
              </Field>
              {!draft.opensNow && (
                <Field name="salesOpenAt" label="The sale opens" problem={problems.salesOpenAt}>
                  {(props) => (
                    <input
                      {...props}
                      type="datetime-local"
                      className="field text-[min(1rem,5.5vw)]"
                      min={today}
                      value={draft.salesOpenAt}
                      onChange={({ target }) => change({ salesOpenAt: target.value }, 'salesOpenAt')}
                    />
                  )}
                </Field>
              )}
            </div>
            <Check
              checked={draft.opensNow}
              onChange={(opensNow) => change({ opensNow }, 'salesOpenAt', 'startsAt')}
            >
              Open the sale right after publishing
            </Check>
            <p className="text-mist text-sm">
              The sale opens at least 48 hours before the show. The law keeps 40% of the tickets for half
              price until then.
            </p>
          </Part>

          <Part title="Prices">
            <div data-field="prices" className="grid gap-5 sm:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))]">
              {room.areas.map(({ area, seats: count }) => {
                const typed = draft.prices[area] ?? '';
                const cents = parsePrice(typed);
                const isWrong = Boolean(problems.prices?.startsWith(`${area}:`));
                return (
                  <label key={area} className="block">
                    <span className="font-bold">{area}</span>{' '}
                    <span className="text-mist">{formatCount(count, 'seat')}</span>
                    <span className="mt-1.5 flex items-center gap-2">
                      <span aria-hidden="true">R$</span>
                      <input
                        className="field text-lg tabular-nums"
                        inputMode="decimal"
                        autoComplete="off"
                        maxLength={12}
                        aria-label={`Full price for ${area}, in reais`}
                        aria-invalid={isWrong}
                        aria-describedby={isWrong ? 'prices-problem' : undefined}
                        value={typed}
                        onChange={({ target }) =>
                          change({ prices: { ...draft.prices, [area]: target.value } }, 'prices')
                        }
                      />
                    </span>
                    <span className="mt-1.5 block min-h-6 text-mist text-sm">
                      {cents !== null &&
                        !checkPrice(typed) &&
                        `Half price: ${formatMoney(Math.floor(cents / 2))}`}
                    </span>
                  </label>
                );
              })}
            </div>
            <Problem id="prices-problem" text={problems.prices} />
          </Part>

          <Part title="The line at the door">
            <Check checked={draft.hasLine} onChange={(hasLine) => change({ hasLine }, 'admissionLimit')}>
              Use a waiting line, for shows many people want
            </Check>
            {draft.hasLine && (
              <div className="max-w-xs animate-rise">
                <Field
                  name="admissionLimit"
                  label="People choosing seats at the same time"
                  problem={problems.admissionLimit}
                >
                  {(props) => (
                    <input
                      {...props}
                      className="field text-lg tabular-nums"
                      inputMode="numeric"
                      autoComplete="off"
                      maxLength={4}
                      value={draft.admissionLimit}
                      onChange={({ target }) => change({ admissionLimit: target.value }, 'admissionLimit')}
                    />
                  )}
                </Field>
              </div>
            )}
          </Part>

          <div className="mt-10 space-y-5">
            <div role="alert">
              {failure && <p className="animate-rise border-tally border-l-4 bg-pit px-4 py-3">{failure}</p>}
            </div>
            <button
              type="submit"
              className="button button-main min-h-14 w-full px-10 text-lg sm:w-auto"
              disabled={isBusy || !draft.id}
            >
              {isBusy ? 'Publishing' : 'Publish event'}
            </button>
          </div>
        </div>
      </form>

      <aside aria-label="Poster preview" className="min-w-0 max-lg:hidden">
        <div className="sticky top-8">
          <div className="case">
            <div className="case-glass relative isolate flex aspect-[4/5] flex-col justify-between overflow-hidden rounded-sm p-5">
              <PosterArt
                key={draft.artwork}
                artwork={draft.artwork}
                className="absolute inset-0 -z-10 size-full animate-enter"
              />
              <div className="absolute inset-x-0 bottom-0 -z-10 h-3/5 bg-linear-to-t from-pit via-pit/75 to-transparent" />
              <p className="w-fit rounded-sm bg-stock px-3 pt-2 pb-1.5 text-center font-display text-ink shadow-lg">
                <span className="block font-black text-4xl leading-none">
                  {draft.startsAt ? formatDay(toMoment(draft.startsAt)) : '?'}
                </span>
                <span className="block font-bold text-lg leading-tight">
                  {draft.startsAt ? formatMonth(toMoment(draft.startsAt)) : 'Date'}
                </span>
              </p>
              <ShowName as="p" name={draft.name.trim() || 'Name of the show'} />
            </div>
          </div>
          <p className="mt-5 font-bold">
            {room.name}, {room.city}
          </p>
          <p className="text-mist">
            {draft.startsAt ? formatMoment(toMoment(draft.startsAt)) : 'No date yet'}.{' '}
            {formatCount(seats, 'seat')}.
          </p>
        </div>
      </aside>
    </div>
  );
}

const Part = ({ title, note, children }: { title: string; note?: string; children: ReactNode }) => (
  <section className="mt-10 space-y-5">
    <h2 className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-3xl">
      {title}
      {note && <span className="font-normal font-sans text-base text-mist">{note}</span>}
    </h2>
    {children}
  </section>
);

interface InputProps {
  id: string;
  'aria-invalid': boolean;
  'aria-describedby': string | undefined;
}

function Field({
  name,
  label,
  problem,
  children,
}: {
  name: string;
  label: string;
  problem: string | undefined;
  children: (props: InputProps) => ReactNode;
}) {
  const problemId = `${name}-problem`;
  return (
    <div data-field={name}>
      <label htmlFor={name} className="mb-1.5 block font-bold">
        {label}
      </label>
      {children({
        id: name,
        'aria-invalid': Boolean(problem),
        'aria-describedby': problem ? problemId : undefined,
      })}
      <Problem id={problemId} text={problem} />
    </div>
  );
}

const Problem = ({ id, text }: { id: string; text: string | undefined }) => (
  <div id={id} className={text ? 'mt-2' : undefined}>
    <Notice message={text ? { text, isProblem: true } : null} />
  </div>
);

const Check = ({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
}) => (
  <label className="flex w-fit cursor-pointer items-center gap-3 py-1">
    <input
      type="checkbox"
      className="size-6 shrink-0 accent-tungsten"
      checked={checked}
      onChange={({ target }) => onChange(target.checked)}
    />
    {children}
  </label>
);

function readSaved(): EventDraft | null {
  try {
    const saved: unknown = JSON.parse(loadDraft() ?? 'null');
    const isDraft = typeof saved === 'object' && saved !== null && 'prices' in saved && 'id' in saved;
    return isDraft ? (saved as EventDraft) : null;
  } catch {
    return null;
  }
}
