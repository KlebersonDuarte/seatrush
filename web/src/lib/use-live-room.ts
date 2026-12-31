'use client';

import {
  HttpTransportType,
  type HubConnection,
  HubConnectionBuilder,
  HubConnectionState,
  LogLevel,
} from '@microsoft/signalr';
import { useEffect, useState } from 'react';
import { api } from './api';
import { applyUpdate, type Statuses, takenSeats } from './room';
import type { EventDetails, MapSeat, RoomUpdate } from './types';

const RETRY = 2_000;
const READ_WITHOUT_LIVE = 5_000;
const SILENCE = 12_000;

export type LiveState = 'connecting' | 'live' | 'offline' | 'paused' | 'gone';

export interface LiveRoom {
  state: LiveState;
  statuses: Statuses;
  ticketsLeft: number;
  halfPriceTicketsLeft: number;
}

export function useLiveRoom(event: EventDetails, seats: MapSeat[]): LiveRoom {
  const [room, setRoom] = useState<LiveRoom>(() => ({
    state: 'connecting',
    statuses: takenSeats(seats),
    ticketsLeft: event.ticketsLeft,
    halfPriceTicketsLeft: event.halfPriceTicketsLeft,
  }));

  useEffect(() => {
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let connection: HubConnection | undefined;

    const setState = (state: LiveState) => !stopped && setRoom((current) => ({ ...current, state }));

    const receive = (update: RoomUpdate) =>
      !stopped &&
      setRoom((current) => ({
        state: update.paused ? 'paused' : 'live',
        statuses: applyUpdate(current.statuses, update),
        ticketsLeft: update.ticketsLeft,
        halfPriceTicketsLeft: update.halfPriceTicketsLeft,
      }));

    const tryLater = () => {
      if (stopped) return;
      setState('offline');
      clearTimeout(retry);
      retry = setTimeout(connect, RETRY);
    };

    const connect = async () => {
      clearTimeout(retry);
      if (stopped || (connection && connection.state !== HubConnectionState.Disconnected)) return;
      const current = new HubConnectionBuilder()
        .withUrl('/live/rooms', { skipNegotiation: true, transport: HttpTransportType.WebSockets })
        .withServerTimeout(SILENCE)
        .configureLogging(LogLevel.None)
        .build();
      connection = current;
      current.onclose(tryLater);
      try {
        await current.start();
        if (stopped) return void current.stop();
        current.stream<RoomUpdate>('Watch', event.id).subscribe({
          next: receive,
          error: () => void current.stop(),
          complete: () => {
            setState('gone');
            stopped = true;
            void current.stop();
          },
        });
      } catch {
        tryLater();
      }
    };

    void connect();
    window.addEventListener('online', connect);
    return () => {
      stopped = true;
      clearTimeout(retry);
      window.removeEventListener('online', connect);
      void connection?.stop();
    };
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
