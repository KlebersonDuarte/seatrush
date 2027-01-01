export type SaleStatus = 'scheduled' | 'on_sale' | 'closed';
export type SeatStatus = 'available' | 'held' | 'sold';
export type Artwork = 'beams' | 'signal' | 'moons' | 'ghostlight';
export type PriceType = 'full' | 'half' | 'senior';
export type OrderStatus = 'reserved' | 'paying' | 'paid' | 'released' | 'expired' | 'cancelled';
export type PaymentStatus = 'requested' | 'approved' | 'declined' | 'not_sent' | 'refunding' | 'refunded';
export type PaymentScenario = 'approve' | 'decline' | 'repeat' | 'late' | 'silent';

export interface EventSummary {
  id: string;
  name: string;
  artwork: Artwork;
  room: string;
  city: string;
  salesOpenAt: string;
  startsAt: string;
  status: SaleStatus;
  lowestPriceCents: number;
  highestPriceCents: number;
  totalTickets: number;
  ticketsLeft: number;
}

export interface PriceArea {
  area: string;
  fullPriceCents: number;
  halfPriceCents: number;
}

export interface EventDetails {
  id: string;
  name: string;
  artwork: Artwork;
  room: string;
  city: string;
  salesOpenAt: string;
  startsAt: string;
  status: SaleStatus;
  totalTickets: number;
  ticketsLeft: number;
  halfPriceTickets: number;
  halfPriceTicketsLeft: number;
  halfPriceReservedUntil: string;
  hasLine: boolean;
  entryPaused: boolean;
  now: string;
  areas: PriceArea[];
}

export interface Place {
  area: string;
  row: string;
  number: number;
}

export interface MapSeat extends Place {
  id: string;
  status: SeatStatus;
}

export type LinePhase = 'none' | 'early' | 'waiting' | 'called' | 'inside' | 'ended';

export interface LinePlace {
  phase: LinePhase;
  position: number;
  people: number;
  secondsLeft: number;
  soldOut: boolean;
  paused: boolean;
  entryPaused: boolean;
}

export interface RoomUpdate {
  complete: boolean;
  paused: boolean;
  entryPaused: boolean;
  salesOpenAt: string;
  ticketsLeft: number;
  halfPriceTicketsLeft: number;
  seats: { id: string; status: SeatStatus }[];
}

export interface ReservedSeat extends Place {
  seatId: string;
  priceType: PriceType;
  priceCents: number;
}

export interface Reservation {
  id: string;
  status: OrderStatus;
  secondsLeft: number;
  totalCents: number;
  seats: ReservedSeat[];
}

export interface OrderSeat extends ReservedSeat {
  ticketCode: string | null;
}

export interface OrderDetails {
  id: string;
  eventId: string;
  eventName: string;
  artwork: Artwork;
  room: string;
  city: string;
  startsAt: string;
  status: OrderStatus;
  buyerName: string | null;
  totalCents: number;
  secondsLeft: number;
  paidAt: string | null;
  cancelUntil: string | null;
  accessCode: string;
  paymentStatus: PaymentStatus | null;
  seats: OrderSeat[];
}

export interface OrderSummary {
  id: string;
  eventId: string;
  eventName: string;
  artwork: Artwork;
  startsAt: string;
  status: OrderStatus;
  totalCents: number;
  seats: number;
}

export interface Room {
  id: string;
  name: string;
  city: string;
  areas: { area: string; rows: number; seats: number }[];
}

export interface OwnEvent {
  id: string;
  name: string;
  artwork: Artwork;
  room: string;
  city: string;
  salesOpenAt: string;
  startsAt: string;
  status: SaleStatus;
  admissionLimit: number | null;
  entryPaused: boolean;
  totalTickets: number;
  ticketsSold: number;
  revenueCents: number;
}

export interface NewEvent {
  roomId: string;
  name: string;
  artwork: Artwork;
  admissionLimit: number | null;
  salesOpenAt: string | null;
  startsAt: string;
  prices: { area: string; fullPriceCents: number }[];
}

export interface AreaSales {
  area: string;
  seats: number;
  full: number;
  half: number;
  senior: number;
  sold: number;
  held: number;
}

export interface SalesReport {
  now: string;
  status: SaleStatus;
  salesOpenAt: string;
  admissionLimit: number | null;
  entryPaused: boolean;
  revenueCents: number;
  returnedTickets: number;
  returnedCents: number;
  areas: AreaSales[];
  pace: number[];
}

export interface SalesUpdate {
  paused: boolean;
  report: SalesReport | null;
  line: { waiting: number; called: number; inside: number } | null;
}
