type Hair = 'short' | 'bun' | 'long' | 'round' | 'cap' | 'beanie' | 'scarf' | 'hat';

interface Look {
  hair: Hair;
  hairColor: string;
  skin: string;
  coat: string;
  legs: string;
  height: number;
  wears?: 'dress' | 'long coat';
  holds?: 'phone' | 'bag' | 'flowers';
}

const CROWD: Look[] = [
  {
    hair: 'bun',
    hairColor: '#2b1a1d',
    skin: '#b9795a',
    coat: '#a5445a',
    legs: '#231c33',
    height: 0.94,
    holds: 'bag',
  },
  {
    hair: 'cap',
    hairColor: '#e0b04c',
    skin: '#7c4a35',
    coat: '#3f7f86',
    legs: '#1d2338',
    height: 1.04,
    holds: 'phone',
  },
  {
    hair: 'long',
    hairColor: '#8b3f2a',
    skin: '#e0ab8b',
    coat: '#6b56a8',
    legs: '#e0ab8b',
    height: 0.92,
    wears: 'dress',
  },
  {
    hair: 'short',
    hairColor: '#d9d2cf',
    skin: '#d59d7e',
    coat: '#77664b',
    legs: '#262033',
    height: 1,
    wears: 'long coat',
    holds: 'flowers',
  },
  {
    hair: 'round',
    hairColor: '#1c1218',
    skin: '#6a3d2c',
    coat: '#d0734a',
    legs: '#2a2f55',
    height: 0.97,
    holds: 'phone',
  },
  {
    hair: 'scarf',
    hairColor: '#4f8f7c',
    skin: '#c68b69',
    coat: '#2f5f6e',
    legs: '#1c2a3a',
    height: 0.9,
    wears: 'long coat',
    holds: 'bag',
  },
  { hair: 'beanie', hairColor: '#c2483f', skin: '#e3b496', coat: '#4a5f9c', legs: '#20202f', height: 1.06 },
  {
    hair: 'hat',
    hairColor: '#3a2a3f',
    skin: '#a56a4c',
    coat: '#5a4a6e',
    legs: '#1b1728',
    height: 1.02,
    wears: 'long coat',
  },
];

const YOU: Look = {
  hair: 'short',
  hairColor: '#3a2027',
  skin: '#c98d6b',
  coat: '#ffc247',
  legs: '#2c2450',
  height: 1,
};

const BODIES = {
  jacket: 'M33 58Q50 47 66 57L69 116Q50 122 31 116Z',
  dress: 'M36 58Q50 49 63 57L64 92L77 158Q50 168 24 158L37 92Z',
  'long coat': 'M33 58Q50 47 66 57L70 112L74 172Q50 179 27 172L31 112Z',
};

export function PersonArt({ seed, isYou = false }: { seed: number; isYou?: boolean }) {
  const look = isYou ? YOU : (CROWD[((seed % CROWD.length) + CROWD.length) % CROWD.length] ?? YOU);
  const { coat, legs, skin, height, wears = 'jacket', holds } = look;
  const isDress = wears === 'dress';
  return (
    <svg
      viewBox="0 0 100 240"
      className="absolute bottom-0 left-1/2 h-full max-w-none origin-bottom -translate-x-1/2 overflow-visible"
      style={{ scale: height }}
      aria-hidden="true"
    >
      {holds === 'phone' && (
        <radialGradient id="phone-light">
          <stop offset="0" stopColor="#d6e8ff" stopOpacity=".42" />
          <stop offset="1" stopColor="#d6e8ff" stopOpacity="0" />
        </radialGradient>
      )}
      <ellipse cx="52" cy="236" rx="34" ry="5" fill="#04030e" opacity=".5" />
      <path
        d={
          isDress
            ? 'M40 150L39 226H49L51 150ZM54 150L56 226H66L64 150Z'
            : 'M33 110L35 228H48L51 134L55 228H68L68 110Z'
        }
        fill={legs}
      />
      <path
        d="M33 236V230Q34 225 41 225H47Q55 230 57 236ZM54 236V230Q55 225 62 225H67Q75 230 77 236Z"
        fill={isYou ? '#fff1d6' : '#0f0c1c'}
      />
      <path d="M45 40H57V56Q51 61 45 56Z" fill={skin} />
      <path d={BODIES[wears]} fill={coat} />
      <path d={BODIES[wears]} fill="#0b0716" opacity=".28" clipPath="inset(0 45% 0 0)" />
      {wears === 'long coat' && (
        <path d="M56 58L60 174" stroke="#0b0716" strokeOpacity=".35" strokeWidth="2" />
      )}
      <Head look={look} />
      <Arm look={look} />
      {holds === 'bag' && (
        <g>
          <path d="M37 60L58 118" stroke="#17112b" strokeWidth="3.5" />
          <rect x="45" y="114" width="27" height="22" rx="5" fill="#d9a25c" />
          <path d="M45 122H72" stroke="#8f5f2c" strokeWidth="2.5" />
        </g>
      )}
      <path
        d={isDress ? 'M63 57L64 92L77 158' : wears === 'long coat' ? 'M66 57L70 112L74 172' : 'M66 57L69 116'}
        fill="none"
        stroke="#ffe3a6"
        strokeWidth="2.5"
        strokeLinecap="round"
        opacity=".75"
      />
    </svg>
  );
}

