'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

/** "1d 02:13:45" until `endsAt`, ticking every second; null once it has passed. */
function useRemaining(endsAt: string) {
  const end = Date.parse(endsAt);
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  // Before the first tick (server render) show nothing time-specific, so markup matches.
  if (now === null) return { left: '', over: false };
  const ms = end - now;
  if (ms <= 0) return { left: '', over: true };
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const pad = (n: number) => String(n).padStart(2, '0');
  const hms = `${pad(Math.floor((s % 86400) / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
  return { left: d ? `${d}d ${hms}` : hms, over: false };
}

/** The bar across the top of the store while a flash sale runs. */
export function SaleBar({
  name,
  percentOff,
  scope,
  endsAt,
  productsHref,
}: {
  name: string;
  percentOff: number;
  scope: 'all' | 'category' | 'products';
  endsAt: string;
  productsHref: string;
}) {
  const { left, over } = useRemaining(endsAt);
  if (over) return null;
  return (
    <div className="bg-[var(--ms-secondary)] px-4 py-2 text-center text-sm font-semibold text-[var(--ms-on-secondary)]">
      <span aria-hidden="true">🔥 </span>
      {name}: {percentOff}% off {scope === 'all' ? 'everything' : 'selected items'}
      <span className="mx-2 opacity-60" aria-hidden="true">
        ·
      </span>
      <span>
        Ends in{' '}
        <span className="inline-block min-w-[6.5ch] text-start font-bold tabular-nums">
          {left || '…'}
        </span>
      </span>
      <Link href={productsHref} className="ms-3 underline underline-offset-4 hover:no-underline">
        Shop the sale
      </Link>
    </div>
  );
}

/** Under the price on a product page: how long the sale price lasts. */
export function SaleCountdown({
  name,
  percentOff,
  endsAt,
}: {
  name: string;
  percentOff: number;
  endsAt: string;
}) {
  const { left, over } = useRemaining(endsAt);
  if (over) return null;
  return (
    <p className="flex flex-wrap items-center gap-2 rounded-[var(--ms-radius)] bg-[color-mix(in_srgb,var(--ms-secondary)_18%,var(--ms-bg))] px-3 py-2 text-sm">
      <span aria-hidden="true">🔥</span>
      <span className="font-semibold">
        {name}: {percentOff}% off
      </span>
      <span className="text-[var(--ms-muted)]">
        ends in{' '}
        <span className="font-semibold tabular-nums text-[var(--ms-text)]">{left || '…'}</span>
      </span>
    </p>
  );
}
