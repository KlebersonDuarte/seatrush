import Link from 'next/link';
import type { ReactNode } from 'react';
import { PosterArt } from './poster-art';

export function MessagePage({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <section
      data-page-show="ghostlight"
      className="relative isolate -mt-16 -mb-16 flex min-h-[calc(100dvh-4.5rem)] flex-col overflow-hidden lg:justify-center"
    >
      <div className="max-w-2xl px-4 pt-28 pb-6 sm:px-8 lg:pb-16 xl:pl-24">
        <h1 className="max-w-[16ch] title-big sign">{title}</h1>
        <div className="mt-5 flex max-w-[52ch] flex-col items-start gap-5 text-lg text-mist">{children}</div>
      </div>
      <PosterArt
        artwork="ghostlight"
        className="-z-10 min-h-80 w-full flex-1 mask-t-from-70% lg:absolute lg:inset-y-0 lg:right-0 lg:h-full lg:w-3/5 lg:mask-t-from-100% lg:mask-l-from-50%"
      />
      <div className="absolute inset-x-0 top-0 -z-10 h-28 bg-linear-to-b from-pit to-transparent" />
    </section>
  );
}

export const RemovedEvent = () => (
  <MessagePage title="This event left the program">
    <p>It was removed while you were here. Nothing was charged.</p>
    <Link href="/" className="button button-main">
      See the events
    </Link>
  </MessagePage>
);
