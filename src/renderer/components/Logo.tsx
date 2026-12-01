/** The AMZ mark: a soundhole with strings, and a calm river line through it (a nod to UPĖ, "the River"). */
export function Logo({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" rx="14" fill="#16181d" />
      <circle cx="32" cy="29" r="15" fill="none" stroke="#e8a04a" strokeWidth="3" />
      {[-5, -3, -1, 1, 3, 5].map(d => <line key={d} x1={32 + d} y1="10" x2={32 + d} y2="48" stroke="#f2eadf" strokeOpacity="0.35" strokeWidth="0.8" />)}
      <path d="M8 46 C 18 38, 26 54, 36 46 S 52 40, 58 44" fill="none" stroke="#f2eadf" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}
