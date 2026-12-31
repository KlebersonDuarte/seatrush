import type { Metadata } from 'next';
import { OrderList } from '@/components/order-list';

export const metadata: Metadata = { title: 'My tickets' };

export default function OrdersPage() {
  return (
    <div className="facade min-h-[70dvh]">
      <OrderList />
    </div>
  );
}
