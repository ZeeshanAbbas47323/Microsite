'use client';

import Image from 'next/image';
import { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Notice, Toggle } from '@/components/ui';
import { api, type Store } from '../api';
import { Icon, PATHS } from '../editor/icons';
import { useT } from '../i18n';
import { useDashboard } from '../session';

type Status = 'pending' | 'published' | 'hidden';
type View = 'reviews' | 'products';

interface Review {
  id: string;
  productId: string;
  productName: string;
  rating: number;
  title: string | null;
  body: string;
  authorName: string;
  authorPhone: string | null;
  customerId: string | null;
  orderId: string | null;
  verified: boolean;
  status: Status;
  reply: string | null;
  repliedAt: string | null;
  publishedAt: string | null;
  createdAt: string;
}

interface ListResponse {
  items: Review[];
  total: number;
  counts: Record<Status | 'all', number>;
  stats: { average: number; published: number; verifiedShare: number };
}

interface ProductRow {
  productId: string;
  productName: string;
  imageUrl: string | null;
  reviews: number;
  published: number;
  pending: number;
  average: number;
  lastReviewAt: string | null;
}

const PAGE_SIZE = 20;
const STATUSES: [Status | 'all', string][] = [
  ['all', 'All'],
  ['pending', 'Pending'],
  ['published', 'Published'],
  ['hidden', 'Hidden'],
];
const STATUS_BADGE: Record<Status, ['amber' | 'green' | 'neutral', string]> = {
  pending: ['amber', 'Pending'],
  published: ['green', 'Published'],
  hidden: ['neutral', 'Hidden'],
};

function shortDate(iso: string | null) {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-PK', { dateStyle: 'medium', timeZone: 'Asia/Karachi' }).format(
    new Date(iso),
  );
}

const localPhone = (p: string | null) => (p ? p.replace(/^\+92/, '0') : null);

/** Read-only stars for the dashboard (amber on grey). */
function StarRow({ value, size = 'h-4 w-4' }: { value: number; size?: string }) {
  return (
    <span
      className="inline-flex items-center gap-0.5"
      role="img"
      aria-label={`${value.toFixed(value % 1 ? 1 : 0)} out of 5 stars`}
    >
      {[1, 2, 3, 4, 5].map((n) => (
        <svg
          key={n}
          viewBox="0 0 24 24"
          className={`${size} ${n <= Math.round(value) ? 'text-amber-500' : 'text-neutral-300'}`}
          fill="currentColor"
          aria-hidden="true"
        >
          <path d={PATHS.star} />
        </svg>
      ))}
    </span>
  );
}

function Stat({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  tone?: 'amber';
}) {
  return (
    <div
      className={`rounded-xl border bg-white p-4 ${tone === 'amber' ? 'border-amber-300' : 'border-neutral-200'}`}
    >
      <p className="text-sm text-neutral-600">{label}</p>
      <div className="mt-1 text-2xl font-semibold tabular-nums text-neutral-900">{value}</div>
      {hint ? <div className="mt-1 text-xs text-neutral-500">{hint}</div> : null}
    </div>
  );
}

