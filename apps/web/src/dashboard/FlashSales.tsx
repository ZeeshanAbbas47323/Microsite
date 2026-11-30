'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Badge, Button, Notice, Toggle } from '@/components/ui';
import { api, ApiError } from './api';
import { Icon, PATHS } from './editor/icons';
import { useDashboard } from './session';

type Scope = 'all' | 'category' | 'products';
type Status = 'scheduled' | 'live' | 'ended' | 'stopped';

interface Sale {
  id: string;
  name: string;
  percentOff: number;
  scope: Scope;
  categoryId: string | null;
  productIds: string[];
  startsAt: string;
  endsAt: string;
  active: boolean;
  showBar: boolean;
  status: Status;
}

interface Product {
  id: string;
  name: string;
  category: { id: string; name: string } | null;
}

const STATUS: Record<Status, ['green' | 'indigo' | 'neutral', string]> = {
  live: ['green', 'Live'],
  scheduled: ['indigo', 'Scheduled'],
  ended: ['neutral', 'Ended'],
  stopped: ['neutral', 'Stopped'],
};

/** `datetime-local` value (Pakistan time) for an instant. */
function localInput(d: Date) {
  const pk = new Date(d.getTime() + 5 * 3_600_000);
  return pk.toISOString().slice(0, 16);
}
/** Instant (ISO, +05:00) for a `datetime-local` value typed in Pakistan time. */
const fromInput = (v: string) => `${v}:00+05:00`;

function when(iso: string) {
  return new Intl.DateTimeFormat('en-PK', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Karachi',
  }).format(new Date(iso));
}

