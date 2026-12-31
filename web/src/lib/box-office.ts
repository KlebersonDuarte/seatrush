import 'server-only';
import { notFound } from 'next/navigation';
import type { EventDetails, EventSummary, MapSeat } from './types';

const address = process.env.API_URL ?? 'http://localhost:4100';

async function read<T>(path: string): Promise<T> {
  const response = await fetch(`${address}/api/v1${path}`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(8_000),
  });
  if (response.status === 404) notFound();
  if (!response.ok) throw new Error(`The API answered ${response.status} to ${path}.`);
  return response.json();
}

export const readEvents = () => read<EventSummary[]>('/events');
export const readEvent = (id: string) => read<EventDetails>(`/events/${encodeURIComponent(id)}`);
export const readSeats = (id: string) => read<MapSeat[]>(`/events/${encodeURIComponent(id)}/seats`);
