'use client';

import { useEffect, useEffectEvent, useState } from 'react';

export function useCountdown(source: { secondsLeft: number } | null, onEnd: () => void): number {
  const [left, setLeft] = useState(source?.secondsLeft ?? 0);
  const end = useEffectEvent(onEnd);

  useEffect(() => {
    if (!source) return;
    const start = performance.now();
    const tick = () => {
      const next = Math.max(0, source.secondsLeft - (performance.now() - start) / 1000);
      setLeft(next);
      if (next > 0) return;
      clearInterval(timer);
      end();
    };
    const timer = setInterval(tick, 250);
    tick();
    return () => clearInterval(timer);
  }, [source]);

  return left;
}

export function useReturn(onReturn: () => void) {
  const callback = useEffectEvent(onReturn);

  useEffect(() => {
    const whenVisible = () => document.visibilityState === 'visible' && callback();
    const whenRestored = (event: PageTransitionEvent) => event.persisted && callback();
    const whenOnline = () => callback();
    document.addEventListener('visibilitychange', whenVisible);
    window.addEventListener('pageshow', whenRestored);
    window.addEventListener('online', whenOnline);
    return () => {
      document.removeEventListener('visibilitychange', whenVisible);
      window.removeEventListener('pageshow', whenRestored);
      window.removeEventListener('online', whenOnline);
    };
  }, []);
}
