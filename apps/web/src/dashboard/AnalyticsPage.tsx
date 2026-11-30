'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Notice } from '@/components/ui';
import { formatMoney } from '@/lib/money';
import { api } from './api';
import { useDashboard } from './session';

type Range = 7 | 30 | 90;

interface Funnel {
  visits: number;
  productViews: number;
  cartAdds: number;
  checkouts: number;
  orders: number;
}

interface Report {
  from: string;
  to: string;
  funnel: Funnel;
  previousFunnel: Funnel;
  sources: { source: string; visits: number; orders: number; revenue: string }[];
  weekdays: { weekday: number; orders: number; revenue: string }[];
  hours: { hour: number; orders: number }[];
  topProducts: { productId: string; name: string; qty: number; revenue: string }[];
  cities: { city: string; orders: number; revenue: string }[];
  customers: {
    newOrders: number;
    newRevenue: string;
    returningOrders: number;
    returningRevenue: string;
  };
}

const STEPS: [keyof Funnel, string][] = [
  ['visits', 'Visited the store'],
  ['productViews', 'Looked at a product'],
  ['cartAdds', 'Added to cart'],
  ['checkouts', 'Reached checkout'],
  ['orders', 'Placed an order'],
];

/** What to try when most shoppers leave at a step. */
const LEAK_TIPS: Record<string, string> = {
  productViews:
    'Most visitors leave without opening a product. Put your best sellers and a clear offer at the top of the home page.',
  cartAdds:
    'Shoppers look but do not add to cart. Better photos, reviews and a flash sale on popular items usually help.',
  checkouts:
    'Carts are left before checkout. Show free delivery over an amount, and send reminders from Abandoned carts.',
  orders:
    'Shoppers reach checkout but do not order. Keep delivery charges clear, and follow up from Abandoned carts on WhatsApp.',
};

const SOURCE: Record<string, [string, string]> = {
  instagram: ['Instagram', '#d6249f'],
  facebook: ['Facebook', '#1877f2'],
  tiktok: ['TikTok', '#111111'],
  whatsapp: ['WhatsApp', '#15803d'],
  google: ['Google', '#ea4335'],
  youtube: ['YouTube', '#ff0000'],
  twitter: ['X (Twitter)', '#404040'],
  email: ['Email', '#7c3aed'],
  direct: ['Direct / typed in', '#64748b'],
  other: ['Other websites', '#a3a3a3'],
};
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);

function hourLabel(h: number) {
  const suffix = h < 12 ? 'am' : 'pm';
  const n = h % 12 === 0 ? 12 : h % 12;
  return `${n} ${suffix}`;
}

function Card({
  title,
  children,
  hint,
}: {
  title: string;
  children: React.ReactNode;
  hint?: string;
}) {
  return (
    <section className="rounded-xl border border-neutral-200 bg-white p-5">
      <div className="mb-4">
        <h2 className="font-semibold text-neutral-900">{title}</h2>
        {hint ? <p className="text-sm text-neutral-600">{hint}</p> : null}
      </div>
      {children}
    </section>
  );
}

function Change({ now, before }: { now: number; before: number }) {
  if (!before) return null;
  const d = Math.round(((now - before) / before) * 100);
  if (!d) return <span className="text-xs text-neutral-600">no change</span>;
  return (
    <span className={`text-xs font-medium ${d > 0 ? 'text-green-700' : 'text-red-700'}`}>
      {d > 0 ? '▲' : '▼'} {Math.abs(d)}%
    </span>
  );
}

