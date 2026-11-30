'use client';

import { useEffect, useState } from 'react';
import { formatMoney } from '@/lib/money';

interface Confirmable {
  orderRef: string;
  customerName: string;
  city: string;
  total: string;
  currency: string;
  items: { name: string; qty: number }[];
  state: 'waiting' | 'confirmed' | 'cancelled';
}

const button =
  'inline-flex w-full items-center justify-center rounded-[var(--ms-btn-radius)] px-6 py-3 text-base font-semibold transition disabled:opacity-50 sm:w-auto';

/** The page behind the WhatsApp link: the customer confirms or cancels their cash order. */
export function ConfirmOrder({ token, homeHref }: { token: string; homeHref: string }) {
  const [order, setOrder] = useState<Confirmable | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'confirm' | 'cancel' | null>(null);

  useEffect(() => {
    fetch(`/api/storefront/confirm/${encodeURIComponent(token)}`)
      .then(async (res) => {
        if (!res.ok) throw new Error('missing');
        setOrder((await res.json()) as Confirmable);
      })
      .catch(() => setError('This link is not valid any more. Please contact the store.'));
  }, [token]);

  async function act(action: 'confirm' | 'cancel') {
    setBusy(action);
    setError(null);
    try {
      const res = await fetch(`/api/storefront/confirm/${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const data = (await res.json().catch(() => null)) as
        (Confirmable & { error?: { message?: string } }) | null;
      if (!res.ok || !data) throw new Error(data?.error?.message ?? 'Please try again.');
      setOrder(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Please try again.');
    } finally {
      setBusy(null);
    }
  }

  if (error && !order)
    return (
      <p role="alert" className="rounded-[var(--ms-radius)] bg-[var(--ms-surface)] p-6 text-center">
        {error}
      </p>
    );
  if (!order)
    return <p className="py-10 text-center text-[var(--ms-muted)]">Loading your order…</p>;

  return (
    <div className="mx-auto max-w-lg space-y-6 rounded-[var(--ms-radius)] border border-[var(--ms-border)] p-6 sm:p-8">
      {order.state === 'waiting' ? (
        <div className="space-y-1 text-center">
          <p className="text-4xl" aria-hidden="true">
            📦
          </p>
          <h2 className="text-2xl font-bold">Assalam-o-alaikum {order.customerName}!</h2>
          <p className="text-[var(--ms-muted)]">
            Please confirm your cash on delivery order so we can send it to you.
          </p>
        </div>
      ) : (
        <div className="space-y-1 text-center" role="status">
          <p className="text-4xl" aria-hidden="true">
            {order.state === 'confirmed' ? '✅' : '🛑'}
          </p>
          <h2 className="text-2xl font-bold">
            {order.state === 'confirmed' ? 'Shukriya! Order confirmed.' : 'Order cancelled.'}
          </h2>
          <p className="text-[var(--ms-muted)]">
            {order.state === 'confirmed'
              ? 'We are preparing your order. Pay when it arrives.'
              : 'Nothing will be delivered and you pay nothing.'}
          </p>
        </div>
      )}
      <dl className="divide-y divide-[var(--ms-border)] rounded-[var(--ms-radius)] bg-[var(--ms-surface)] px-4 text-sm">
        <div className="flex justify-between gap-4 py-3">
          <dt className="text-[var(--ms-muted)]">Order</dt>
          <dd className="font-semibold">{order.orderRef}</dd>
        </div>
        <div className="flex justify-between gap-4 py-3">
          <dt className="text-[var(--ms-muted)]">Items</dt>
          <dd className="text-end">
            {order.items.map((i) => (
              <span key={i.name} className="block">
                {i.name} × {i.qty}
              </span>
            ))}
          </dd>
        </div>
        <div className="flex justify-between gap-4 py-3">
          <dt className="text-[var(--ms-muted)]">Deliver to</dt>
          <dd>{order.city}</dd>
        </div>
        <div className="flex justify-between gap-4 py-3">
          <dt className="text-[var(--ms-muted)]">To pay on delivery</dt>
          <dd className="text-lg font-bold">{formatMoney(order.total, order.currency)}</dd>
        </div>
      </dl>
      {order.state === 'waiting' ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:justify-center">
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void act('confirm')}
            className={`${button} bg-[var(--ms-primary)] text-[var(--ms-on-primary)] hover:brightness-110`}
          >
            {busy === 'confirm' ? 'Confirming…' : 'Yes, confirm my order'}
          </button>
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void act('cancel')}
            className={`${button} border border-[var(--ms-border)] hover:border-[var(--ms-primary)]`}
          >
            {busy === 'cancel' ? 'Cancelling…' : 'No, cancel it'}
          </button>
        </div>
      ) : (
        <p className="text-center">
          <a href={homeHref} className="font-semibold underline underline-offset-4">
            Continue shopping
          </a>
        </p>
      )}
      {error ? (
        <p role="alert" className="text-center text-sm text-red-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}
