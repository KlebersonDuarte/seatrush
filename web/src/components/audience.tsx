const WIDTH = 1200;
const ROW_HEIGHT = 58;

const PEOPLE = [
  'M-27 34C-27 12-15 8-6 6V0A13 14 0 1 1 6 0V6C15 8 27 12 27 34z',
  'M-26 34C-26 13-16 9-12 8-16-2-15-26 0-26S16-2 12 8C16 9 26 13 26 34z',
  'M-28 34C-28 11-15 7-6 5V-1A13 13 0 0 1-9-21 7 7 0 1 1 9-21 13 13 0 0 1 6-1V5C15 7 28 11 28 34z',
  'M-25 34C-25 13-14 9-6 7V1C-12-2-14-8-13-14H-18V-18H-12A12 11 0 0 1 12-18V-12C13-6 10-1 6 1V7C14 9 25 13 25 34z',
];
const SEAT = 'M-21 34V-4A11 11 0 0 1-10-15H10A11 11 0 0 1 21-4V34z';

const chance = (row: number, seat: number, salt = 0) => {
  const value = Math.sin(row * 127.1 + seat * 311.7 + salt * 74.7) * 43758.5453;
  return value - Math.floor(value);
};

export function Audience({
  id,
  rows,
  taken,
  lit,
  className,
}: {
  id: string;
  rows: number;
  taken: number;
  lit?: [row: number, seat: number];
  className?: string;
}) {
  const sizes = Array.from({ length: rows }, (_, row) => 1.35 / (1 + row * 0.3));
  const height = 40 + sizes.reduce((sum, size) => sum + size * ROW_HEIGHT, 0);
  const placeAt = (row: number, seat: number) => {
    const size = sizes[row] ?? 1;
    const below = sizes.slice(0, row).reduce((sum, before) => sum + before * ROW_HEIGHT, 0);
    const dx = (seat + 0.5) * 62 * size;
    return { size, x: WIDTH / 2 + dx, y: height - below - 32 * size + (dx / WIDTH) ** 2 * 60 * size };
  };
  const target = lit && placeAt(...lit);

  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${height}`}
      preserveAspectRatio="xMidYMax slice"
      className={className}
      aria-hidden="true"
    >
      {sizes
        .map((size, row) => {
          const half = Math.ceil(WIDTH / (62 * size) / 2) + 1;
          const light = Math.max(8, 44 - row * 6);
          return (
            <g key={size} className="animate-row" style={{ animationDelay: `${row * 110}ms` }}>
              <linearGradient
                id={`${id}-${row}`}
                gradientUnits="userSpaceOnUse"
                x1="0"
                y1="-28"
                x2="0"
                y2="30"
              >
                <stop
                  offset="0"
                  stopColor={`color-mix(in srgb, var(--color-velvet-edge) ${light}%, var(--color-pit))`}
                />
                <stop offset="1" stopColor="var(--color-pit)" />
              </linearGradient>
              {Array.from({ length: half * 2 }, (_, index) => index - half).map((seat) => {
                const { x, y } = placeAt(row, seat);
                const isLit = lit?.[0] === row && lit[1] === seat;
                const isTaken = !isLit && chance(row, seat) < taken;
                const build = isTaken ? 0.92 + chance(row, seat, 1) * 0.16 : 1;
                const shape = isTaken ? PEOPLE[Math.floor(chance(row, seat, 2) * PEOPLE.length)] : SEAT;
                const fill = isTaken
                  ? `url(#${id}-${row})`
                  : isLit
                    ? 'var(--color-tungsten)'
                    : `color-mix(in srgb, var(--color-velvet) ${light + 18}%, var(--color-house))`;
                return (
                  <path
                    key={seat}
                    d={shape}
                    fill={fill}
                    transform={`translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${(size * build).toFixed(3)})`}
                  />
                );
              })}
            </g>
          );
        })
        .reverse()}
      {target && <FollowSpot id={id} height={height} target={target} />}
    </svg>
  );
}

function FollowSpot({
  id,
  height,
  target,
}: {
  id: string;
  height: number;
  target: { x: number; y: number; size: number };
}) {
  const from = { x: WIDTH / 2, y: height + 30 };
  const length = Math.hypot(target.x - from.x, target.y - from.y);
  const angle = (Math.atan2(target.x - from.x, from.y - target.y) * 180) / Math.PI;
  const reach = 40 * target.size;
  return (
    <g className="mix-blend-screen" transform={`translate(${from.x} ${from.y}) rotate(${angle.toFixed(2)})`}>
      <linearGradient id={`${id}-beam`} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2={-length}>
        <stop offset="0" stopColor="var(--color-tungsten)" stopOpacity=".55" />
        <stop offset="1" stopColor="var(--color-tungsten)" stopOpacity=".2" />
      </linearGradient>
      <path
        className="beam animate-beam"
        style={{ animationDelay: '700ms', animationFillMode: 'backwards' }}
        d={`M-5 0L${-reach} ${-length}A${reach} ${reach} 0 0 1 ${reach} ${-length}L5 0z`}
        fill={`url(#${id}-beam)`}
      />
    </g>
  );
}
