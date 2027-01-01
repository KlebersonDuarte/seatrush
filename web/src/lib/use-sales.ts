'use client';

import { useEffect, useState } from 'react';
import { hasCode } from './api';
import { follow } from './follow';
import { organizer, signInAgain } from './organizer';
import type { SalesUpdate } from './types';

export type PanelState = 'connecting' | 'live' | 'paused' | 'offline' | 'removed';

const RETRY = 2_000;

export function useSales(eventId: string) {
  const [state, setState] = useState<PanelState>('connecting');
  const [sales, setSales] = useState<SalesUpdate | null>(null);
  const [attempt, setAttempt] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new attempt opens a new connection
  useEffect(() => {
    let stopped = false;
    let retry: ReturnType<typeof setTimeout>;

    // The channel closes without a reason, so the page asks what happened.
    const explain = async (isOver: boolean) => {
      try {
        await organizer.readEvent(eventId);
        if (isOver && !stopped) retry = setTimeout(() => setAttempt((current) => current + 1), RETRY);
      } catch (error) {
        if (stopped || signInAgain(error)) return;
        if (hasCode(error, 'not_found')) setState('removed');
        else if (isOver) retry = setTimeout(() => void explain(true), RETRY);
      }
    };

    const stop = follow<SalesUpdate>('/live/sales', eventId, {
      onUpdate: (update) => {
        if (update.report) setSales(update);
        setState(update.paused ? 'paused' : 'live');
      },
      onLost: () => {
        setState('offline');
        void explain(false);
      },
      onEnd: () => void explain(true),
    });
    return () => {
      stopped = true;
      clearTimeout(retry);
      stop();
    };
  }, [eventId, attempt]);

  return { state, sales };
}
