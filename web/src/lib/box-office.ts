import 'server-only';
import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { signInAddress } from './sign-in-address';
import type { EventDetails, EventSummary, MapSeat, OwnEvent, Room } from './types';

const address = process.env.API_URL ?? 'http://localhost:4100';

const ORGANIZER_COOKIE = '__Host-seatrush-organizer';

async function ask(path: string, headers?: HeadersInit) {
  return fetch(`${address}/api/v1${path}`, {
    cache: 'no-store',
    headers,
    signal: AbortSignal.timeout(8_000),
  });
}

async function read<T>(path: string): Promise<T> {
  return answerOf<T>(path, await ask(path));
}

async function readOwn<T>(path: string, page: string): Promise<T> {
  const session = (await cookies()).get(ORGANIZER_COOKIE)?.value ?? '';
  const response = await ask(`/organizer${path}`, { Cookie: `${ORGANIZER_COOKIE}=${session}` });
  if (response.status === 401) redirect(signInAddress(page));
  return answerOf<T>(path, response);
}

async function answerOf<T>(path: string, response: Response): Promise<T> {
  if (response.status === 404) notFound();
  if (!response.ok) throw new Error(`The API answered ${response.status} to ${path}.`);
  return response.json();
}

export const readEvents = () => read<EventSummary[]>('/events');
export const readEvent = (id: string) => read<EventDetails>(`/events/${encodeURIComponent(id)}`);
export const readSeats = (id: string) => read<MapSeat[]>(`/events/${encodeURIComponent(id)}/seats`);

export const readOwnEvents = () => readOwn<OwnEvent[]>('/events', '/organizer');
export const readRooms = () => readOwn<Room[]>('/rooms', '/organizer/new');
export const readOwnEvent = (id: string) =>
  readOwn<OwnEvent>(`/events/${encodeURIComponent(id)}`, `/organizer/events/${id}`);
