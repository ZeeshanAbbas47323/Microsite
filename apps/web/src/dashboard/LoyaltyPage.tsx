'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button, Notice, Toggle } from '@/components/ui';
import { formatMoney } from '@/lib/money';
import { api, type Store } from './api';
import { useDashboard } from './session';

interface Settings {
  enabled: boolean;
  pointsPerHundred: number;
  minRedeem: number;
  referralReward: number;
}

interface Overview {
  settings: Settings;
  stats: {
    members: number;
    outstanding: number;
    earned30: number;
    redeemed30: number;
    referralOrders: number;
    referralSales: string;
  };
  topCustomers: { id: string; name: string; phone: string | null; points: number }[];
  topReferrers: { id: string; name: string; friends: number }[];
  recent: {
    customer: string;
    points: number;
    reason: string;
    note: string | null;
    createdAt: string;
  }[];
}

const REASON: Record<string, string> = {
  order: 'Order',
  referral: 'Referral',
  redeem: 'Redeemed',
  reversal: 'Cancelled order',
  adjust: 'Adjusted',
};

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-4">
      <p className="text-sm text-neutral-600">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-neutral-900">{value}</p>
      {hint ? <p className="mt-1 text-xs text-neutral-600">{hint}</p> : null}
    </div>
  );
}

