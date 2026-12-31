import type { ReactNode } from 'react';
import type { Artwork } from '@/lib/types';
import { PosterArt } from './poster-art';

export function ShowBanner({
  artwork,
  className = '',
  children,
}: {
  artwork: Artwork;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`relative isolate flex flex-col justify-end overflow-hidden ${className}`}>
      <PosterArt artwork={artwork} className="absolute inset-0 -z-10 size-full" />
      <div className="absolute inset-0 -z-10 bg-linear-to-t from-pit via-pit/70 to-pit/10" />
      {children}
    </div>
  );
}
