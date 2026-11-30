'use client';

import type { PublicProduct } from '@microstore/layouts/react';
import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { formatMoney, fromMinor, toMinor } from '@/lib/money';
import { cart, useCart } from '../cart/cart-store';

const quickAdd = (p: PublicProduct) => p.inStock && p.variants.length === 0;

function addToCart(p: PublicProduct) {
  cart.add(
    {
      productId: p.id,
      variantId: null,
      name: p.name,
      variantName: null,
      price: p.price,
      currency: p.currency,
      image: p.images[0]?.url ?? null,
    },
    1,
  );
}

/** Product page: this product plus what people buy with it, added in one go. */
export function BoughtTogether({
  product,
  others,
  productHref,
}: {
  product: PublicProduct;
  others: PublicProduct[];
  /** e.g. "/products/{id}" */
  productHref: string;
}) {
  const picks = others.slice(0, 2);
  const [chosen, setChosen] = useState<Set<string>>(
    () => new Set([product.id, ...picks.filter(quickAdd).map((p) => p.id)]),
  );
  const [added, setAdded] = useState(false);
  if (!picks.length) return null;
  const all = [product, ...picks];
  const selected = all.filter((p) => chosen.has(p.id) && (p.id === product.id || quickAdd(p)));
  const total = selected.reduce((n, p) => n + toMinor(p.price), 0);
  const mainNeedsOptions = !quickAdd(product);

  return (
    <section
      aria-labelledby="together-title"
      className="space-y-3 rounded-[var(--ms-radius)] border border-[var(--ms-border)] p-4"
    >
      <h2 id="together-title" className="font-semibold">
        Frequently bought together
      </h2>
      <ul className="space-y-2">
        {all.map((p) => {
          const isMain = p.id === product.id;
          const canPick = isMain || quickAdd(p);
          return (
            <li key={p.id} className="flex items-center gap-3">
              <input
                type="checkbox"
                aria-label={`Include ${p.name}`}
                className="h-4 w-4 shrink-0 accent-[var(--ms-primary)]"
                checked={chosen.has(p.id) && canPick}
                disabled={isMain || !canPick}
                onChange={(e) =>
                  setChosen((s) => {
                    const next = new Set(s);
                    if (e.target.checked) next.add(p.id);
                    else next.delete(p.id);
                    return next;
                  })
                }
              />
              <span className="h-12 w-12 shrink-0 overflow-hidden rounded-[calc(var(--ms-radius)*0.6)] bg-[var(--ms-surface)]">
                {p.images[0] ? (
                  <Image
                    src={p.images[0].url}
                    alt=""
                    width={96}
                    height={96}
                    className="h-full w-full object-cover"
                  />
                ) : null}
              </span>
              <div className="min-w-0 flex-1 text-sm">
                {isMain ? (
                  <p className="truncate font-medium">This item: {p.name}</p>
                ) : (
                  <Link
                    href={productHref.replace('{id}', encodeURIComponent(p.id))}
                    className="block truncate font-medium hover:underline"
                  >
                    {p.name}
                  </Link>
                )}
                <p className="text-[var(--ms-muted)]">
                  {formatMoney(p.price, p.currency)}
                  {!canPick ? ' · choose options on its page' : ''}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--ms-border)] pt-3">
        <p className="text-sm">
          Total for {selected.length}:{' '}
          <span className="font-bold">{formatMoney(fromMinor(total), product.currency)}</span>
        </p>
        {mainNeedsOptions ? (
          <p className="text-xs text-[var(--ms-muted)]">
            Choose this item&apos;s option above first.
          </p>
        ) : (
          <button
            type="button"
            disabled={selected.length < 2}
            onClick={() => {
              for (const p of selected) addToCart(p);
              setAdded(true);
            }}
            className="rounded-[var(--ms-btn-radius)] bg-[var(--ms-primary)] px-4 py-2 text-sm font-semibold text-[var(--ms-on-primary)] hover:brightness-110 disabled:opacity-50"
          >
            {added ? 'Added ✓' : `Add ${selected.length} to cart`}
          </button>
        )}
      </div>
    </section>
  );
}

/** Cart: how far to free delivery, as words and a bar. */
export function FreeDeliveryBar({
  subtotal,
  threshold,
  currency,
}: {
  subtotal: string;
  threshold: string | null;
  currency: string;
}) {
  if (threshold === null || Number(threshold) <= 0) return null;
  const left = Math.max(0, Number(threshold) - Number(subtotal));
  const pct = Math.min(100, Math.round((Number(subtotal) / Number(threshold)) * 100));
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium" role="status">
        {left > 0 ? (
          <>
            Add <span className="font-bold">{formatMoney(left.toFixed(2), currency)}</span> more for{' '}
            <span className="font-bold">free delivery</span> 🚚
          </>
        ) : (
          <>🎉 You get free delivery!</>
        )}
      </p>
      <div
        className="h-2 overflow-hidden rounded-full bg-[var(--ms-border)]"
        role="progressbar"
        aria-label="Progress to free delivery"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
      >
        <div
          className="h-full rounded-full bg-[var(--ms-primary)] transition-all duration-500"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

/** Cart: what people bought with these items, one tap to add. */
export function CartSuggestions({ productHref }: { productHref: string }) {
  const items = useCart();
  const ids = [...new Set(items.map((i) => i.productId))].sort().join(',');
  const [recs, setRecs] = useState<PublicProduct[]>([]);
  useEffect(() => {
    if (!ids) return;
    let live = true;
    fetch(`/api/storefront/recommendations?ids=${encodeURIComponent(ids)}`)
      .then((r) => (r.ok ? r.json() : { items: [] }))
      .then((d: { items: PublicProduct[] }) => live && setRecs(d.items))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [ids]);
  const inCart = new Set(items.map((i) => i.productId));
  const shown = recs.filter((p) => !inCart.has(p.id)).slice(0, 4);
  if (!shown.length) return null;
  return (
    <section
      aria-labelledby="also-title"
      className="space-y-3 border-t border-[var(--ms-border)] pt-6"
    >
      <h2 id="also-title" className="text-lg font-semibold">
        Customers also bought
      </h2>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {shown.map((p) => (
          <li
            key={p.id}
            className="flex flex-col overflow-hidden rounded-[var(--ms-radius)] border border-[var(--ms-border)]"
          >
            <Link href={productHref.replace('{id}', encodeURIComponent(p.id))} className="block">
              <span className="block aspect-square bg-[var(--ms-surface)]">
                {p.images[0] ? (
                  <Image
                    src={p.images[0].url}
                    alt=""
                    width={240}
                    height={240}
                    className="h-full w-full object-cover"
                  />
                ) : null}
              </span>
              <span className="block truncate px-3 pt-2 text-sm font-medium">{p.name}</span>
            </Link>
            <span className="px-3 text-sm font-bold">{formatMoney(p.price, p.currency)}</span>
            <div className="mt-auto p-3">
              {quickAdd(p) ? (
                <button
                  type="button"
                  onClick={() => addToCart(p)}
                  className="w-full rounded-[var(--ms-btn-radius)] border border-[var(--ms-border)] px-3 py-1.5 text-sm font-semibold hover:border-[var(--ms-primary)]"
                >
                  + Add
                </button>
              ) : (
                <Link
                  href={productHref.replace('{id}', encodeURIComponent(p.id))}
                  className="block w-full rounded-[var(--ms-btn-radius)] border border-[var(--ms-border)] px-3 py-1.5 text-center text-sm font-semibold hover:border-[var(--ms-primary)]"
                >
                  Choose
                </Link>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
