import type { ReactNode } from 'react';
import { Audience } from './audience';

export function MessagePage({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <section className="relative isolate min-h-[70dvh] overflow-hidden px-4 pt-12 pb-64 sm:px-8 sm:pt-20">
      <h1 className="max-w-[16ch] title-big">{title}</h1>
      <div className="mt-5 flex max-w-[52ch] flex-col items-start gap-5 text-lg text-mist">{children}</div>
      <Audience
        id="empty-room"
        rows={5}
        taken={0}
        className="absolute inset-x-0 bottom-0 -z-10 h-60 w-full"
      />
    </section>
  );
}
