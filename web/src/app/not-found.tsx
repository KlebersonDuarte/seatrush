import type { Metadata } from 'next';
import Link from 'next/link';
import { MessagePage } from '@/components/message-page';

export const metadata: Metadata = { title: 'Page not found' };

export default function NotFound() {
  return (
    <MessagePage title="There is nobody in this seat">
      <p>This page does not exist, or the event was removed. Check the address or choose another event.</p>
      <Link href="/" className="button button-main">
        See the events
      </Link>
    </MessagePage>
  );
}
