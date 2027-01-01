import type { SVGProps } from 'react';
import type { Artwork } from '@/lib/types';

const chance = (seed: number) => {
  const value = Math.sin(seed * 127.1) * 43758.5453;
  return value - Math.floor(value);
};
const range = (count: number) => Array.from({ length: count }, (_, index) => index);

const SCENES: Record<Artwork, () => React.ReactNode> = {
  signal: Signal,
  moons: Moons,
  ghostlight: GhostLight,
  beams: Beams,
};

export function PosterArt({ artwork, ...rest }: { artwork: Artwork } & SVGProps<SVGSVGElement>) {
  const Scene = SCENES[artwork] ?? Beams;
  return (
    <svg viewBox="0 0 600 800" preserveAspectRatio="xMidYMid slice" aria-hidden="true" {...rest}>
      <Scene />
    </svg>
  );
}

function Signal() {
  const tip = { x: 300, y: 262 };
  return (
    <>
      <defs>
        <linearGradient id="signal-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#0d0e3c" />
          <stop offset=".45" stopColor="#2d2fb0" />
          <stop offset=".68" stopColor="#a63fb0" />
          <stop offset=".8" stopColor="#ff7f8f" />
        </linearGradient>
        <radialGradient id="signal-moon">
          <stop offset=".6" stopColor="#ffe9c9" />
          <stop offset="1" stopColor="#ffb7a1" />
        </radialGradient>
        <radialGradient id="signal-halo">
          <stop offset="0" stopColor="#ff6f9c" stopOpacity=".75" />
          <stop offset="1" stopColor="#ff6f9c" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="600" height="800" fill="url(#signal-sky)" />
      {range(70).map((star) => (
        <circle
          key={star}
          cx={Math.round(chance(star + 1) * 600)}
          cy={Math.round(chance(star + 91) * 430)}
          r={(0.7 + chance(star + 191) * 1.7).toFixed(1)}
          fill="#fff"
          opacity={(0.35 + chance(star + 291) * 0.6).toFixed(2)}
        />
      ))}
      <circle cx="446" cy="178" r="74" fill="url(#signal-moon)" />
      <g fill="#e79a90" opacity=".45">
        <circle cx="424" cy="160" r="15" />
        <circle cx="470" cy="206" r="21" />
        <circle cx="466" cy="146" r="8" />
      </g>
      <circle cx={tip.x} cy={tip.y} r="190" fill="url(#signal-halo)" />
      <g fill="none" stroke="#ff6f9c" strokeLinecap="round">
        {range(5).map((wave) => {
          const radius = 48 + wave * 46;
          const dx = radius * Math.cos(0.62);
          const dy = radius * Math.sin(0.62);
          return (
            <g key={wave} strokeWidth={13 - wave * 2} opacity={1 - wave * 0.16}>
              <path
                d={`M${tip.x + dx} ${tip.y - dy}A${radius} ${radius} 0 0 1 ${tip.x + dx} ${tip.y + dy}`}
              />
              <path
                d={`M${tip.x - dx} ${tip.y - dy}A${radius} ${radius} 0 0 0 ${tip.x - dx} ${tip.y + dy}`}
              />
            </g>
          );
        })}
      </g>
      <path d="M0 566Q90 500 190 548T392 520 600 560V800H0z" fill="#5a2ba0" />
      <path d="M0 620Q130 548 268 606T600 588V800H0z" fill="#2c1c7c" />
      <g stroke="#0b0b2c" strokeWidth="7" strokeLinecap="round" fill="none">
        <path d={`M${tip.x} ${tip.y}V324M${tip.x - 8} 324L236 652M${tip.x + 8} 324L364 652`} />
        <path
          strokeWidth="4.5"
          d="M286 356H314M278 398H322L286 356M314 356L278 398M269 444H331L278 398M322 398L269 444M259 496H341L269 444M331 444L259 496M248 554H352L259 496M341 496L248 554M236 616H364L248 554M352 554L236 616"
        />
      </g>
      <circle cx={tip.x} cy={tip.y} r="13" fill="#fff1dc" />
      <path d="M0 676Q150 610 330 664T600 646V800H0z" fill="#0b0b2c" />
      <g fill="#0b0b2c">
        <path d="M92 648V606l30-24 30 24v44zM70 652l12-58 12 58zM166 652l14-72 14 72zM196 656l10-48 10 48z" />
        <path d="M430 652l14-78 14 78zM462 652l11-54 11 54zM506 652l16-88 16 88zM544 652l11-50 11 50z" />
      </g>
      <rect x="114" y="612" width="17" height="19" fill="#ffc247" />
    </>
  );
}

