import type { PriceType } from './types';

function read(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch {
    return;
  }
}

const isPriceType = (value: unknown): value is PriceType =>
  value === 'full' || value === 'half' || value === 'senior';

export function loadChoices(eventId: string): Map<string, PriceType> {
  try {
    const saved: unknown = JSON.parse(read(`choices:${eventId}`) ?? '[]');
    if (!Array.isArray(saved)) return new Map();
    return new Map(saved.filter((item) => Array.isArray(item) && isPriceType(item[1])));
  } catch {
    return new Map();
  }
}

export const saveChoices = (eventId: string, choices: ReadonlyMap<string, PriceType>) =>
  write(`choices:${eventId}`, choices.size === 0 ? null : JSON.stringify([...choices]));

const DRAFT = 'new-event';

export const loadDraft = () => read(DRAFT);
export const saveDraft = (draft: string | null) => write(DRAFT, draft);

const keysInMemory = new Map<string, string>();

export function paymentKey(reservationId: string): string {
  const saved = read(`payment:${reservationId}`) ?? keysInMemory.get(reservationId);
  const key = saved ?? createKey();
  keysInMemory.set(reservationId, key);
  write(`payment:${reservationId}`, key);
  return key;
}

export function forgetPaymentKey(reservationId: string) {
  keysInMemory.delete(reservationId);
  write(`payment:${reservationId}`, null);
}

// randomUUID only exists on secure addresses, and a phone may open the site by the computer's local address.
export function createKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}
