'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { hasCode } from '@/lib/api';
import { organizer } from '@/lib/organizer';

const LINK = 'py-2 hover:text-tungsten aria-[current=page]:text-tungsten';

export function SiteHeader() {
  const path = usePathname();
  const isBackstage = path.startsWith('/organizer') && path !== '/organizer/sign-in';
  const linkTo = (address: string, name: string) => (
    <Link href={address} className={LINK} aria-current={path === address ? 'page' : undefined}>
      {name}
    </Link>
  );
  return (
    <header className="relative z-10 flex min-h-16 flex-wrap items-center justify-between gap-x-4 px-4 py-2 sm:px-8">
      <Link
        href={isBackstage ? '/organizer' : '/'}
        className="font-display font-black text-4xl text-tungsten leading-none hover:text-stock max-[22rem]:text-3xl"
      >
        SeatRush
      </Link>
      <nav aria-label="Main" className="flex gap-5 font-bold sm:gap-6">
        {isBackstage ? (
          <>
            {linkTo('/organizer', 'Your events')}
            <SignOut />
          </>
        ) : (
          <>
            {linkTo('/', 'Events')}
            {linkTo('/orders', 'My tickets')}
          </>
        )}
      </nav>
    </header>
  );
}

function SignOut() {
  const [isLeaving, setIsLeaving] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);
  const leave = async () => {
    setIsLeaving(true);
    setHasFailed(false);
    try {
      await organizer.signOut();
    } catch (error) {
      if (!hasCode(error, 'sign_in_required')) {
        setHasFailed(true);
        return setIsLeaving(false);
      }
    }
    window.location.assign('/organizer/sign-in');
  };
  return (
    <>
      <button
        type="button"
        className="cursor-pointer py-2 font-bold hover:text-tungsten"
        disabled={isLeaving}
        onClick={leave}
      >
        {isLeaving ? 'Signing out' : 'Sign out'}
      </button>
      <span role="alert" className="absolute top-full right-4 sm:right-8">
        {hasFailed && (
          <span className="block animate-rise border-tally border-l-4 bg-pit px-4 py-3 font-normal">
            The box office did not answer. You may still be signed in, so try again.
          </span>
        )}
      </span>
    </>
  );
}
