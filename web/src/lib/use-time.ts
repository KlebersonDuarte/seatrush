'use client';

import { useEffect, useEffectEvent, useRef, useState } from 'react';

const RETRY = 2_000;

interface Countdown {
  secondsLeft: number;
}

const startOf = new WeakMap<Countdown, number>();

function readLeft(source: Countdown) {
  const start = startOf.get(source) ?? performance.now();
  startOf.set(source, start);
  return Math.max(0, source.secondsLeft - (performance.now() - start) / 1000);
}

const firstSeen = new Map<string, number>();

// The router shows a page from some time ago after Back, so the age of the page counts too.
export function secondsUntil(moment: string, serverNow: string) {
  const left = (Date.parse(moment) - Date.parse(serverNow)) / 1000;
  if (typeof window === 'undefined') return left;
  const seen = firstSeen.get(serverNow) ?? performance.now();
  firstSeen.set(serverNow, seen);
  return left - (performance.now() - seen) / 1000;
}

export function useCountdown(source: Countdown | null, onEnd: () => void): number {
  const [left, setLeft] = useState(() => (source ? readLeft(source) : 0));
  const end = useEffectEvent(onEnd);

  useEffect(() => {
    if (!source) return;
    const tick = () => {
      const next = readLeft(source);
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

// A moment without connection cannot leave the page behind, so the question is repeated until there is an answer.
export function useInsistence(ask: () => Promise<boolean>) {
  const isGone = useRef(false);

  useEffect(() => {
    isGone.current = false;
    return () => {
      isGone.current = true;
    };
  }, []);

  return async () => {
    while (!isGone.current && !(await ask())) await new Promise((resolve) => setTimeout(resolve, RETRY));
  };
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
