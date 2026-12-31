'use client';

import { useEffect } from 'react';
import { MessagePage } from '@/components/message-page';

export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <MessagePage title="The box office is not answering">
      <p>Your seats and tickets are safe. Wait a few seconds and try again.</p>
      <button type="button" className="button button-main" onClick={() => retry()}>
        Try again
      </button>
    </MessagePage>
  );
}
