'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { ApiProblem, api, hasCode, messageOf } from './api';
import { follow } from './follow';
import type { EventDetails, LinePlace } from './types';

const RETRY = 2_000;

export type Line =
  | { stage: 'checking' }
  | { stage: 'inside'; stay: { secondsLeft: number } | null }
  | { stage: 'not_open'; opensAt: string }
  | { stage: 'in_line'; place: LinePlace; isOffline: boolean; isPaused: boolean }
  | { stage: 'time_over' }
  | { stage: 'left' }
  | { stage: 'ended' }
  | { stage: 'removed' };

export const LOST_PLACE =
  'Your place was lost, because this page was without connection for too long. You entered the line again.';
export const MISSED_TURN = 'Nobody went in within 60 seconds, so your place moved to the end of the line.';

const OTHER_TABS = 'seatrush-line';

export function useLine(event: EventDetails) {
  const router = useRouter();
  const hasLine = event.hasLine && event.status !== 'closed';
  const [line, setLine] = useState<Line>(hasLine ? { stage: 'checking' } : { stage: 'inside', stay: null });
  const [problem, setProblem] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const visit = useRef(0);
  const isLeaving = useRef(false);
  const otherTabs = useRef<BroadcastChannel>(undefined);

  const goIn = useCallback(async () => {
    const { secondsLeft } = await api.enter(event.id);
    setProblem(null);
    setLine({ stage: 'inside', stay: { secondsLeft } });
    router.refresh();
  }, [event.id, router]);

  const arrive = useCallback(async () => {
    const current = ++visit.current;
    const isOld = () => current !== visit.current;
    try {
      if (await api.readReservation(event.id)) {
        if (!isOld()) setLine({ stage: 'inside', stay: null });
        return;
      }
      if (isOld()) return;
      const place = await api.joinLine(event.id);
      if (isOld()) return;
      if (place.phase === 'called' || place.phase === 'inside') await goIn();
      else {
        setProblem((now) => (now === LOST_PLACE ? now : null));
        setLine({ stage: 'in_line', place, isOffline: false, isPaused: place.paused });
      }
    } catch (error) {
      if (isOld()) return;
      if (error instanceof ApiProblem && error.code === 'line_not_open' && error.details.opensAt) {
        setProblem(null);
        return setLine({ stage: 'not_open', opensAt: error.details.opensAt });
      }
      if (hasCode(error, 'sale_closed')) return setLine({ stage: 'ended' });
      if (hasCode(error, 'not_found')) return setLine({ stage: 'removed' });
      if (hasCode(error, 'no_line')) {
        setProblem(null);
        return setLine({ stage: 'inside', stay: null });
      }
      setProblem(messageOf(error));
      if (!hasCode(error, 'cookies_blocked')) setTimeout(() => !isOld() && void arrive(), RETRY);
    }
  }, [event.id, goIn]);

  useEffect(() => {
    if (!hasLine) return;
    void arrive();
    return () => {
      visit.current++;
    };
  }, [hasLine, arrive]);

  const leaveWithOtherTab = useEffectEvent(() => {
    if (line.stage !== 'in_line') return;
    visit.current++;
    setLine({ stage: 'left' });
  });

  useEffect(() => {
    if (!hasLine || typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel(OTHER_TABS);
    otherTabs.current = channel;
    channel.onmessage = ({ data }) => {
      if (data === event.id) leaveWithOtherTab();
    };
    return () => channel.close();
  }, [hasLine, event.id]);

  const receive = useEffectEvent((next: LinePlace) => {
    if (line.stage !== 'in_line' || isLeaving.current) return;
    if (next.phase === 'none' && next.paused) return setLine({ ...line, isOffline: false, isPaused: true });
    if (next.phase === 'none') {
      setProblem(LOST_PLACE);
      return void arrive();
    }
    if (next.phase === 'inside') return void goIn().catch((error) => setProblem(messageOf(error)));
    if (next.phase === 'ended') return setLine({ stage: 'ended' });
    if (line.place.phase === 'called' && next.phase === 'waiting') setProblem(MISSED_TURN);
    if (next.phase === 'called') setProblem(null);
    setLine({ stage: 'in_line', place: next, isOffline: false, isPaused: next.paused });
  });

  const isInLine = line.stage === 'in_line';
  useEffect(() => {
    if (!isInLine) return;
    return follow<LinePlace>('/live/lines', event.id, {
      onUpdate: receive,
      onLost: () => setLine((now) => (now.stage === 'in_line' ? { ...now, isOffline: true } : now)),
      onEnd: () => setLine((now) => (now.stage === 'in_line' ? { stage: 'removed' } : now)),
    });
  }, [event.id, isInLine]);

  const accept = async () => {
    setIsBusy(true);
    try {
      await goIn();
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      setIsBusy(false);
    }
  };

  const leave = async () => {
    setIsBusy(true);
    isLeaving.current = true;
    visit.current++;
    otherTabs.current?.postMessage(event.id);
    await api.leaveLine(event.id).catch(() => undefined);
    router.push('/');
  };

  const returnToLine = () => {
    setProblem(null);
    setLine({ stage: 'checking' });
    void arrive();
  };

  const endTime = useCallback(() => setLine({ stage: 'time_over' }), []);

  return { line, problem, isBusy, accept, leave, returnToLine, endTime };
}