/** Loyalty: points on orders, codes customers make from them, and referrals. */
export function LoyaltyPage() {
  const { store, setStore } = useDashboard();
  const [data, setData] = useState<Overview | null>(null);
  const [form, setForm] = useState<Settings | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);

  const load = useCallback(async () => {
    if (!store) return;
    const res = await api<Overview>(`/stores/${store.id}/loyalty`);
    setData(res);
    setForm(res.settings);
  }, [store]);
  useEffect(() => {
    void load().catch((e: unknown) =>
      setNote({ tone: 'error', text: e instanceof Error ? e.message : 'Could not load' }),
    );
  }, [load]);

  async function save(patch: Partial<Settings>, e?: FormEvent) {
    e?.preventDefault();
    if (!store) return;
    setBusy(true);
    setNote(null);
    try {
      const res = await api<{ store: Store }>(`/stores/${store.id}/settings`, {
        method: 'PATCH',
        body: { loyalty: patch },
      });
      setStore(res.store);
      await load();
      setNote({ tone: 'success', text: 'Saved.' });
    } catch (err) {
      setNote({ tone: 'error', text: err instanceof Error ? err.message : 'Could not save' });
    } finally {
      setBusy(false);
    }
  }

  if (!store) return null;
  const currency = store.currency;
  const s = data?.stats;
  const num = (v: number) => v.toLocaleString('en-PK');
  const input =
    'mt-1 h-10 w-full rounded-lg border border-neutral-300 bg-white px-3 text-sm focus:border-brand-500 focus:ring-2 focus:ring-brand-200 focus:outline-none';

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Loyalty and referrals</h1>
        <p className="text-sm text-neutral-600">
          Customers with an account earn points on every order (1 point = Rs 1) and turn them into
          codes. Their referral link gives friends money off a first order and earns them points.
        </p>
      </div>
      {note ? <Notice tone={note.tone}>{note.text}</Notice> : null}

      {form ? (
        <form
          onSubmit={(e) => void save(form, e)}
          className="space-y-4 rounded-xl border border-neutral-200 bg-white p-5"
        >
          <Toggle
            label="Run a rewards programme"
            description="Shows Rewards in customers' accounts and a referral link to share."
            checked={form.enabled}
            disabled={busy}
            onChange={(v) => {
              setForm({ ...form, enabled: v });
              void save({ enabled: v });
            }}
          />
          <div className="grid gap-4 sm:grid-cols-3">
            <label className="block text-sm font-medium text-neutral-800">
              Points per Rs 100 spent
              <input
                type="number"
                min={1}
                max={50}
                value={form.pointsPerHundred}
                onChange={(e) => setForm({ ...form, pointsPerHundred: Number(e.target.value) })}
                className={input}
              />
              <span className="mt-1 block text-xs font-normal text-neutral-600">
                {form.pointsPerHundred}% back in points
              </span>
            </label>
            <label className="block text-sm font-medium text-neutral-800">
              Smallest code (points)
              <input
                type="number"
                min={10}
                value={form.minRedeem}
                onChange={(e) => setForm({ ...form, minRedeem: Number(e.target.value) })}
                className={input}
              />
            </label>
            <label className="block text-sm font-medium text-neutral-800">
              Referral reward (Rs)
              <input
                type="number"
                min={0}
                value={form.referralReward}
                onChange={(e) => setForm({ ...form, referralReward: Number(e.target.value) })}
                className={input}
              />
              <span className="mt-1 block text-xs font-normal text-neutral-600">
                Friend's first order off, and points for the referrer
              </span>
            </label>
          </div>
          <Button type="submit" loading={busy}>
            Save
          </Button>
        </form>
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Members with points" value={s ? num(s.members) : '–'} />
        <Stat
          label="Points not used yet"
          value={s ? num(s.outstanding) : '–'}
          hint={s ? `Worth ${formatMoney(String(s.outstanding), currency)}` : undefined}
        />
        <Stat
          label="Earned (30 days)"
          value={s ? num(s.earned30) : '–'}
          hint={s ? `${num(s.redeemed30)} turned into codes` : undefined}
        />
        <Stat
          label="Referral orders"
          value={s ? num(s.referralOrders) : '–'}
          hint={s ? `${formatMoney(s.referralSales, currency)} in sales` : undefined}
        />
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <section className="rounded-xl border border-neutral-200 bg-white p-5">
          <h2 className="font-semibold">Most points</h2>
          <ul className="mt-3 divide-y divide-neutral-100 text-sm">
            {(data?.topCustomers ?? []).map((c) => (
              <li key={c.id} className="flex justify-between gap-3 py-2">
                <span className="min-w-0 truncate">
                  {c.name}
                  {c.phone ? (
                    <span className="text-neutral-600"> · {c.phone.replace(/^\+92/, '0')}</span>
                  ) : null}
                </span>
                <span className="font-semibold tabular-nums">{num(c.points)}</span>
              </li>
            ))}
            {data && !data.topCustomers.length ? (
              <li className="py-2 text-neutral-600">Nobody has points yet.</li>
            ) : null}
          </ul>
        </section>
        <section className="rounded-xl border border-neutral-200 bg-white p-5">
          <h2 className="font-semibold">Top referrers</h2>
          <ul className="mt-3 divide-y divide-neutral-100 text-sm">
            {(data?.topReferrers ?? []).map((r) => (
              <li key={r.id} className="flex justify-between gap-3 py-2">
                <span className="truncate">{r.name}</span>
                <span className="text-neutral-700">
                  {r.friends} {r.friends === 1 ? 'friend' : 'friends'} ordered
                </span>
              </li>
            ))}
            {data && !data.topReferrers.length ? (
              <li className="py-2 text-neutral-600">No referral orders yet.</li>
            ) : null}
          </ul>
        </section>
      </div>

      <section className="rounded-xl border border-neutral-200 bg-white p-5">
        <h2 className="font-semibold">Recent activity</h2>
        <ul className="mt-3 divide-y divide-neutral-100 text-sm">
          {(data?.recent ?? []).map((e, i) => (
            <li key={i} className="flex items-center justify-between gap-3 py-2">
              <span className="min-w-0 truncate">
                <span className="font-medium">{e.customer}</span>
                <span className="text-neutral-600">
                  {' '}
                  · {REASON[e.reason] ?? e.reason}
                  {e.note ? ` · ${e.note}` : ''}
                </span>
              </span>
              <span
                className={`font-semibold tabular-nums ${e.points >= 0 ? 'text-green-700' : 'text-neutral-800'}`}
              >
                {e.points >= 0 ? '+' : ''}
                {num(e.points)}
              </span>
            </li>
          ))}
          {data && !data.recent.length ? (
            <li className="py-2 text-neutral-600">Points show up here as customers order.</li>
          ) : null}
        </ul>
      </section>
    </div>
  );
}
