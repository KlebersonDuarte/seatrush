const ZONE = 'America/Sao_Paulo';

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'BRL' });
const date = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: ZONE,
});
const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: ZONE });
const day = new Intl.DateTimeFormat('en-GB', { day: '2-digit', timeZone: ZONE });
const month = new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: ZONE });

export const formatMoney = (cents: number) => money.format(cents / 100).replace(/\.00$/, '');
export const formatDate = (iso: string) => date.format(new Date(iso));
export const formatTime = (iso: string) => time.format(new Date(iso));
export const formatMoment = (iso: string) => `${formatDate(iso)}, ${formatTime(iso)}`;
export const formatDay = (iso: string) => day.format(new Date(iso));
export const formatMonth = (iso: string) => month.format(new Date(iso));
export const formatCount = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;

export function formatClock(seconds: number) {
  const left = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
}

export function formatWait(seconds: number) {
  const left = Math.max(0, Math.ceil(seconds));
  const days = Math.floor(left / 86_400);
  const hours = Math.floor((left % 86_400) / 3_600);
  const minutes = Math.floor((left % 3_600) / 60);
  if (days > 0) return `${formatCount(days, 'day')} ${formatCount(hours, 'hour')}`;
  if (hours > 0) return `${formatCount(hours, 'hour')} ${formatCount(minutes, 'minute')}`;
  return formatClock(left);
}
