'use client';

import { useSyncExternalStore } from 'react';

const never = () => () => {};

// The server draws the page before its code arrives. Until then, a click would be lost and a form would leave the page.
export const useReady = () =>
  useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
