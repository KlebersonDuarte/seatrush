import type {
  LinePlace,
  MapSeat,
  OrderDetails,
  OrderSummary,
  PaymentScenario,
  PriceType,
  Reservation,
} from './types';

const PATIENCE = 15_000;

export class ApiProblem extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details: {
      seatIds?: string[];
      reserveReleasedAt?: string;
      opensAt?: string;
      field?: string;
      area?: string;
    } = {},
  ) {
    super(message);
  }
}

export const messageOf = (error: unknown) =>
  error instanceof ApiProblem ? error.message : 'Something went wrong on this page. Reload it to continue.';

export const hasCode = (error: unknown, ...codes: string[]) =>
  error instanceof ApiProblem && codes.includes(error.code);

async function send(path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(`/api/v1${path}`, {
      ...init,
      cache: 'no-store',
      signal: AbortSignal.timeout(PATIENCE),
    });
  } catch {
    throw new ApiProblem(
      'unreachable',
      'The box office did not answer. Check your connection and try again.',
    );
  }
}

async function readProblem(response: Response) {
  const body = await response.json().catch(() => ({}));
  return typeof body.code === 'string' && typeof body.detail === 'string'
    ? new ApiProblem(body.code, body.detail, body)
    : new ApiProblem('unreachable', 'The box office is not answering now. Try again in a moment.');
}

export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await send(path, init);
  if (!response.ok) throw await readProblem(response);
  return (response.status === 204 ? undefined : await response.json()) as T;
}

async function withSession<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (!hasCode(error, 'buyer_session_required')) throw error;
  }
  await request('/buyer-session', { method: 'POST' });
  return call().catch((error) => {
    throw hasCode(error, 'buyer_session_required')
      ? new ApiProblem(
          'cookies_blocked',
          'This browser did not keep the cookie that holds your seats. Allow cookies for this site and try again.',
        )
      : error;
  });
}

export const post = (body?: unknown, headers: Record<string, string> = {}): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...headers },
  body: body === undefined ? undefined : JSON.stringify(body),
});

const nothingWhenMissing = (error: unknown) => {
  if (hasCode(error, 'not_found', 'buyer_session_required')) return null;
  throw error;
};

const codeHeader = (code?: string): Record<string, string> => (code ? { 'Order-Code': code } : {});

export const api = {
  readSeats: (eventId: string) => request<MapSeat[]>(`/events/${eventId}/seats`),

  joinLine: (eventId: string) => withSession(() => request<LinePlace>(`/events/${eventId}/line`, post())),

  enter: (eventId: string) => request<LinePlace>(`/events/${eventId}/line/entry`, post()),

  leaveLine: (eventId: string) => request<void>(`/events/${eventId}/line`, { method: 'DELETE' }),

  readReservation: (eventId: string) =>
    request<Reservation>(`/events/${eventId}/reservation`).catch(nothingWhenMissing),

  reserve: (eventId: string, choices: ReadonlyMap<string, PriceType>) =>
    withSession(() =>
      request<Reservation>(
        `/events/${eventId}/reservation`,
        post({ seats: [...choices].map(([seatId, priceType]) => ({ seatId, priceType })) }),
      ),
    ),

  release: (eventId: string) => request<void>(`/events/${eventId}/reservation`, { method: 'DELETE' }),

  pay: (eventId: string, key: string, buyerName: string, scenario: PaymentScenario) =>
    request<OrderDetails>(
      `/events/${eventId}/reservation/payment`,
      post({ buyerName, scenario }, { 'Idempotency-Key': key }),
    ),

  listOrders: async () => (await request<OrderSummary[]>('/orders').catch(nothingWhenMissing)) ?? [],

  readOrder: (orderId: string, code?: string) =>
    request<OrderDetails>(`/orders/${orderId}`, { headers: codeHeader(code) }).catch(nothingWhenMissing),

  cancelOrder: (orderId: string, code?: string) =>
    request<OrderDetails>(`/orders/${orderId}/cancellation`, post(undefined, codeHeader(code))),
};
