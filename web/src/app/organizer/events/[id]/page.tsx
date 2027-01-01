import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { EventPanel } from '@/components/organizer/event-panel';
import { readEvent, readOwnEvent, readSeats } from '@/lib/box-office';
import { isUuid } from '@/lib/ids';

type Props = PageProps<'/organizer/events/[id]'>;

const findOwn = cache((id: string) => (isUuid(id) ? readOwnEvent(id) : notFound()));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: `${(await findOwn((await params).id)).name}, sales` };
}

export default async function PanelPage({ params }: Props) {
  const own = await findOwn((await params).id);
  const [event, seats] = await Promise.all([readEvent(own.id), readSeats(own.id)]);
  return <EventPanel key={own.id} own={own} event={event} seats={seats} />;
}