function left(iso: string, now: number) {
  const s = Math.max(0, Math.floor((Date.parse(iso) - now) / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h left` : h ? `${h}h ${m}m left` : `${m}m left`;
}

function NewSale({
  storeId,
  products,
  onCreated,
  onCancel,
}: {
  storeId: string;
  products: Product[];
  onCreated: () => Promise<void>;
  onCancel: () => void;
}) {
  const now = new Date();
  const [name, setName] = useState('Flash Sale');
  const [percent, setPercent] = useState(20);
  const [scope, setScope] = useState<Scope>('all');
  const [categoryId, setCategoryId] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [startNow, setStartNow] = useState(true);
  const [startsAt, setStartsAt] = useState(localInput(new Date(now.getTime() + 3_600_000)));
  const [endsAt, setEndsAt] = useState(localInput(new Date(now.getTime() + 86_400_000)));
  const [showBar, setShowBar] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const categories = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of products) if (p.category) map.set(p.category.id, p.category.name);
    return [...map].sort((a, b) => a[1].localeCompare(b[1]));
  }, [products]);
  const shown = products.filter((p) => p.name.toLowerCase().includes(search.trim().toLowerCase()));

  function endIn(days: number) {
    const base = startNow ? new Date() : new Date(fromInput(startsAt));
    setEndsAt(localInput(new Date(base.getTime() + days * 86_400_000)));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api(`/stores/${storeId}/sales`, {
        method: 'POST',
        body: {
          name: name.trim(),
          percentOff: percent,
          scope,
          ...(scope === 'category' ? { categoryId } : {}),
          ...(scope === 'products' ? { productIds: [...picked] } : {}),
          ...(startNow ? {} : { startsAt: fromInput(startsAt) }),
          endsAt: fromInput(endsAt),
          showBar,
        },
      });
      await onCreated();
    } catch (err) {
      const detail =
        err instanceof ApiError && Array.isArray(err.details)
          ? (err.details as { message: string }[])[0]?.message
          : null;
      setError(detail ?? (err instanceof Error ? err.message : 'Could not create the sale'));
    } finally {
      setBusy(false);
    }
  }

  const field =
    'h-10 w-full rounded-lg border border-neutral-300 bg-white px-3 text-sm focus:border-brand-500 focus:ring-2 focus:ring-brand-200 focus:outline-none';
  return (
    <form onSubmit={submit} className="space-y-5 rounded-xl border border-neutral-200 bg-white p-5">
      <h2 className="text-lg font-semibold">New flash sale</h2>
      <div className="grid gap-4 sm:grid-cols-[1.4fr_1fr]">
        <label className="block text-sm font-medium text-neutral-800">
          Name customers see
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            minLength={2}
            maxLength={80}
            className={`mt-1 ${field}`}
            placeholder="Eid Sale"
          />
        </label>
        <fieldset>
          <legend className="text-sm font-medium text-neutral-800">Discount</legend>
          <div className="mt-1 flex items-center gap-1.5">
            {[10, 20, 30, 50].map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={percent === p}
                onClick={() => setPercent(p)}
                className={`h-10 rounded-lg px-3 text-sm font-semibold ring-1 ${percent === p ? 'bg-neutral-900 text-white ring-neutral-900' : 'bg-white text-neutral-700 ring-neutral-300 hover:ring-neutral-400'}`}
              >
                {p}%
              </button>
            ))}
            <label className="flex items-center gap-1 text-sm text-neutral-600">
              <span className="sr-only">Other percent</span>
              <input
                type="number"
                min={1}
                max={90}
                value={percent}
                onChange={(e) => setPercent(Math.max(1, Math.min(90, Number(e.target.value) || 1)))}
                className={`${field} w-20`}
              />
              %
            </label>
          </div>
        </fieldset>
      </div>

      <fieldset className="space-y-3">
        <legend className="text-sm font-medium text-neutral-800">Applies to</legend>
        <div className="flex flex-wrap gap-1 rounded-lg bg-neutral-100 p-1">
          {(
            [
              ['all', 'All products'],
              ['category', 'One category'],
              ['products', 'Chosen products'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={scope === value}
              onClick={() => setScope(value)}
              className={`flex-1 rounded-md px-3 py-1.5 text-sm font-medium ${scope === value ? 'bg-white text-neutral-900 shadow-sm' : 'text-neutral-600 hover:text-neutral-900'}`}
            >
              {label}
            </button>
          ))}
        </div>
        {scope === 'category' ? (
          <label className="block text-sm text-neutral-700">
            Category
            <select
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              required
              className={`mt-1 ${field}`}
            >
              <option value="">Choose a category</option>
              {categories.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {scope === 'products' ? (
          <div className="space-y-2">
            <label className="block text-sm text-neutral-700">
              <span className="sr-only">Search products</span>
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={`Search ${products.length} products`}
                className={field}
              />
            </label>
            <ul className="max-h-56 divide-y divide-neutral-100 overflow-y-auto rounded-lg border border-neutral-200">
              {shown.map((p) => (
                <li key={p.id}>
                  <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-neutral-50">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-brand-600"
                      checked={picked.has(p.id)}
                      onChange={(e) =>
                        setPicked((s) => {
                          const next = new Set(s);
                          if (e.target.checked) next.add(p.id);
                          else next.delete(p.id);
                          return next;
                        })
                      }
                    />
                    <span className="flex-1">{p.name}</span>
                    <span className="text-xs text-neutral-600">{p.category?.name ?? ''}</span>
                  </label>
                </li>
              ))}
            </ul>
            <p className="text-xs text-neutral-600">{picked.size} chosen</p>
          </div>
        ) : null}
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-neutral-800">Starts</legend>
          <Toggle label="Start right away" checked={startNow} onChange={setStartNow} />
          {!startNow ? (
            <label className="block text-sm text-neutral-700">
              <span className="sr-only">Start time (Pakistan)</span>
              <input
                type="datetime-local"
                value={startsAt}
                onChange={(e) => setStartsAt(e.target.value)}
                required
                className={field}
              />
            </label>
          ) : null}
        </fieldset>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-neutral-800">Ends (Pakistan time)</legend>
          <label className="block text-sm text-neutral-700">
            <span className="sr-only">End time (Pakistan)</span>
            <input
              type="datetime-local"
              value={endsAt}
              onChange={(e) => setEndsAt(e.target.value)}
              required
              className={field}
            />
          </label>
          <div className="flex flex-wrap gap-1.5">
            {[
              [1, '+1 day'],
              [3, '+3 days'],
              [7, '+1 week'],
            ].map(([d, label]) => (
              <button
                key={label}
                type="button"
                onClick={() => endIn(d as number)}
                className="rounded-full bg-neutral-100 px-3 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-200"
              >
                {label}
              </button>
            ))}
          </div>
        </fieldset>
      </div>

      <Toggle
        label="Countdown bar on the store"
        description="A bar across the top of every page with the time left."
        checked={showBar}
        onChange={setShowBar}
      />
      {error ? <Notice tone="error">{error}</Notice> : null}
      <div className="flex gap-2">
        <Button type="submit" loading={busy}>
          Start sale
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** Flash sales: a % off for a set time, applied automatically with a countdown. */
export function FlashSales() {
  const { store } = useDashboard();
  const [sales, setSales] = useState<Sale[] | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    if (!store) return;
    try {
      setSales((await api<{ items: Sale[] }>(`/stores/${store.id}/sales`)).items);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load sales');
    }
  }, [store]);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!store) return;
    api<{ items: Product[] }>(`/stores/${store.id}/products?pageSize=100`)
      .then((r) => setProducts(r.items))
      .catch(() => setProducts([]));
  }, [store]);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  if (!store) return null;
  const catName = (id: string | null) =>
    products.find((p) => p.category?.id === id)?.category?.name ?? 'a category';

  async function patch(id: string, active: boolean) {
    await api(`/stores/${store?.id}/sales/${id}`, { method: 'PATCH', body: { active } }).catch(
      (e: unknown) => setError(e instanceof Error ? e.message : 'Could not update'),
    );
    await load();
  }
  async function remove(id: string) {
    if (!confirm('Delete this sale?')) return;
    await api(`/stores/${store?.id}/sales/${id}`, { method: 'DELETE' }).catch((e: unknown) =>
      setError(e instanceof Error ? e.message : 'Could not delete'),
    );
    await load();
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Flash sales</h1>
          <p className="text-sm text-neutral-600">
            A percentage off for a set time. Prices drop on their own, a countdown shows on the
            store, and everything goes back when time is up.
          </p>
        </div>
        {!creating ? <Button onClick={() => setCreating(true)}>New flash sale</Button> : null}
      </div>
      {error ? <Notice tone="error">{error}</Notice> : null}
      {creating ? (
        <NewSale
          storeId={store.id}
          products={products}
          onCancel={() => setCreating(false)}
          onCreated={async () => {
            setCreating(false);
            await load();
          }}
        />
      ) : null}

      <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
        <ul className="divide-y divide-neutral-100">
          {(sales ?? []).map((s) => {
            const [tone, label] = STATUS[s.status];
            return (
              <li key={s.id} className="flex flex-wrap items-center gap-4 px-4 py-4">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-lg font-bold text-amber-800">
                  {s.percentOff}%
                </span>
                <div className="min-w-48 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-semibold text-neutral-900">
                    {s.name} <Badge tone={tone}>{label}</Badge>
                    {s.status === 'live' ? (
                      <span className="text-xs font-medium text-green-700">
                        {left(s.endsAt, now)}
                      </span>
                    ) : null}
                  </p>
                  <p className="text-sm text-neutral-600">
                    {s.scope === 'all'
                      ? 'All products'
                      : s.scope === 'category'
                        ? `Category: ${catName(s.categoryId)}`
                        : `${s.productIds.length} chosen products`}
                    {' · '}
                    {when(s.startsAt)} → {when(s.endsAt)}
                    {s.showBar ? ' · countdown bar' : ''}
                  </p>
                </div>
                <div className="flex gap-1">
                  {s.status === 'live' || s.status === 'scheduled' ? (
                    <Button size="sm" variant="secondary" onClick={() => void patch(s.id, false)}>
                      Stop
                    </Button>
                  ) : null}
                  <Button size="sm" variant="ghost" onClick={() => void remove(s.id)}>
                    <span className="text-red-700">Delete</span>
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
        {sales && sales.length === 0 ? (
          <div className="px-4 py-14 text-center">
            <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-neutral-100 text-neutral-500">
              <Icon d={PATHS.bolt} className="h-6 w-6" />
            </span>
            <p className="font-medium text-neutral-800">No flash sales yet</p>
            <p className="mt-1 text-sm text-neutral-600">
              Run one for Eid, 11.11 or a weekend: it starts and stops on its own.
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}
