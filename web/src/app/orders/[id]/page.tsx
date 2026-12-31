import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { OrderView } from '@/components/order-view';
import { isUuid } from '@/lib/ids';

export const metadata: Metadata = { title: 'Order', robots: { index: false } };

export default async function OrderPage({ params }: PageProps<'/orders/[id]'>) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  return <OrderView orderId={id} />;
}
