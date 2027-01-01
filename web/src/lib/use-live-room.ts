'use client';

import { useEffect, useState } from 'react';
import { api } from './api';
import { follow } from './follow';
import { applyUpdate, type Statuses, takenSeats } from './room';
import type { EventDetails, MapSeat, RoomUpdate } from './types';

const READ_WITHOUT_LIVE = 5_000;

export type LiveState = 'connecting' | 'live' | 'offline' | 'paused' | 'gone';

export interface LiveRoom {
  state: LiveState;
  statuses: Statuses;
  ticketsLeft: number;
  halfPriceTicketsLeft: number;
  entryPaused: boolean;
  salesOpenAt: string;
}

export function useLiveRoom(event: EventDetails, seats: MapSeat[]): LiveRoom {
  const [room, setRoom] = useState<LiveRoom>(() => ({
    state: 'connecting',
    statuses: takenSeats(seats),
    ticketsLeft: event.ticketsLeft,
    halfPriceTicketsLeft: event.halfPriceTicketsLeft,
    entryPaused: event.entryPaused,
    salesOpenAt: event.salesOpenAt,
  }));

  useEffect(() => {
    const setState = (state: LiveState) => setRoom((current) => ({ ...current, state }));
    return follow<RoomUpdate>('/live/rooms', event.id, {
      onUpdate: (update) =>
        setRoom((current) => ({
          state: update.paused ? 'paused' : 'live',
          statuses: applyUpdate(current.statuses, update),
          ticketsLeft: update.ticketsLeft,
          halfPriceTicketsLeft: update.halfPriceTicketsLeft,
          entryPaused: update.entryPaused,
          salesOpenAt: update.salesOpenAt,
        })),
      onLost: () => setState('offline'),
      onEnd: () => setState('gone'),
    });
  }, [event.id]);

  const isOffline = room.state === 'offline';
  useEffect(() => {
    if (!isOffline) return;
    let stopped = false;
    const read = async () => {
      const current = await api.readSeats(event.id).catch(() => null);
      if (current && !stopped) setRoom((before) => ({ ...before, statuses: takenSeats(current) }));
    };
    const timer = setInterval(read, READ_WITHOUT_LIVE);
    void read();
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [event.id, isOffline]);

  return room;
}
