'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { formatMoney } from '@/lib/money';

interface Loyalty {
  enabled: boolean;
  balance: number;
  pointsPerHundred: number;
  minRedeem: number;
  referral: { code: string; reward: number };
  rewards: { code: string; value: string; endsAt: string | null }[];
  history: { points: number; reason: string; note: string | null; createdAt: string }[];
}

const REASON: Record<string, string> = {
  order: 'Order',
  referral: 'Friend ordered',
  redeem: 'Turned into a code',
  reversal: 'Order cancelled',
  adjust: 'Adjusted by the store',
};

const button =
  'inline-flex items-center justify-center rounded-[var(--ms-btn-radius)] px-4 py-2.5 text-sm font-semibold transition disabled:opacity-50';

function Copy({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={() =>
        void navigator.clipboard
          .writeText(text)
          .then(() => {
            setDone(true);
            setTimeout(() => setDone(false), 1500);
          })
          .catch(() => undefined)
      }
      className={`${button} border border-[var(--ms-border)] hover:border-[var(--ms-primary)]`}
    >
      {done ? 'Copied ✓' : label}
    </button>
  );
}

/** "Rewards" in My account: points, turning them into a code, and the referral link. */
export function Rewards({ storeName, currency }: { storeName: string; currency: string }) {
  const [data, setData] = useState<Loyalty | null>(null);
  const [failed, setFailed] = useState(false);
  const [points, setPoints] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const load = useCallback(async () => {
    const res = await fetch('/api/storefront/account/loyalty', { cache: 'no-store' });
    if (!res.ok) throw new Error('failed');
    const body = (await res.json()) as Loyalty;
    setData(body);
    if (body.enabled)
      setPoints(String(body.balance >= body.minRedeem ? body.balance : body.minRedeem));
  }, []);
  useEffect(() => {
    void load().catch(() => setFailed(true));
  }, [load]);

  async function redeem(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch('/api/storefront/account/loyalty/redeem', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ points: Number(points) }),
      });
      const body = (await res.json().catch(() => null)) as {
        code?: string;
        error?: { message?: string };
      } | null;
      if (!res.ok || !body?.code) throw new Error(body?.error?.message ?? 'Please try again.');
      setMessage({ tone: 'ok', text: `Your code ${body.code} is ready. Use it at checkout.` });
      await load();
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof Error ? err.message : 'Please try again.' });
    } finally {
      setBusy(false);
    }
  }

  if (failed)
    return (
      <p className="text-[var(--ms-muted)]">Rewards could not be loaded. Please try again later.</p>
    );
  if (!data)
    return (
      <div className="h-40 animate-pulse rounded-[var(--ms-radius)] bg-[var(--ms-border)] opacity-40" />
    );
  if (!data.enabled)
    return (
      <p className="text-[var(--ms-muted)]">{storeName} does not run a rewards programme yet.</p>
    );

  const link = `${window.location.origin}/?ref=${encodeURIComponent(data.referral.code)}`;
  const share = `${storeName} se shopping karein! Mera link use karein aur pehle order par ${formatMoney(String(data.referral.reward), currency)} off paayein: ${link}`;

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <section className="space-y-3 rounded-[var(--ms-radius)] border border-[var(--ms-border)] p-5">
          <h3 className="font-semibold">Your points</h3>
          <p className="text-4xl font-bold tabular-nums">{data.balance.toLocaleString('en-PK')}</p>
          <p className="text-sm text-[var(--ms-muted)]">
            Worth {formatMoney(String(data.balance), currency)}. You earn {data.pointsPerHundred}{' '}
            {data.pointsPerHundred === 1 ? 'point' : 'points'} for every Rs 100 you spend.
          </p>
          <form
            onSubmit={redeem}
            className="flex flex-wrap items-end gap-2 border-t border-[var(--ms-border)] pt-3"
          >
            <label className="text-sm font-medium">
              Points to use
              <input
                type="number"
                min={data.minRedeem}
                max={Math.max(data.minRedeem, data.balance)}
                value={points}
                onChange={(e) => setPoints(e.target.value)}
                className="mt-1 block h-11 w-32 rounded-[calc(var(--ms-radius)*0.6)] border border-[var(--ms-border)] bg-transparent px-3"
              />
            </label>
            <button
              type="submit"
              disabled={busy || data.balance < data.minRedeem}
              className={`${button} bg-[var(--ms-primary)] text-[var(--ms-on-primary)] hover:brightness-110`}
            >
              {busy ? 'Making your code…' : 'Get a discount code'}
            </button>
          </form>
          {data.balance < data.minRedeem ? (
            <p className="text-xs text-[var(--ms-muted)]">
              You can turn points into a code from {data.minRedeem} points.
            </p>
          ) : null}
          {message ? (
            <p
              role={message.tone === 'error' ? 'alert' : 'status'}
              className={`text-sm ${message.tone === 'error' ? 'text-red-700' : 'text-green-700'}`}
            >
              {message.text}
            </p>
          ) : null}
        </section>

        <section className="space-y-3 rounded-[var(--ms-radius)] border border-[var(--ms-border)] p-5">
          <h3 className="font-semibold">Invite friends</h3>
          <p className="text-sm text-[var(--ms-muted)]">
            Friends get {formatMoney(String(data.referral.reward), currency)} off their first order
            with your code, and you get {data.referral.reward} points when they order.
          </p>
          <p className="rounded-[calc(var(--ms-radius)*0.6)] bg-[var(--ms-surface)] px-3 py-2 font-mono text-lg font-bold tracking-wider">
            {data.referral.code}
          </p>
          <div className="flex flex-wrap gap-2">
            <a
              href={`https://wa.me/?text=${encodeURIComponent(share)}`}
              target="_blank"
              rel="noopener noreferrer"
              className={`${button} bg-[#15803d] text-white hover:brightness-110`}
            >
              Share on WhatsApp
            </a>
            <Copy text={link} label="Copy link" />
          </div>
        </section>
      </div>

      {data.rewards.length ? (
        <section className="space-y-2">
          <h3 className="font-semibold">Your discount codes</h3>
          <ul className="space-y-2">
            {data.rewards.map((r) => (
              <li
                key={r.code}
                className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--ms-radius)] border border-dashed border-[var(--ms-primary)] p-3"
              >
                <div>
                  <p className="font-mono font-bold tracking-wider">{r.code}</p>
                  <p className="text-sm text-[var(--ms-muted)]">
                    {formatMoney(r.value, currency)} off
                    {r.endsAt
                      ? ` · use by ${new Intl.DateTimeFormat('en-PK', { dateStyle: 'medium' }).format(new Date(r.endsAt))}`
                      : ''}
                  </p>
                </div>
                <Copy text={r.code} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {data.history.length ? (
        <section className="space-y-2">
          <h3 className="font-semibold">History</h3>
          <ul className="divide-y divide-[var(--ms-border)] rounded-[var(--ms-radius)] border border-[var(--ms-border)]">
            {data.history.map((h, i) => (
              <li key={i} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                <span>
                  {REASON[h.reason] ?? h.reason}
                  {h.note ? <span className="text-[var(--ms-muted)]"> · {h.note}</span> : null}
                </span>
                <span
                  className={`font-semibold tabular-nums ${h.points >= 0 ? 'text-green-700' : 'text-[var(--ms-text)]'}`}
                >
                  {h.points >= 0 ? '+' : ''}
                  {h.points}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
