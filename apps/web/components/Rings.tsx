/** Rings on water, while something is being done. */
export function Rings({ small }: { small?: boolean }) {
  return (
    <svg
      aria-hidden
      className="shrink-0 overflow-visible text-bone"
      width={small ? 44 : 64}
      height={small ? 28 : 40}
      viewBox="-32 -20 64 40"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
    >
      {[1, 0.66, 0.33].map((still, i) => (
        // The sizes show only when nothing moves.
        <ellipse
          key={still}
          className="ring"
          rx="30"
          ry="13"
          opacity=".35"
          style={{ "--still": still, animationDelay: `${i * 0.6}s` } as React.CSSProperties}
        />
      ))}
      <circle r="2.5" fill="var(--color-seal)" stroke="none" />
    </svg>
  );
}
