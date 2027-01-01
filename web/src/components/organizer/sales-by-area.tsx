import type { AreaSales } from '@/lib/types';
import { Meter } from './meter';

export const SalesByArea = ({ areas, isWide }: { areas: AreaSales[]; isWide: boolean }) =>
  areas.length === 0 ? (
    <p className="text-mist">Counting the seats.</p>
  ) : (
    <>
      <ul
        className={`grid gap-x-12 gap-y-6 ${isWide ? 'md:grid-cols-[repeat(auto-fit,minmax(17rem,1fr))]' : ''}`}
      >
        {areas.map(({ area, seats, sold, held, full, half, senior }) => (
          <li key={area}>
            <p className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4">
              <span className="font-bold text-lg">{area}</span>
              <span className="tabular-nums">
                {sold.toLocaleString('en-US')} sold of {seats.toLocaleString('en-US')}
              </span>
            </p>
            <Meter sold={sold} held={held} total={seats} />
            <p className="mt-2 text-mist tabular-nums">
              {full.toLocaleString('en-US')} full, {half.toLocaleString('en-US')} half,{' '}
              {senior.toLocaleString('en-US')} senior
              {held > 0 && `, ${held.toLocaleString('en-US')} deciding`}
            </p>
          </li>
        ))}
      </ul>
      <p className="mt-5 flex flex-wrap gap-x-6 gap-y-1 text-mist text-sm" aria-hidden="true">
        <span className="flex items-center gap-2">
          <span className="h-3 w-6 rounded-full bg-tungsten" />
          Sold
        </span>
        <span className="flex items-center gap-2">
          <span className="meter-held h-3 w-6 rounded-full" />
          Someone is deciding
        </span>
      </p>
    </>
  );