function ReviewCard({
  review,
  selected,
  onSelect,
  onFilterProduct,
  onChange,
  onDelete,
}: {
  review: Review;
  selected: boolean;
  onSelect: (on: boolean) => void;
  onFilterProduct: () => void;
  onChange: (patch: { status?: Status; reply?: string }) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [replying, setReplying] = useState(false);
  const [reply, setReply] = useState(review.reply ?? '');
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
    } finally {
      setBusy(null);
    }
  };
  const [tone, label] = STATUS_BADGE[review.status];
  return (
    <li className={`flex gap-3 px-4 py-4 ${selected ? 'bg-brand-50/50' : ''}`}>
      <input
        type="checkbox"
        checked={selected}
        onChange={(e) => onSelect(e.target.checked)}
        aria-label={`Select review by ${review.authorName}`}
        className="mt-1 h-4 w-4 shrink-0 accent-brand-600"
      />
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <StarRow value={review.rating} />
          {review.title ? <p className="font-semibold text-neutral-900">{review.title}</p> : null}
          <Badge tone={tone}>{label}</Badge>
          {review.verified ? <Badge tone="indigo">Verified buyer</Badge> : null}
        </div>
        <p className="whitespace-pre-line text-sm text-neutral-800">{review.body}</p>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-neutral-600">
          <span className="font-medium text-neutral-800">{review.authorName}</span>
          {review.authorPhone ? <span>· {localPhone(review.authorPhone)}</span> : null}
          <span>·</span>
          <button
            type="button"
            onClick={onFilterProduct}
            className="max-w-64 truncate font-medium text-brand-700 hover:underline"
            title="Show only this product's reviews"
          >
            {review.productName}
          </button>
          <span>·</span>
          <time dateTime={review.createdAt}>{shortDate(review.createdAt)}</time>
        </p>

        {review.reply && !replying ? (
          <div className="rounded-lg bg-neutral-50 p-3 text-sm">
            <p className="text-xs font-medium text-neutral-600">Your reply</p>
            <p className="mt-0.5 whitespace-pre-line text-neutral-800">{review.reply}</p>
          </div>
        ) : null}

        {replying ? (
          <div className="space-y-2">
            <label className="block text-sm font-medium text-neutral-800">
              Public reply
              <textarea
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                maxLength={1000}
                rows={3}
                className="mt-1 block w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:border-brand-500 focus:ring-2 focus:ring-brand-200 focus:outline-none"
                placeholder="Thank the customer or answer their question. Everyone can see this."
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                loading={busy === 'reply'}
                disabled={!reply.trim()}
                onClick={() =>
                  void run('reply', async () => {
                    await onChange({ reply: reply.trim() });
                    setReplying(false);
                  })
                }
              >
                Save reply
              </Button>
              {review.reply ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    void run('reply', async () => {
                      await onChange({ reply: '' });
                      setReply('');
                      setReplying(false);
                    })
                  }
                >
                  Remove reply
                </Button>
              ) : null}
              <Button size="sm" variant="ghost" onClick={() => setReplying(false)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : null}

        <div className="flex flex-wrap gap-1 pt-1">
          {review.status !== 'published' ? (
            <Button
              size="sm"
              loading={busy === 'publish'}
              onClick={() => void run('publish', () => onChange({ status: 'published' }))}
            >
              Publish
            </Button>
          ) : null}
          {review.status !== 'hidden' ? (
            <Button
              size="sm"
              variant="secondary"
              loading={busy === 'hide'}
              onClick={() => void run('hide', () => onChange({ status: 'hidden' }))}
            >
              Hide
            </Button>
          ) : null}
          {!replying ? (
            <Button size="sm" variant="ghost" onClick={() => setReplying(true)}>
              {review.reply ? 'Edit reply' : 'Reply'}
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="ghost"
            loading={busy === 'delete'}
            onClick={() => {
              if (confirm(`Delete the review by ${review.authorName}? This cannot be undone.`))
                void run('delete', onDelete);
            }}
          >
            <span className="text-red-700">Delete</span>
          </Button>
        </div>
      </div>
    </li>
  );
}

function SettingsPanel({ store, onSaved }: { store: Store; onSaved: (s: Store) => void }) {
  const settings = store.settings.reviews ?? {
    enabled: true,
    autoPublish: false,
    buyersOnly: false,
  };
  const [error, setError] = useState<string | null>(null);
  async function save(patch: Partial<typeof settings>) {
    setError(null);
    try {
      const res = await api<{ store: Store }>(`/stores/${store.id}/settings`, {
        method: 'PATCH',
        body: { reviews: patch },
      });
      onSaved(res.store);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save');
    }
  }
  return (
    <div className="space-y-4 rounded-xl border border-neutral-200 bg-white p-4 sm:p-5">
      <h2 className="font-semibold text-neutral-900">Review settings</h2>
      <Toggle
        label="Show reviews on product pages"
        description="Customers can read reviews and write their own."
        checked={settings.enabled}
        onChange={(v) => void save({ enabled: v })}
      />
      <Toggle
        label="Publish new reviews automatically"
        description="Off: new reviews wait here until you publish them."
        checked={settings.autoPublish}
        disabled={!settings.enabled}
        onChange={(v) => void save({ autoPublish: v })}
      />
      <Toggle
        label="Only verified buyers can review"
        description="Customers enter their order number and phone, or are signed in with an order for the product."
        checked={settings.buyersOnly}
        disabled={!settings.enabled}
        onChange={(v) => void save({ buyersOnly: v })}
      />
      {error ? <Notice tone="error">{error}</Notice> : null}
    </div>
  );
}

/** Reviews: moderate customer reviews, answer them, and see ratings product by product. */
export function ReviewsPage() {
  const { store, setStore } = useDashboard();
  const t = useT();
  const [view, setView] = useState<View>('reviews');
  const [status, setStatus] = useState<Status | 'all'>('all');
  const [rating, setRating] = useState('');
  const [verified, setVerified] = useState('');
  const [product, setProduct] = useState<{ id: string; name: string } | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ListResponse | null>(null);
  const [products, setProducts] = useState<ProductRow[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);

  useEffect(() => {
    const id = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(id);
  }, [searchInput]);

  const load = useCallback(async () => {
    if (!store) return;
    setLoading(true);
    const qs = new URLSearchParams({
      page: String(page),
      pageSize: String(PAGE_SIZE),
      ...(status !== 'all' ? { status } : {}),
      ...(rating ? { rating } : {}),
      ...(verified ? { verified } : {}),
      ...(product ? { productId: product.id } : {}),
      ...(search ? { search } : {}),
    });
    try {
      const [list, byProduct] = await Promise.all([
        api<ListResponse>(`/stores/${store.id}/reviews?${qs}`),
        api<{ items: ProductRow[] }>(`/stores/${store.id}/reviews/products`),
      ]);
      setData(list);
      setProducts(byProduct.items);
      setSelected(new Set());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load reviews');
    } finally {
      setLoading(false);
    }
  }, [store, page, status, rating, verified, product, search]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!store) return null;

  async function patch(id: string, body: { status?: Status; reply?: string }) {
    try {
      await api(`/stores/${store?.id}/reviews/${id}`, { method: 'PATCH', body });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update the review');
    }
  }
  async function remove(id: string) {
    try {
      await api(`/stores/${store?.id}/reviews/${id}`, { method: 'DELETE' });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not delete the review');
    }
  }
  async function bulk(next: Status) {
    setBulkBusy(true);
    try {
      await api(`/stores/${store?.id}/reviews/bulk`, {
        method: 'POST',
        body: { ids: [...selected], status: next },
      });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update the reviews');
    } finally {
      setBulkBusy(false);
    }
  }

  const rows = data?.items ?? [];
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;
  const filtered = status !== 'all' || rating || verified || product || search;
  const enabled = store.settings.reviews?.enabled !== false;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{t('Reviews')}</h1>
          <p className="text-sm text-neutral-600">
            Publish, hide and answer what customers say about your products.
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="secondary"
            aria-expanded={showSettings}
            onClick={() => setShowSettings((s) => !s)}
          >
            <Icon d={PATHS.settings} className="h-4 w-4" />
            Settings
          </Button>
          <Button variant="secondary" onClick={() => void load()}>
            {t('Refresh')}
          </Button>
        </div>
      </div>

      {!enabled ? (
        <Notice tone="neutral">
          Reviews are switched off: customers cannot see or write them. Turn them on in Settings.
        </Notice>
      ) : null}
      {showSettings ? <SettingsPanel store={store} onSaved={setStore} /> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Average rating"
          value={
            <span className="flex items-center gap-2">
              {data?.stats.published ? data.stats.average.toFixed(1) : '—'}
              {data?.stats.published ? <StarRow value={data.stats.average} /> : null}
            </span>
          }
          hint={data ? `From ${data.stats.published} published` : ' '}
        />
        <Stat label="All reviews" value={data?.counts.all ?? '–'} hint="Every status" />
        <Stat
          label="Waiting for you"
          value={data?.counts.pending ?? '–'}
          hint={data?.counts.pending ? 'Publish or hide them' : 'All caught up'}
          tone={data?.counts.pending ? 'amber' : undefined}
        />
        <Stat
          label="Verified buyers"
          value={data ? `${data.stats.verifiedShare}%` : '–'}
          hint="Reviews backed by an order"
        />
      </div>

      <div
        role="tablist"
        aria-label="Reviews view"
        className="flex gap-1 border-b border-neutral-200"
      >
        {(
          [
            ['reviews', 'All reviews'],
            ['products', 'By product'],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={view === value}
            onClick={() => setView(value)}
            className={`-mb-px border-b-2 px-3 pb-2.5 text-sm font-medium ${view === value ? 'border-neutral-900 text-neutral-900' : 'border-transparent text-neutral-600 hover:text-neutral-900'}`}
          >
            {label}
            {value === 'products' && products ? (
              <span className="ms-1.5 text-xs text-neutral-500">{products.length}</span>
            ) : null}
          </button>
        ))}
      </div>

      {view === 'products' ? (
        <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-sm">
              <thead className="bg-neutral-50 text-xs text-neutral-600">
                <tr>
                  <th scope="col" className="px-4 py-2.5 text-start font-medium">
                    Product
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-start font-medium">
                    Rating
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-end font-medium">
                    Reviews
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-end font-medium">
                    Pending
                  </th>
                  <th scope="col" className="px-4 py-2.5 text-start font-medium">
                    Last review
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {(products ?? []).map((p) => (
                  <tr key={p.productId} className="hover:bg-brand-50/40">
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => {
                          setProduct({ id: p.productId, name: p.productName });
                          setStatus('all');
                          setPage(1);
                          setView('reviews');
                        }}
                        className="flex items-center gap-3 text-start"
                      >
                        <span className="h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-neutral-100">
                          {p.imageUrl ? (
                            <Image
                              src={p.imageUrl}
                              alt=""
                              width={80}
                              height={80}
                              className="h-full w-full object-cover"
                            />
                          ) : null}
                        </span>
                        <span className="font-medium text-neutral-900 hover:text-brand-700 hover:underline">
                          {p.productName}
                        </span>
                      </button>
                    </td>
                    <td className="px-3 py-3">
                      {p.published ? (
                        <span className="flex items-center gap-2">
                          <StarRow value={p.average} />
                          <span className="tabular-nums text-neutral-700">
                            {p.average.toFixed(1)}
                          </span>
                        </span>
                      ) : (
                        <span className="text-neutral-500">Not published yet</span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-end tabular-nums">{p.reviews}</td>
                    <td className="px-3 py-3 text-end">
                      {p.pending ? (
                        <Badge tone="amber">{p.pending}</Badge>
                      ) : (
                        <span className="text-neutral-500">0</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-neutral-600">{shortDate(p.lastReviewAt)}</td>
                  </tr>
                ))}
                {products && products.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-14 text-center text-neutral-600">
                      No product has a review yet.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="relative overflow-hidden rounded-xl border border-neutral-200 bg-white">
          {selected.size ? (
            <div className="flex flex-wrap items-center gap-2 border-b border-neutral-200 bg-neutral-50 p-2">
              <span className="px-2 text-sm font-medium text-neutral-800">
                {selected.size} selected
              </span>
              <Button size="sm" loading={bulkBusy} onClick={() => void bulk('published')}>
                Publish
              </Button>
              <Button
                size="sm"
                variant="secondary"
                loading={bulkBusy}
                onClick={() => void bulk('hidden')}
              >
                Hide
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
                Clear
              </Button>
            </div>
          ) : (
            <div
              role="group"
              aria-label="Review status"
              className="flex gap-1 overflow-x-auto border-b border-neutral-200 p-2"
            >
              {STATUSES.map(([value, label]) => {
                const active = status === value;
                const count = data?.counts[value];
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setStatus(value);
                      setPage(1);
                    }}
                    className={`flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm ${active ? 'bg-neutral-200/70 font-semibold text-neutral-900' : 'font-medium text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900'}`}
                  >
                    {label}
                    <span
                      className={`text-xs tabular-nums ${value === 'pending' && count ? 'rounded-full bg-amber-100 px-1.5 text-amber-800' : 'text-neutral-500'}`}
                    >
                      {count ?? '–'}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 border-b border-neutral-200 p-2">
            <label className="relative min-w-56 flex-1">
              <span className="sr-only">Search reviews</span>
              <span className="pointer-events-none absolute inset-y-0 start-2.5 flex items-center text-neutral-400">
                <Icon d={PATHS.search} className="h-4 w-4" />
              </span>
              <input
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search text, name or product"
                className="h-9 w-full rounded-lg border border-neutral-300 bg-white ps-8 pe-3 text-sm focus:border-brand-500 focus:ring-2 focus:ring-brand-200 focus:outline-none"
              />
            </label>
            <label className="flex items-center gap-2 text-sm text-neutral-600">
              Stars
              <select
                value={rating}
                onChange={(e) => {
                  setRating(e.target.value);
                  setPage(1);
                }}
                className="h-9 rounded-lg border border-neutral-300 bg-white px-2.5 text-sm text-neutral-900"
              >
                <option value="">Any</option>
                {[5, 4, 3, 2, 1].map((n) => (
                  <option key={n} value={n}>
                    {n} {n === 1 ? 'star' : 'stars'}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm text-neutral-600">
              Buyer
              <select
                value={verified}
                onChange={(e) => {
                  setVerified(e.target.value);
                  setPage(1);
                }}
                className="h-9 rounded-lg border border-neutral-300 bg-white px-2.5 text-sm text-neutral-900"
              >
                <option value="">Anyone</option>
                <option value="true">Verified</option>
                <option value="false">Not verified</option>
              </select>
            </label>
            {product ? (
              <span className="flex h-9 items-center gap-1 rounded-lg bg-brand-50 ps-3 pe-1 text-sm text-brand-800">
                <span className="max-w-48 truncate">{product.name}</span>
                <button
                  type="button"
                  aria-label="Show all products"
                  onClick={() => {
                    setProduct(null);
                    setPage(1);
                  }}
                  className="flex h-7 w-7 items-center justify-center rounded-md hover:bg-brand-100"
                >
                  <Icon d={PATHS.close} className="h-3.5 w-3.5" />
                </button>
              </span>
            ) : null}
            {rows.length ? (
              <label className="ms-auto flex items-center gap-2 px-2 text-sm text-neutral-600">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-brand-600"
                  checked={rows.length > 0 && rows.every((r) => selected.has(r.id))}
                  onChange={(e) =>
                    setSelected(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set())
                  }
                />
                Select all
              </label>
            ) : null}
          </div>

          <ul className={`divide-y divide-neutral-100 ${loading ? 'opacity-60' : ''}`}>
            {rows.map((r) => (
              <ReviewCard
                key={r.id}
                review={r}
                selected={selected.has(r.id)}
                onSelect={(on) =>
                  setSelected((s) => {
                    const next = new Set(s);
                    if (on) next.add(r.id);
                    else next.delete(r.id);
                    return next;
                  })
                }
                onFilterProduct={() => {
                  setProduct({ id: r.productId, name: r.productName });
                  setPage(1);
                }}
                onChange={(body) => patch(r.id, body)}
                onDelete={() => remove(r.id)}
              />
            ))}
          </ul>
          {!loading && rows.length === 0 ? (
            <div className="px-4 py-14 text-center">
              <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-neutral-100 text-neutral-500">
                <Icon d={PATHS.star} className="h-6 w-6" />
              </span>
              <p className="font-medium text-neutral-800">
                {filtered ? 'No reviews match' : 'No reviews yet'}
              </p>
              <p className="mt-1 text-sm text-neutral-600">
                {filtered
                  ? 'Try another filter or search.'
                  : 'Customers can write a review on every product page. New ones show up here.'}
              </p>
            </div>
          ) : null}
          {data && data.total > PAGE_SIZE ? (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-100 px-4 py-3 text-sm text-neutral-600">
              <span>
                Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, data.total)} of{' '}
                {data.total}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                >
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
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
