import '@fontsource-variable/atkinson-hyperlegible-next';
import '@fontsource-variable/big-shoulders';
import './globals.css';
import { MotionConfig } from 'motion/react';
import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import type { ReactNode } from 'react';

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
        <header className="relative z-10 flex min-h-16 flex-wrap items-center justify-between gap-x-4 px-4 py-2 sm:px-8">
          <Link
            href="/"
            className="font-display font-black text-4xl text-tungsten leading-none hover:text-stock max-[22rem]:text-3xl"
          >
            SeatRush
          </Link>
          <nav aria-label="Main" className="flex gap-5 font-bold sm:gap-6">
            <Link href="/" className="py-2 hover:text-tungsten">
              Events
            </Link>
            <Link href="/orders" className="py-2 hover:text-tungsten">
              My tickets
            </Link>
          </nav>
        </header>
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
          <Link href="/privacy" className="text-link">
            Privacy
          </Link>
        </footer>
      </body>
    </html>
  );
}
