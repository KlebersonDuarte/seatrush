import type { ReactNode } from 'react';

export const StageDoor = ({ children }: { children: ReactNode }) => (
  <section className="alley -mt-16 -mb-16 flex min-h-[calc(100dvh-4.5rem)] flex-col items-center justify-end overflow-hidden px-[min(1rem,5vw)] pt-20 sm:px-8">
    <Lamp />
    <div className="alley-door relative w-full max-w-md px-[min(1.5rem,7vw)] pt-8 pb-10 sm:px-10">
      {children}
    </div>
    <div className="alley-step w-full max-w-lg" aria-hidden="true" />
  </section>
);

const Lamp = () => (
  <svg
    viewBox="0 0 160 110"
    className="relative z-10 -mb-2 w-40 shrink-0 animate-switch-on"
    aria-hidden="true"
  >
    <defs>
      <radialGradient id="door-lamp">
        <stop offset="0" stopColor="#fff6d8" />
        <stop offset=".35" stopColor="#ffc247" stopOpacity=".6" />
        <stop offset="1" stopColor="#ffc247" stopOpacity="0" />
      </radialGradient>
    </defs>
    <circle cx="80" cy="62" r="48" fill="url(#door-lamp)" />
    <path d="M76 0h8v22h-8z" fill="#3b3550" />
    <path d="M44 42C46 26 62 20 80 20s34 6 36 22z" fill="#57506e" />
    <path d="M44 42h72v5H44z" fill="#2a2540" />
    <path d="M64 47h32v14a16 20 0 0 1-32 0z" fill="#fff3c4" />
    <path
      d="M64 47v14a16 20 0 0 0 32 0V47M80 47v34M62 62h36"
      fill="none"
      stroke="#2a2540"
      strokeWidth="2.5"
    />
  </svg>
);
