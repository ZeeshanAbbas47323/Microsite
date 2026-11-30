'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { cart } from './cart-store';

export const CHECKOUT_TOKEN_STORAGE = 'ms_checkout_token';
export const PENDING_CODE_STORAGE = 'ms_pending_code';

interface Saved {
  items: {
    productId: string;
    variantId: string | null;
    qty: number;
    name: string;
    variantName: string | null;
    price: string;
    currency: string;
    image: string | null;
  }[];
  recovered: boolean;
}

/** Behind the reminder link: puts the saved cart back and goes on to checkout. */
export function RecoverCart({
  token,
  checkoutHref,
  homeHref,
}: {
  token: string;
  checkoutHref: string;
  homeHref: string;
}) {
  const router = useRouter();
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetch(`/api/storefront/checkouts/${encodeURIComponent(token)}`)
      .then(async (res) => {
        if (!res.ok) throw new Error('missing');
        const saved = (await res.json()) as Saved;
        if (!live) return;
        if (saved.recovered) {
          setProblem('You already placed this order. Thank you!');
          return;
        }
        cart.clear();
        for (const i of saved.items)
          cart.add(
            {
              productId: i.productId,
              variantId: i.variantId,
              name: i.name,
              variantName: i.variantName,
              price: i.price,
              currency: i.currency,
              image: i.image,
            },
            i.qty,
          );
        try {
          localStorage.setItem(CHECKOUT_TOKEN_STORAGE, token);
          const code = new URLSearchParams(window.location.search).get('code');
          if (code) sessionStorage.setItem(PENDING_CODE_STORAGE, code.slice(0, 32));
        } catch {
          // storage blocked: the cart is still back
        }
        router.replace(checkoutHref);
      })
      .catch(() => live && setProblem('This link has expired. Your cart could not be restored.'));
    return () => {
      live = false;
    };
  }, [token, checkoutHref, router]);

  return (
    <div className="mx-auto max-w-md py-16 text-center" role="status">
      {problem ? (
        <>
          <p className="text-lg font-semibold">{problem}</p>
          <Link
            href={homeHref}
            className="mt-4 inline-block font-semibold underline underline-offset-4"
          >
            Continue shopping
          </Link>
        </>
      ) : (
        <p className="text-[var(--ms-muted)]">Bringing back your cart…</p>
      )}
    </div>
  );
}
