import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { SeatPicker } from '@/components/seat-picker';
import { readEvent, readSeats } from '@/lib/box-office';
import { isUuid } from '@/lib/ids';

type Props = PageProps<'/events/[id]'>;

const findEvent = cache((id: string) => (isUuid(id) ? readEvent(id) : notFound()));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: (await findEvent((await params).id)).name };
}

export default async function EventPage({ params }: Props) {
  const event = await findEvent((await params).id);
  return <SeatPicker key={event.id} event={event} seats={await readSeats(event.id)} />;
}