function LinkBuilder({ url }: { url: string | null }) {
  const [path, setPath] = useState('/');
  const [source, setSource] = useState('instagram');
  const [campaign, setCampaign] = useState('');
  const [copied, setCopied] = useState(false);
  if (!url) return <p className="text-sm text-neutral-600">Publish your store to make links.</p>;
  const medium = source === 'google' ? 'cpc' : source === 'whatsapp' ? 'chat' : 'social';
  const params = new URLSearchParams({
    utm_source: source,
    utm_medium: medium,
    ...(campaign.trim()
      ? { utm_campaign: campaign.trim().toLowerCase().replace(/\s+/g, '-') }
      : {}),
  });
  const link = `${url}${path === '/' ? '/' : path}?${params}`;
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-[1fr_1fr]">
        <label className="block text-sm font-medium text-neutral-800">
          Page
          <select
            value={path}
            onChange={(e) => setPath(e.target.value)}
            className="mt-1 h-10 w-full rounded-lg border border-neutral-300 bg-white px-3 text-sm"
          >
            <option value="/">Home page</option>
            <option value="/products">All products</option>
          </select>
        </label>
        <label className="block text-sm font-medium text-neutral-800">
          Campaign name (optional)
          <input
            value={campaign}
            onChange={(e) => setCampaign(e.target.value)}
            maxLength={40}
            placeholder="eid-sale"
            className="mt-1 h-10 w-full rounded-lg border border-neutral-300 bg-white px-3 text-sm"
          />
        </label>
      </div>
      <div role="group" aria-label="Where you will share it" className="flex flex-wrap gap-1.5">
        {['instagram', 'facebook', 'tiktok', 'whatsapp', 'google', 'youtube'].map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={source === s}
            onClick={() => setSource(s)}
            className={`h-8 rounded-full px-3 text-sm font-medium ring-1 ${source === s ? 'bg-neutral-900 text-white ring-neutral-900' : 'bg-white text-neutral-700 ring-neutral-300 hover:ring-neutral-400'}`}
          >
            {SOURCE[s]?.[0]}
          </button>
        ))}
      </div>
      <div className="flex gap-2">
        <code className="min-w-0 flex-1 truncate rounded-lg bg-neutral-100 px-3 py-2 text-xs text-neutral-800">
          {link}
        </code>
        <button
          type="button"
          onClick={() =>
            void navigator.clipboard.writeText(link).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            })
          }
          className="shrink-0 rounded-lg bg-neutral-900 px-3 text-sm font-semibold text-white hover:bg-neutral-800"
        >
          {copied ? 'Copied ✓' : 'Copy'}
        </button>
      </div>
      <p className="text-xs text-neutral-600">
        Visits and orders from this link show under its source above, so you can see which posts
        sell.
      </p>
    </div>
  );
}

