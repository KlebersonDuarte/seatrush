export type SeatLook = 'free' | 'held' | 'sold' | 'mine';

const BACK = 'M-14 12V-5C-14-13-9-16 0-16S14-13 14-5V12z';
const SHINE = 'M-10 4V-5C-10-10-7-12 0-12S10-10 10-5V4C5 1-5 1-10 4z';
const CUSHION = 'M-17 9a4 4 0 0 1 4-4H13a4 4 0 0 1 4 4v3a5 5 0 0 1-5 5H-12a5 5 0 0 1-5-5z';
const mix = (light: string, amount: number) => `color-mix(in srgb, ${light} ${amount}%, var(--color-pit))`;

export function SeatShapes() {
  return (
    <defs>
      <g id="seat-free">
        <path d={BACK} fill="var(--color-velvet)" stroke="var(--color-velvet-edge)" strokeWidth="1.2" />
        <path d={SHINE} fill="#fff" opacity=".12" />
        <path d={CUSHION} fill={mix('var(--color-velvet)', 70)} />
      </g>
      <g id="seat-held">
        <path
          d={BACK}
          fill={mix('var(--color-velvet)', 40)}
          stroke="var(--color-velvet-edge)"
          strokeDasharray="3 3"
        />
        <circle r="13" fill="var(--color-phone)" opacity=".14" />
        <rect x="-4.5" y="-8" width="9" height="15" rx="2" fill="var(--color-phone)" />
      </g>
      <g id="seat-sold">
        <path
          d="M-17 17C-17 5-9 3-3.5 2.5v-3h7v3C9 3 17 5 17 17z"
          fill="var(--color-pit)"
          stroke="var(--color-velvet)"
          strokeWidth="1"
        />
        <circle cy="-6" r="8" fill="var(--color-pit)" stroke="var(--color-velvet)" strokeWidth="1" />
      </g>
      <g id="seat-mine">
        <circle r="24" fill="var(--color-tungsten)" opacity=".22" />
        <path d={BACK} fill="var(--color-tungsten)" stroke="var(--color-stock)" strokeWidth="1.5" />
        <path d={SHINE} fill="#fff" opacity=".45" />
        <path d={CUSHION} fill="var(--color-tungsten-deep)" />
      </g>
    </defs>
  );
}

const LOOKS: [SeatLook, string][] = [
  ['free', 'Free'],
  ['held', 'Someone is deciding'],
  ['sold', 'Sold'],
  ['mine', 'Yours'],
];

export function SeatLegend() {
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-mist" aria-label="What each seat means">
      {LOOKS.map(([look, name]) => (
        <li key={look} className="flex items-center gap-1.5">
          <svg viewBox="-20 -20 40 40" className="size-6" aria-hidden="true">
            <use href={`#seat-${look}`} />
          </svg>
          {name}
        </li>
      ))}
    </ul>
  );
}
