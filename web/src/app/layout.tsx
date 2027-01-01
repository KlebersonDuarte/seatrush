import '@fontsource-variable/atkinson-hyperlegible-next';
import '@fontsource-variable/big-shoulders';
import './globals.css';
import { MotionConfig } from 'motion/react';
import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import { SiteHeader } from '@/components/site-header';

export const metadata: Metadata = {
  title: { default: 'SeatRush', template: '%s | SeatRush' },
  description:
    'Choose your seat on a live map and hold it while you pay. A demonstration with fictitious events.',
};

export const viewport: Viewport = { themeColor: '#14152f' };

export default async function RootLayout({ children }: { children: ReactNode }) {
  await connection();
  return (
    <html lang="en">
      <body className="flex flex-col">
        <a href="#main" className="button button-main fixed -top-20 left-4 z-50 focus:top-3">
          Skip to content
        </a>
        <SiteHeader />
        <noscript>
          <p className="bg-stock px-4 py-3 text-ink sm:px-8">
            You can read about the events here. Choosing seats needs JavaScript, so turn it on to buy.
          </p>
        </noscript>
        <main id="main" tabIndex={-1} className="flex-1 outline-none">
          <MotionConfig reducedMotion="user">{children}</MotionConfig>
        </main>
        <footer className="mt-16 flex flex-wrap justify-between gap-x-8 gap-y-2 bg-pit px-4 py-6 text-mist sm:px-8">
          <p>Demonstration. The events are fictitious and no real money is charged.</p>
          <p className="flex flex-wrap gap-x-6 gap-y-2">
            <Link href="/organizer" className="text-link">
              For organizers
            </Link>
            <Link href="/privacy" className="text-link">
              Privacy
            </Link>
          </p>
        </footer>
      </body>
    </html>
  );
}