const MOONS = [
  { string: 0, y: 196, r: 34, phase: 0.55 },
  { string: 1, y: 372, r: 44, phase: -0.35 },
  { string: 2, y: 250, r: 92, phase: 0.42 },
  { string: 3, y: 452, r: 38, phase: 0.1 },
  { string: 4, y: 168, r: 40, phase: -0.6 },
  { string: 4, y: 404, r: 27, phase: 0.5 },
  { string: 0, y: 460, r: 24, phase: -0.2 },
];

const cloud = (y: number, bump: number, shift: number) => {
  const bumps = range(9).map((index) => {
    const r = bump * (0.75 + chance(index + shift) * 0.6);
    return `a${r.toFixed(0)} ${(r * 0.8).toFixed(0)} 0 0 1 ${(bump * 1.5).toFixed(0)} ${index % 2 ? 12 : -12}`;
  });
  return `M${-bump - shift} 820V${y}${bumps.join('')}V820z`;
};

function Moons() {
  const x = (string: number) => 90 + string * 105;
  return (
    <>
      <defs>
        <linearGradient id="moons-sky" x1="0" y1="0" x2=".3" y2="1">
          <stop offset="0" stopColor="#2c1040" />
          <stop offset=".55" stopColor="#8a2f6b" />
          <stop offset="1" stopColor="#f07f7a" />
        </linearGradient>
        <linearGradient id="moons-paper" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fff3d9" />
          <stop offset="1" stopColor="#ffbf7d" />
        </linearGradient>
        <filter id="moons-shadow" x="-30%" y="-30%" width="160%" height="170%">
          <feDropShadow dx="7" dy="13" stdDeviation="8" floodColor="#1c0620" floodOpacity=".6" />
        </filter>
      </defs>
      <rect width="600" height="800" fill="url(#moons-sky)" />
      <path
        d="M-20 0H620V70Q540 104 470 66T320 74 170 62 40 82-20 60z"
        fill="#220a31"
        filter="url(#moons-shadow)"
      />
      <g stroke="#ffe2b8" strokeWidth="1.6" opacity=".75">
        {range(5).map((string) => (
          <path key={string} d={`M${x(string)} 40V640`} />
        ))}
      </g>
      {MOONS.map(({ string, y, r, phase }) => (
        <g
          key={`${string}-${y}`}
          filter="url(#moons-shadow)"
          transform={`rotate(${phase * 24} ${x(string)} ${y})`}
        >
          <path
            d={`M${x(string)} ${y - r}A${r} ${r} 0 1 1 ${x(string)} ${y + r}A${(r * (1.1 + Math.abs(phase))).toFixed(1)} ${(r * (1.1 + Math.abs(phase))).toFixed(1)} 0 0 0 ${x(string)} ${y - r}z`}
            fill="url(#moons-paper)"
            transform={phase < 0 ? `translate(${2 * x(string)} 0) scale(-1 1)` : undefined}
          />
          <circle cx={x(string)} cy={y - r} r="4" fill="#ffe2b8" />
        </g>
      ))}
      <path d={cloud(560, 62, 12)} fill="#c9507f" filter="url(#moons-shadow)" />
      <path d={cloud(628, 74, 47)} fill="#8c2f68" filter="url(#moons-shadow)" />
      <path d={cloud(700, 66, 5)} fill="#4a1745" filter="url(#moons-shadow)" />
    </>
  );
}

