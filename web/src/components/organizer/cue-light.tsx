import type { SaleStatus } from '@/lib/types';

export type Cue = 'go' | 'hold' | 'ready' | 'off';

export const cueOf = (status: SaleStatus, entryPaused: boolean): Cue =>
  status === 'closed' ? 'off' : status === 'scheduled' ? 'ready' : entryPaused ? 'hold' : 'go';

export const CUE_NAMES: Record<Cue, string> = {
  go: 'On sale',
  hold: 'Entry paused',
  ready: 'Not open yet',
  off: 'Sale ended',
};

const COLORS: Record<Cue, [string, string]> = {
  go: ['#b8ffd2', '#2fc46e'],
  hold: ['#ffc9bd', '#f2432f'],
  ready: ['#d9ecff', '#4d8fe0'],
  off: ['#4a4763', '#2a2840'],
};

export function CueLight({ cue, className }: { cue: Cue; className?: string }) {
  const [light, color] = COLORS[cue];
  const isLit = cue !== 'off';
  return (
    <svg viewBox="0 0 100 100" className={`overflow-visible ${className ?? ''}`} aria-hidden="true">
      <radialGradient id={`cue-${cue}`} cx="42%" cy="34%" r="70%">
        <stop offset="0" stopColor={light} />
        <stop offset=".55" stopColor={color} />
        <stop offset="1" stopColor={color} stopOpacity=".65" />
      </radialGradient>
      {isLit && <circle cx="50" cy="50" r="62" fill={color} opacity=".2" />}
      {isLit && <circle cx="50" cy="50" r="54" fill={color} opacity=".22" />}
      <circle cx="50" cy="50" r="46" fill="#0a0916" />
      <circle cx="50" cy="50" r="43" fill="none" stroke="#565172" strokeWidth="5" />
      <circle key={cue} cx="50" cy="50" r="36" fill={`url(#cue-${cue})`} className="animate-enter" />
      <path d="M24 42C28 26 42 20 55 21 44 25 35 32 31 45z" fill="#fff" opacity={isLit ? 0.6 : 0.15} />
      <path
        d="M50 14v72M14 50h72M24.5 24.5l51 51M75.5 24.5l-51 51"
        stroke="#0a0916"
        strokeWidth="1.2"
        opacity=".22"
      />
    </svg>
  );
}
