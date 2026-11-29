const STAR =
  'M12 2.5l2.94 5.96 6.56.95-4.75 4.63 1.12 6.53L12 17.5l-5.87 3.07 1.12-6.53L2.5 9.41l6.56-.95z';

/**
 * Five stars filled to `value` (0-5, halves and tenths too). Read out as "Rated 4.5 out of 5";
 * pass `decorative` when the number is written next to it anyway.
 */
export function Stars({
  value,
  className = 'h-4 w-4',
  decorative = false,
}: {
  value: number;
  className?: string;
  decorative?: boolean;
}) {
  const v = Math.max(0, Math.min(5, value));
  const label = `Rated ${Number.isInteger(v) ? v : v.toFixed(1)} out of 5`;
  return (
    <span
      className="inline-flex shrink-0 items-center gap-0.5"
      {...(decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label })}
    >
      {[0, 1, 2, 3, 4].map((i) => {
        const fill = Math.max(0, Math.min(1, v - i));
        return (
          <span key={i} className={`relative inline-block ${className}`}>
            <svg
              viewBox="0 0 24 24"
              className="absolute inset-0 h-full w-full text-[#d4d4d4]"
              fill="currentColor"
              aria-hidden="true"
            >
              <path d={STAR} />
            </svg>
            {fill > 0 ? (
              <span
                className="absolute inset-y-0 start-0 overflow-hidden"
                style={{ width: `${fill * 100}%` }}
              >
                <svg
                  viewBox="0 0 24 24"
                  className="h-full max-w-none text-[#f5a524]"
                  // As wide as the whole star, so the clip shows just the filled part.
                  style={{ width: `${100 / fill}%` }}
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path d={STAR} />
                </svg>
              </span>
            ) : null}
          </span>
        );
      })}
    </span>
  );
}
