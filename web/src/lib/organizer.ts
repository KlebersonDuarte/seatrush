import { hasCode, post, request } from './api';
import { signInAddress } from './sign-in-address';
import type { NewEvent, OwnEvent } from './types';

const put = (body: unknown): RequestInit => ({ ...post(body), method: 'PUT' });

export const organizer = {
  signIn: (username: string, password: string) =>
    request<void>('/organizer/session', post({ username, password })),

  signOut: () => request<void>('/organizer/session', { method: 'DELETE' }),

  readEvent: (id: string) => request<OwnEvent>(`/organizer/events/${id}`),

  publish: (id: string, event: NewEvent) => request<OwnEvent>(`/organizer/events/${id}`, put(event)),

  remove: (id: string) => request<void>(`/organizer/events/${id}`, { method: 'DELETE' }),

  changeOpening: (id: string, salesOpenAt: string | null) =>
    request<void>(`/organizer/events/${id}/opening`, put({ salesOpenAt })),

  pauseEntry: (id: string, paused: boolean) =>
    request<void>(`/organizer/events/${id}/entry`, put({ paused })),
};

export function signInAgain(error: unknown) {
  if (!hasCode(error, 'sign_in_required')) return false;
  window.location.assign(signInAddress(window.location.pathname));
  return true;
}