function Arm({ look: { coat, skin, holds } }: { look: Look }) {
  const isRaised = holds === 'phone' || holds === 'flowers';
  const path = isRaised ? 'M42 66L45 96L66 92' : 'M41 66Q36 92 41 116';
  return (
    <g fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d={path} stroke="#0b0716" strokeOpacity=".35" strokeWidth="16" />
      <path d={path} stroke={coat} strokeWidth="13" />
      <circle cx={isRaised ? 70 : 41} cy={isRaised ? 91 : 122} r="5.5" fill={skin} />
      {holds === 'phone' && (
        <>
          <circle cx="68" cy="62" r="40" fill="url(#phone-light)" stroke="none" />
          <rect x="69" y="73" width="7" height="17" rx="2" fill="#e9f3ff" />
        </>
      )}
      {holds === 'flowers' && (
        <g>
          <path d="M66 96L76 66L84 76L74 98Z" fill="#fff1d6" />
          <circle cx="74" cy="62" r="6.5" fill="#ff6f7f" />
          <circle cx="84" cy="66" r="6.5" fill="#ff9d6f" />
          <circle cx="81" cy="56" r="6.5" fill="#ffd08a" />
        </g>
      )}
    </g>
  );
}

function Head({ look: { hair, hairColor, skin } }: { look: Look }) {
  return (
    <g>
      {hair === 'long' && <path d="M36 30Q33 60 37 82Q47 86 54 78L52 26Z" fill={hairColor} />}
      {hair === 'round' && <circle cx="48" cy="25" r="23" fill={hairColor} />}
      {hair === 'bun' && <circle cx="33" cy="15" r="8.5" fill={hairColor} />}
      <path d="M38 28Q38 13 52 13Q66 14 66 27L70 34Q70 36 66 36Q66 47 55 47Q39 46 38 28Z" fill={skin} />
      <circle cx="60.5" cy="28" r="1.7" fill="#17112b" />
      {(hair === 'short' || hair === 'bun' || hair === 'long') && (
        <path d="M35 32Q31 9 52 8Q67 8 67 22Q56 23 50 20Q49 31 42 36Z" fill={hairColor} />
      )}
      {hair === 'round' && <path d="M34 34Q32 8 52 7Q66 8 66 20Q55 22 49 21Q48 32 41 38Z" fill={hairColor} />}
      {hair === 'cap' && <path d="M36 25Q36 8 52 8Q65 8 66 21L80 24Q80 27 74 27H36Z" fill={hairColor} />}
      {hair === 'beanie' && (
        <>
          <path d="M36 26Q34 5 52 5Q67 5 67 22Z" fill={hairColor} />
          <path d="M35 27L68 22V16L35 20Z" fill="#fff1d6" />
          <circle cx="50" cy="4" r="5" fill="#fff1d6" />
        </>
      )}
      {hair === 'scarf' && (
        <path
          d="M56 11Q34 5 33 32Q31 52 38 62Q50 68 63 58Q63 51 56 47Q47 42 49 28Q50 18 62 17Q61 12 56 11Z"
          fill={hairColor}
        />
      )}
      {hair === 'hat' && (
        <>
          <path d="M39 18Q38 1 52 2Q66 1 66 16Z" fill={hairColor} />
          <path d="M29 20Q52 10 77 18Q76 24 66 22Q50 20 38 25Q30 26 29 20Z" fill={hairColor} />
          <path d="M39 17Q52 11 66 15" stroke="#d9882a" strokeWidth="3.5" fill="none" />
          <path d="M38 26Q38 36 42 38L46 26Z" fill="#2b1a1d" />
        </>
      )}
    </g>
  );
}