function GhostLight() {
  const fold = (index: number, side: 1 | -1) => {
    const start = side === 1 ? index * 34 : 600 - index * 34;
    const bottom = start + side * 6;
    return `M${start} 0C${start + side * 20} 260 ${start - side * 4} 500 ${bottom} 690H${bottom + side * 34}C${start + side * 24} 500 ${start + side * 52} 260 ${start + side * 34} 0z`;
  };
  return (
    <>
      <defs>
        <radialGradient id="ghost-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#fff0bf" />
          <stop offset=".12" stopColor="#ffc861" stopOpacity=".85" />
          <stop offset=".45" stopColor="#e2603a" stopOpacity=".4" />
          <stop offset="1" stopColor="#7a1020" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="ghost-floor" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#c8703a" />
          <stop offset="1" stopColor="#4a1a14" />
        </linearGradient>
        <linearGradient id="ghost-fold" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#6d0f1d" />
          <stop offset=".5" stopColor="#d23a45" />
          <stop offset="1" stopColor="#7c1220" />
        </linearGradient>
        <radialGradient id="ghost-pool">
          <stop offset="0" stopColor="#ffe3a0" stopOpacity=".85" />
          <stop offset="1" stopColor="#ffb05a" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="600" height="800" fill="#2a0610" />
      <path d="M0 560H600V800H0z" fill="url(#ghost-floor)" />
      <g stroke="#3b120f" strokeWidth="2.5" opacity=".65">
        {range(15).map((board) => (
          <path key={board} d={`M${300 + (board - 7) * 46} 560L${300 + (board - 7) * 118} 800`} />
        ))}
      </g>
      <circle cx="300" cy="306" r="330" fill="url(#ghost-glow)" />
      <ellipse cx="300" cy="622" rx="240" ry="50" fill="url(#ghost-pool)" />
      <path d="M388 640L520 700 540 688 410 628z" fill="#2a0a0b" opacity=".55" />
      <g stroke="#1d0509" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" fill="none">
        <path d="M416 470V640M416 556H362V640" />
        <path d="M416 474H372" strokeWidth="6" />
        <path d="M416 506H378" strokeWidth="6" />
      </g>
      <path d="M356 548H422V560H356z" fill="#1d0509" />
      <g stroke="#1d0509" strokeLinecap="round" fill="none">
        <path d="M300 352V616" strokeWidth="8" />
        <path d="M300 612L258 634M300 612L342 634M300 612V640" strokeWidth="8" />
      </g>
      <circle cx="300" cy="306" r="34" fill="#fff6d8" />
      <path d="M288 336H312V356H288z" fill="#1d0509" />
      <g fill="none" stroke="#1d0509" strokeWidth="3" opacity=".7">
        <ellipse cx="300" cy="306" rx="46" ry="50" />
        <ellipse cx="300" cy="306" rx="20" ry="50" />
        <path d="M254 306H346" />
      </g>
      <g fill="url(#ghost-fold)">
        {range(5).map((index) => (
          <path key={index} d={fold(index, 1)} />
        ))}
        {range(5).map((index) => (
          <path key={index} d={fold(index, -1)} />
        ))}
      </g>
      <g fill="#8e1626" stroke="#5a0a16" strokeWidth="2">
        {range(6).map((swag) => (
          <path
            key={swag}
            d={`M${swag * 100} 0H${swag * 100 + 100}V44Q${swag * 100 + 50} 120 ${swag * 100} 44z`}
          />
        ))}
      </g>
      <g fill="none" stroke="#ffc247" strokeWidth="5">
        {range(6).map((swag) => (
          <path key={swag} d={`M${swag * 100} 48Q${swag * 100 + 50} 124 ${swag * 100 + 100} 48`} />
        ))}
      </g>
    </>
  );
}

const LAMPS = [
  { x: 70, to: 420, color: '#48e0c8' },
  { x: 185, to: 90, color: '#ffc247' },
  { x: 300, to: 330, color: '#ff7f8f' },
  { x: 415, to: 560, color: '#ffc247' },
  { x: 530, to: 170, color: '#48e0c8' },
];

function Beams() {
  return (
    <>
      <defs>
        <linearGradient id="beams-air" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#04242c" />
          <stop offset="1" stopColor="#0e5a62" />
        </linearGradient>
        {LAMPS.map(({ x, color }) => (
          <linearGradient key={x} id={`beams-${x}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity=".95" />
            <stop offset="1" stopColor={color} stopOpacity=".12" />
          </linearGradient>
        ))}
      </defs>
      <rect width="600" height="800" fill="url(#beams-air)" />
      <g style={{ mixBlendMode: 'screen' }}>
        {LAMPS.map(({ x, to }) => (
          <path
            key={x}
            d={`M${x - 9} 104L${to - 96} 690H${to + 96}L${x + 9} 104z`}
            fill={`url(#beams-${x})`}
          />
        ))}
        {LAMPS.map(({ x, to, color }) => (
          <ellipse key={x} cx={to} cy="690" rx="98" ry="24" fill={color} opacity=".45" />
        ))}
      </g>
      <g stroke="#02161b" strokeWidth="6" fill="none">
        <path d="M0 46H600M0 78H600" />
        <path
          d="M0 78L40 46 80 78 120 46 160 78 200 46 240 78 280 46 320 78 360 46 400 78 440 46 480 78 520 46 560 78 600 46"
          strokeWidth="4"
        />
      </g>
      {LAMPS.map(({ x, to }) => (
        <path
          key={x}
          d="M-15-26H15L20 18H-20z"
          fill="#02161b"
          transform={`translate(${x} 96) rotate(${(((x - to) / 586) * 45).toFixed(1)})`}
        />
      ))}
      <path d="M0 720H600V800H0z" fill="#02161b" />
    </>
  );
}