/** Analytics: where shoppers come from, where they drop off, and when they buy. */
export function AnalyticsPage() {
  const { store } = useDashboard();
  const [range, setRange] = useState<Range>(30);
  const [data, setData] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!store) return;
    try {
      setData(await api<Report>(`/stores/${store.id}/analytics/report?days=${range}`));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load analytics');
    }
  }, [store, range]);
  useEffect(() => {
    void load();
  }, [load]);

  // Step tracking started after visit counting: until steps have data, show visits → orders only.
  const tracked = Boolean(
    data && data.funnel.productViews + data.funnel.cartAdds + data.funnel.checkouts > 0,
  );
  const steps = tracked ? STEPS : STEPS.filter(([k]) => k === 'visits' || k === 'orders');
  const leak = useMemo(() => {
    if (!data || !tracked) return null;
    let worst: { key: string; from: string; to: string; lost: number } | null = null;
    for (let i = 1; i < STEPS.length; i++) {
      const prevStep = STEPS[i - 1];
      const step = STEPS[i];
      if (!prevStep || !step) continue;
      const [prevKey, prevLabel] = prevStep;
      const [key, label] = step;
      const a = data.funnel[prevKey];
      const b = data.funnel[key];
      if (!a || b > a) continue;
      const lost = 100 - pct(b, a);
      if (!worst || lost > worst.lost) worst = { key, from: prevLabel, to: label, lost };
    }
    return worst && worst.lost > 0 ? worst : null;
  }, [data, tracked]);

  if (!store) return null;
  const currency = store.currency;
  const f = data?.funnel;
  const maxSource = Math.max(1, ...(data?.sources ?? []).map((s) => s.visits));
  const maxDay = Math.max(1, ...(data?.weekdays ?? []).map((d) => d.orders));
  const maxHour = Math.max(1, ...(data?.hours ?? []).map((h) => h.orders));
  const bestDay = data?.weekdays.reduce((a, b) => (b.orders > a.orders ? b : a));
  const bestHour = data?.hours.reduce((a, b) => (b.orders > a.orders ? b : a));
  const c = data?.customers;
  const totalOrders = (c?.newOrders ?? 0) + (c?.returningOrders ?? 0);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Analytics</h1>
          <p className="text-sm text-neutral-600">
            Where shoppers come from, where they leave, and when they buy.
          </p>
        </div>
        <div
          role="group"
          aria-label="Period"
          className="flex rounded-lg bg-white p-1 ring-1 ring-neutral-200"
        >
          {([7, 30, 90] as const).map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={range === r}
              onClick={() => setRange(r)}
              className={`h-8 rounded-md px-3 text-sm font-medium ${range === r ? 'bg-neutral-900 text-white' : 'text-neutral-700 hover:bg-neutral-100'}`}
            >
              {r} days
            </button>
          ))}
        </div>
      </div>
      {error ? <Notice tone="error">{error}</Notice> : null}

      <Card
        title="Shopping funnel"
        hint={f ? `${pct(f.orders, f.visits)}% of visits ended in an order` : undefined}
      >
        <ol className="space-y-3">
          {steps.map(([key, label], i) => {
            const value = f?.[key] ?? 0;
            const width = f?.visits ? Math.max(2, pct(value, f.visits)) : 0;
            const prev = i ? (f?.[steps[i - 1]?.[0] ?? 'visits'] ?? 0) : 0;
            const isLeak = leak?.key === key;
            return (
              <li
                key={key}
                className="grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-3 text-sm"
              >
                <span className="text-neutral-800">{label}</span>
                <span className="h-7 overflow-hidden rounded-md bg-neutral-100" aria-hidden="true">
                  <span
                    className={`block h-full rounded-md transition-all duration-500 ${isLeak ? 'bg-amber-400' : 'bg-brand-600'}`}
                    style={{ width: `${width}%` }}
                  />
                </span>
                <span className="flex min-w-36 items-center justify-end gap-2 tabular-nums">
                  <span className="font-semibold">{value.toLocaleString('en-PK')}</span>
                  {i ? (
                    <span className="text-xs text-neutral-600">
                      {pct(value, prev)}% of step before
                    </span>
                  ) : null}
                  {data ? <Change now={value} before={data.previousFunnel[key]} /> : null}
                </span>
              </li>
            );
          })}
        </ol>
        {leak ? (
          <p className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">
            <span className="font-semibold">
              Biggest drop: {leak.lost}% leave between “{leak.from}” and “{leak.to}”.
            </span>{' '}
            {LEAK_TIPS[leak.key]}
          </p>
        ) : null}
        {f && f.visits > 0 && !tracked ? (
          <p className="mt-3 text-xs text-neutral-600">
            Step tracking is new: the product, cart and checkout steps fill in from today.
          </p>
        ) : null}
      </Card>

      <div className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
        <Card title="Where shoppers come from" hint="Visits and orders by source">
          {data?.sources.length ? (
            <table className="w-full text-sm">
              <thead className="text-xs text-neutral-600">
                <tr>
                  <th scope="col" className="pb-2 text-start font-medium">
                    Source
                  </th>
                  <th scope="col" className="pb-2 text-start font-medium">
                    Visits
                  </th>
                  <th scope="col" className="pb-2 text-end font-medium">
                    Orders
                  </th>
                  <th scope="col" className="pb-2 text-end font-medium">
                    Sales
                  </th>
                  <th scope="col" className="pb-2 text-end font-medium">
                    Conv.
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {data.sources.map((s) => {
                  const [name, color] = SOURCE[s.source] ?? [s.source, '#a3a3a3'];
                  return (
                    <tr key={s.source}>
                      <th scope="row" className="py-2 text-start font-medium">
                        <span className="flex items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 rounded-full"
                            style={{ background: color }}
                            aria-hidden="true"
                          />
                          {name}
                        </span>
                      </th>
                      <td className="py-2">
                        <span className="flex items-center gap-2">
                          <span
                            className="h-2 w-24 overflow-hidden rounded-full bg-neutral-100"
                            aria-hidden="true"
                          >
                            <span
                              className="block h-full rounded-full"
                              style={{ width: `${pct(s.visits, maxSource)}%`, background: color }}
                            />
                          </span>
                          <span className="tabular-nums">{s.visits}</span>
                        </span>
                      </td>
                      <td className="py-2 text-end tabular-nums">{s.orders}</td>
                      <td className="py-2 text-end tabular-nums">
                        {formatMoney(s.revenue, currency)}
                      </td>
                      <td className="py-2 text-end tabular-nums">{pct(s.orders, s.visits)}%</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <p className="text-sm text-neutral-600">
              No sources yet. Share your store with a tracking link (below) and visits will show
              here.
            </p>
          )}
        </Card>

        <Card title="New vs returning customers" hint="Orders in this period">
          {totalOrders ? (
            <div className="space-y-4">
              <div className="flex h-4 overflow-hidden rounded-full" aria-hidden="true">
                <span
                  className="bg-brand-600"
                  style={{ width: `${pct(c?.newOrders ?? 0, totalOrders)}%` }}
                />
                <span
                  className="bg-emerald-500"
                  style={{ width: `${pct(c?.returningOrders ?? 0, totalOrders)}%` }}
                />
              </div>
              <dl className="grid grid-cols-2 gap-4 text-sm">
                <div>
                  <dt className="flex items-center gap-2 text-neutral-600">
                    <span className="h-2.5 w-2.5 rounded-full bg-brand-600" aria-hidden="true" />
                    New
                  </dt>
                  <dd className="text-xl font-semibold tabular-nums">{c?.newOrders}</dd>
                  <dd className="text-neutral-600">
                    {formatMoney(c?.newRevenue ?? '0', currency)}
                  </dd>
                </div>
                <div>
                  <dt className="flex items-center gap-2 text-neutral-600">
                    <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" aria-hidden="true" />
                    Returning
                  </dt>
                  <dd className="text-xl font-semibold tabular-nums">{c?.returningOrders}</dd>
                  <dd className="text-neutral-600">
                    {formatMoney(c?.returningRevenue ?? '0', currency)}
                  </dd>
                </div>
              </dl>
            </div>
          ) : (
            <p className="text-sm text-neutral-600">No orders in this period yet.</p>
          )}
        </Card>
      </div>

      <Card
        title="When orders come in"
        hint={
          bestDay?.orders && bestHour?.orders
            ? `Busiest: ${DAYS[bestDay.weekday]} and around ${hourLabel(bestHour.hour)}. Post and run sales just before.`
            : 'Pakistan time'
        }
      >
        <div className="grid gap-8 lg:grid-cols-[1fr_2fr]">
          <div>
            <p className="mb-2 text-xs font-medium text-neutral-600">By day</p>
            <ul className="flex h-36 items-end gap-2">
              {(data?.weekdays ?? []).map((d) => (
                <li key={d.weekday} className="flex flex-1 flex-col items-center gap-1">
                  <span className="text-xs tabular-nums text-neutral-700">{d.orders || ''}</span>
                  <span
                    className="w-full rounded-t-md bg-brand-600"
                    style={{ height: `${Math.max(2, pct(d.orders, maxDay)) * 0.9}px` }}
                    aria-hidden="true"
                  />
                  <span className="text-xs text-neutral-600">{DAYS[d.weekday]}</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <p className="mb-2 text-xs font-medium text-neutral-600">By hour</p>
            <ul className="flex h-36 items-end gap-0.5" aria-label="Orders by hour of day">
              {(data?.hours ?? []).map((h) => (
                <li
                  key={h.hour}
                  className="flex flex-1 flex-col items-center gap-1"
                  title={`${hourLabel(h.hour)}: ${h.orders}`}
                >
                  <span
                    className={`w-full rounded-t-sm ${h.orders ? 'bg-brand-500' : 'bg-neutral-200'}`}
                    style={{ height: `${Math.max(2, pct(h.orders, maxHour)) * 0.9}px` }}
                  />
                  <span className="text-[10px] text-neutral-600">
                    {h.hour % 6 === 0 ? hourLabel(h.hour) : ''}
                  </span>
                  <span className="sr-only">
                    {hourLabel(h.hour)}: {h.orders} orders
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Card>

      <div className="grid gap-6 md:grid-cols-2">
        <Card title="Best sellers">
          <ol className="divide-y divide-neutral-100 text-sm">
            {(data?.topProducts ?? []).map((p, i) => (
              <li key={p.productId} className="flex items-center gap-3 py-2">
                <span className="w-4 text-neutral-500">{i + 1}</span>
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                <span className="text-neutral-600">×{p.qty}</span>
                <span className="w-24 text-end font-medium tabular-nums">
                  {formatMoney(p.revenue, currency)}
                </span>
              </li>
            ))}
            {data && !data.topProducts.length ? (
              <li className="py-2 text-neutral-600">No sales yet.</li>
            ) : null}
          </ol>
        </Card>
        <Card title="Top cities">
          <ol className="divide-y divide-neutral-100 text-sm">
            {(data?.cities ?? []).map((ct) => (
              <li key={ct.city} className="flex items-center justify-between gap-3 py-2">
                <span>{ct.city}</span>
                <span className="text-neutral-600">
                  {ct.orders} {ct.orders === 1 ? 'order' : 'orders'} ·{' '}
                  <span className="font-medium text-neutral-900">
                    {formatMoney(ct.revenue, currency)}
                  </span>
                </span>
              </li>
            ))}
            {data && !data.cities.length ? (
              <li className="py-2 text-neutral-600">No orders yet.</li>
            ) : null}
          </ol>
        </Card>
      </div>

      <Card
        title="Tracking link builder"
        hint="Use a link like this in your Instagram bio, a TikTok video or a WhatsApp status."
      >
        <LinkBuilder url={store.url} />
      </Card>
    </div>
  );
}
