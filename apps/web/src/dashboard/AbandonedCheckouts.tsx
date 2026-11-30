'use client';

import Image from 'next/image';
import { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Notice } from '@/components/ui';
import { formatMoney } from '@/lib/money';
import { api } from './api';
import { Icon, PATHS } from './editor/icons';
import { useDashboard } from './session';

type View = 'abandoned' | 'recovered' | 'all';

interface Row {
  id: string;
  customerName: string | null;
  customerPhone: string;
  city: string | null;
  items: { name: string; variantName: string | null; qty: number; image: string | null }[];
  subtotal: string;
  currency: string;
  status: 'open' | 'reminded' | 'recovered';
  reminderCount: number;
  remindedAt: string | null;
  recoveredAt: string | null;
  updatedAt: string;
}

interface ListResponse {
  items: Row[];
  total: number;
  stats: {
    abandoned: number;
    abandonedValue: string;
    recovered: number;
    recoveredValue: string;
    reminded: number;
    recoveryRate: number;
  };
}

interface Discount {
  code: string;
  summary: string;
  status: string;
}

const PAGE_SIZE = 25;
const local = (p: string) => p.replace(/^\+92/, '0');

function ago(iso: string) {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (m < 60) return `${Math.max(1, m)} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-4">
      <p className="text-sm text-neutral-600">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-neutral-900">{value}</p>
      {hint ? <p className="mt-1 text-xs text-neutral-600">{hint}</p> : null}
    </div>
  );
}

function RowActions({
  row,
  storeId,
  codes,
  onDone,
}: {
  row: Row;
  storeId: string;
  codes: Discount[];
  onDone: (message: string) => Promise<void>;
}) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (row.status === 'recovered') return <Badge tone="green">Ordered</Badge>;

  async function send() {
    const tab = window.open('', '_blank');
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ whatsappUrl: string }>(
        `/stores/${storeId}/abandoned-checkouts/${row.id}/reminder`,
        { method: 'POST', body: code ? { discountCode: code } : {} },
      );
      if (tab) tab.location.href = res.whatsappUrl;
      else window.location.href = res.whatsappUrl;
      await onDone('WhatsApp opened with the reminder.');
    } catch (e) {
      tab?.close();
      setError(e instanceof Error ? e.message : 'Could not prepare the reminder');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1.5">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {codes.length ? (
          <label className="text-xs text-neutral-600">
            <span className="sr-only">Discount code to offer</span>
            <select
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="h-8 rounded-lg border border-neutral-300 bg-white px-2 text-xs text-neutral-900"
            >
              <option value="">No discount</option>
              {codes.map((d) => (
                <option key={d.code} value={d.code}>
                  {d.code} · {d.summary}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <Button size="sm" loading={busy} onClick={() => void send()}>
          {row.reminderCount ? 'Remind again' : 'Send on WhatsApp'}
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-xs text-red-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Abandoned cart recovery: carts with a phone but no order, and one-tap WhatsApp reminders. */
export function AbandonedCheckouts() {
  const { store } = useDashboard();
  const [view, setView] = useState<View>('abandoned');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ListResponse | null>(null);
  const [codes, setCodes] = useState<Discount[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!store) return;
    setLoading(true);
    try {
      setData(
        await api<ListResponse>(
          `/stores/${store.id}/abandoned-checkouts?view=${view}&page=${page}&pageSize=${PAGE_SIZE}`,
        ),
      );
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load checkouts');
    } finally {
      setLoading(false);
    }
  }, [store, view, page]);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!store) return;
    api<{ items: Discount[] }>(`/stores/${store.id}/discounts`)
      .then((r) => setCodes(r.items.filter((d) => d.status === 'active')))
      .catch(() => setCodes([]));
  }, [store]);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(id);
  }, [toast]);

  if (!store) return null;
  const currency = store.currency;
  const s = data?.stats;
  const rows = data?.items ?? [];
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Abandoned carts</h1>
        <p className="text-sm text-neutral-600">
          Shoppers who typed their phone at checkout but did not order. Send a friendly WhatsApp
          reminder with a link that brings their cart back.
        </p>
      </div>
      {error ? <Notice tone="error">{error}</Notice> : null}
      {toast ? <Notice tone="success">{toast}</Notice> : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Abandoned (30 days)"
          value={s ? String(s.abandoned) : '–'}
          hint={s ? `${formatMoney(s.abandonedValue, currency)} left in carts` : undefined}
        />
        <Stat
          label="Recovered (30 days)"
          value={s ? String(s.recovered) : '–'}
          hint={s ? `${formatMoney(s.recoveredValue, currency)} won back` : undefined}
        />
        <Stat
          label="Recovery rate"
          value={s ? `${s.recoveryRate}%` : '–'}
          hint="Recovered out of all"
        />
        <Stat label="Reminders sent" value={s ? String(s.reminded) : '–'} hint="Last 30 days" />
      </div>

      <div className="relative overflow-hidden rounded-xl border border-neutral-200 bg-white">
        <div role="group" aria-label="Show" className="flex gap-1 border-b border-neutral-200 p-2">
          {(
            [
              ['abandoned', 'Abandoned'],
              ['recovered', 'Recovered'],
              ['all', 'All'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={view === value}
              onClick={() => {
                setView(value);
                setPage(1);
              }}
              className={`flex h-8 items-center rounded-lg px-3 text-sm ${view === value ? 'bg-neutral-200/70 font-semibold text-neutral-900' : 'font-medium text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900'}`}
            >
              {label}
            </button>
          ))}
        </div>
        <ul className={`divide-y divide-neutral-100 ${loading ? 'opacity-60' : ''}`}>
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-4 px-4 py-3">
              <div className="flex -space-x-2">
                {r.items.slice(0, 3).map((i, n) => (
                  <span
                    key={n}
                    className="h-10 w-10 overflow-hidden rounded-lg bg-neutral-100 ring-2 ring-white"
                  >
                    {i.image ? (
                      <Image
                        src={i.image}
                        alt=""
                        width={80}
                        height={80}
                        className="h-full w-full object-cover"
                      />
                    ) : null}
                  </span>
                ))}
              </div>
              <div className="min-w-48 flex-1">
                <p className="font-medium text-neutral-900">
                  {r.customerName || 'Shopper'}{' '}
                  <span className="font-normal text-neutral-600">
                    · {local(r.customerPhone)}
                    {r.city ? ` · ${r.city}` : ''}
                  </span>
                </p>
                <p className="truncate text-sm text-neutral-600">
                  {r.items
                    .map((i) => `${i.name}${i.variantName ? ` (${i.variantName})` : ''} × ${i.qty}`)
                    .join(', ')}
                </p>
                <p className="text-xs text-neutral-600">
                  {r.status === 'recovered' && r.recoveredAt
                    ? `Ordered ${ago(r.recoveredAt)}`
                    : r.remindedAt
                      ? `Reminded ${ago(r.remindedAt)}${r.reminderCount > 1 ? ` (${r.reminderCount}×)` : ''}`
                      : `Left ${ago(r.updatedAt)}`}
                </p>
              </div>
              <p className="w-28 text-end font-semibold tabular-nums">
                {formatMoney(r.subtotal, r.currency)}
              </p>
              <div className="w-full sm:w-auto">
                <RowActions
                  row={r}
                  storeId={store.id}
                  codes={codes}
                  onDone={async (m) => {
                    setToast(m);
                    await load();
                  }}
                />
              </div>
            </li>
          ))}
        </ul>
        {!loading && rows.length === 0 ? (
          <div className="px-4 py-14 text-center">
            <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-neutral-100 text-neutral-500">
              <Icon d={PATHS.cart} className="h-6 w-6" />
            </span>
            <p className="font-medium text-neutral-800">
              {view === 'recovered' ? 'No recovered carts yet' : 'No abandoned carts'}
            </p>
            <p className="mt-1 text-sm text-neutral-600">
              A cart shows here 30 minutes after a shopper types their phone at checkout and leaves.
            </p>
          </div>
        ) : null}
        {data && data.total > PAGE_SIZE ? (
          <div className="flex items-center justify-end gap-2 border-t border-neutral-100 px-4 py-3 text-sm">
            <Button variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              Previous
            </Button>
            <span className="tabular-nums">
              {page} / {pages}
            </span>
            <Button
              variant="secondary"
              disabled={page >= pages}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
