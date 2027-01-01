const BULBS = Array.from({ length: 13 }, (_, index) => 22 + index * 23);

export function DoorArt({ show, isOpen }: { show: string; isOpen: boolean }) {
  const letters = Math.min(32, 480 / show.length);
  return (
    <svg
      viewBox="0 0 320 400"
      className="absolute bottom-0 left-0 h-[calc(var(--tall)*1.85)] max-w-none -translate-x-1/2 overflow-visible"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="door-light" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffdc93" />
          <stop offset=".6" stopColor="#fff3cf" />
          <stop offset="1" stopColor="#ffd07a" />
        </linearGradient>
        <radialGradient id="door-spill">
          <stop offset="0" stopColor="#ffd98a" stopOpacity=".75" />
          <stop offset="1" stopColor="#ffd98a" stopOpacity="0" />
        </radialGradient>
      </defs>
      <path d="M14 78H306V400H14Z" fill="#17101f" />
      <path d="M14 78H34V400H14ZM286 78H306V400H286Z" fill="#3a2433" />
      <g className="transition-opacity duration-700" opacity={isOpen ? 1 : 0}>
        <ellipse cx="130" cy="402" rx="270" ry="46" fill="url(#door-spill)" />
        <ellipse cx="160" cy="250" rx="230" ry="220" fill="url(#door-spill)" opacity=".7" />
      </g>
      <path
        d="M62 128H258V400H62Z"
        fill={isOpen ? 'url(#door-light)' : '#0d0915'}
        className="transition-[fill] duration-700"
      />
      {isOpen && (
        <g>
          <path d="M62 128H112Q104 230 74 330L62 344ZM258 128H208Q216 230 246 330L258 344Z" fill="#a31d33" />
          <path
            d="M78 128Q78 230 66 336M96 128Q92 226 72 326M242 128Q242 230 254 336M224 128Q228 226 248 326"
            stroke="#5e0f20"
            strokeWidth="4"
            fill="none"
          />
          <path d="M124 400L146 300H174L196 400Z" fill="#a31d33" opacity=".85" />
          <path d="M62 128L38 144V400H62ZM258 128L282 144V400H258Z" fill="#5a2230" />
          <path d="M44 176L56 168V260L44 264ZM276 176L264 168V260L276 264Z" fill="#ffdc93" opacity=".85" />
        </g>
      )}
      {!isOpen && (
        <g>
          <path d="M66 132H157V400H66ZM163 132H254V400H163Z" fill="#5a2230" />
          <path
            d="M82 152H141V270H82ZM179 152H238V270H179Z"
            fill="#1f1226"
            stroke="#7c3345"
            strokeWidth="4"
          />
          <path d="M88 158L120 158L92 262H88ZM185 158L206 158L188 232H185Z" fill="#fff" opacity=".1" />
          <path d="M147 262V304M173 262V304" stroke="#e0a84a" strokeWidth="7" strokeLinecap="round" />
        </g>
      )}
      <path d="M-6 44H326V104H-6Z" fill="#8d1a2e" />
      <path d="M-6 44H326V50H-6ZM-6 98H326V104H-6Z" fill="#4f0d1b" />
      <path d="M30 56H290V92H30Z" fill="#fff4d8" />
      <text
        x="160"
        y={74 + letters * 0.35}
        textAnchor="middle"
        fontSize={letters}
        className="font-black font-display"
        fill="#17112b"
      >
        {show}
      </text>
      {BULBS.map((x) => (
        <g key={x} fill="#ffe7a8">
          <circle cx={x} cy="108" r="5" />
          <circle cx={x} cy="40" r="5" />
        </g>
      ))}
    </svg>
  );
}
