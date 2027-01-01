import type { Metadata } from 'next';
import { EventForm } from '@/components/organizer/event-form';
import { readRooms } from '@/lib/box-office';
import { localTime } from '@/lib/event-draft';

export const metadata: Metadata = { title: 'New event' };

export default async function NewEventPage() {
  const rooms = await readRooms();
  const now = new Date();
  return (
    <EventForm
      rooms={rooms}
      today={localTime(now)}
      startsAt={localTime(now, 30, '21:00')}
      salesOpenAt={localTime(now, 1, '10:00')}
    />
  );
}
