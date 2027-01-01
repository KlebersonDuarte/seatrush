const shareOf = (part: number, total: number) => (total > 0 ? Math.min(100, (part / total) * 100) : 0);

export function Meter({ sold, held = 0, total }: { sold: number; held?: number; total: number }) {
  const width = (part: number) => ({ width: `${part > 0 ? Math.max(shareOf(part, total), 0.8) : 0}%` });
  return (
    <div
      className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-pit ring-1 ring-white/15"
      aria-hidden="true"
    >
      <div className="rounded-full bg-tungsten transition-[width] duration-700" style={width(sold)} />
      <div className="meter-held rounded-full transition-[width] duration-700" style={width(held)} />
    </div>
  );
}
