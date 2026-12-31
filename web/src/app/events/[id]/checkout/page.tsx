import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Checkout } from '@/components/checkout';
import { readEvent } from '@/lib/box-office';
import { isUuid } from '@/lib/ids';

export const metadata: Metadata = { title: 'Payment' };

export default async function CheckoutPage({ params }: PageProps<'/events/[id]/checkout'>) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  return <Checkout event={await readEvent(id)} />;
}
