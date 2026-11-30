'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Notice } from '@/components/ui';
import { formatMoney } from '@/lib/money';
import { api } from './api';
import { Icon, PATHS } from './editor/icons';
import { useDashboard } from './session';

type Audience = 'all' | 'repeat' | 'one_time' | 'lapsed' | 'city' | 'subscribers';
type Goal = 'sale' | 'new_arrivals' | 'comeback' | 'thanks' | 'custom';

interface CampaignRow {
  id: string;
  name: string;
  slug: string;
  audience: Audience;
  city: string | null;
  discountCode: string | null;
  createdAt: string;
  recipients: number;
  sent: number;
  orders: number;
  revenue: string;
}

interface Overview {
  audiences: Record<Exclude<Audience, 'city'>, number>;
  cities: { city: string; customers: number }[];
  campaigns: CampaignRow[];
}

interface Recipient {
  id: string;
  name: string;
  phone: string;
  sentAt: string | null;
  ordered: boolean;
  whatsappUrl: string;
}

interface CampaignDetail extends Omit<CampaignRow, 'recipients'> {
  message: string;
  link: string;
  recipients: Recipient[];
}

const AUDIENCES: [Audience, string, string][] = [
  ['all', 'All customers', 'Everyone with a phone number'],
  ['repeat', 'Repeat buyers', 'Ordered 2 or more times'],
  ['one_time', 'One-time buyers', 'Ordered once: bring them back'],
  ['lapsed', 'Not ordered in 60 days', 'Customers who went quiet'],
  ['subscribers', 'Said yes to offers', 'Ticked “send me offers”'],
  ['city', 'One city', 'Customers from a city you choose'],
];
const GOALS: [Goal, string][] = [
  ['sale', 'Sale or offer'],
  ['new_arrivals', 'New arrivals'],
  ['comeback', 'We miss you'],
  ['thanks', 'Thank you'],
  ['custom', 'Something else'],
];
const AUDIENCE_LABEL = Object.fromEntries(AUDIENCES.map(([k, l]) => [k, l])) as Record<
  Audience,
  string
>;

interface Product {
  id: string;
  name: string;
}
interface Discount {
  code: string;
  summary: string;
  status: string;
}

const local = (p: string) => p.replace(/^\+92/, '0');
const input =
  'mt-1 h-10 w-full rounded-lg border border-neutral-300 bg-white px-3 text-sm focus:border-brand-500 focus:ring-2 focus:ring-brand-200 focus:outline-none';

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-neutral-50 p-3">
      <p className="text-xs text-neutral-600">{label}</p>
      <p className="text-lg font-semibold tabular-nums text-neutral-900">{value}</p>
    </div>
  );
}

/** WhatsApp-style preview of the message as one customer will see it. */
function Bubble({ text }: { text: string }) {
  return (
    <div className="rounded-2xl bg-[#efeae2] p-4">
      <div className="ms-auto max-w-[85%] rounded-xl rounded-tr-sm bg-[#d9fdd3] px-3 py-2 text-sm [overflow-wrap:anywhere] whitespace-pre-wrap text-neutral-900 shadow-sm">
        {text}
      </div>
    </div>
  );
}

function Composer({
  storeId,
  storeName,
  storeUrl,
  overview,
  onCreated,
  onCancel,
}: {
  storeId: string;
  storeName: string;
  storeUrl: string;
  overview: Overview;
  onCreated: (c: CampaignDetail) => void;
  onCancel: () => void;
}) {
  const [audience, setAudience] = useState<Audience>('all');
  const [city, setCity] = useState(overview.cities[0]?.city ?? '');
  const [goal, setGoal] = useState<Goal>('sale');
  const [notes, setNotes] = useState('');
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const [code, setCode] = useState('');
  const [productId, setProductId] = useState('');
  const [products, setProducts] = useState<Product[]>([]);
  const [codes, setCodes] = useState<Discount[]>([]);
  const [busy, setBusy] = useState<'draft' | 'create' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aiNote, setAiNote] = useState<string | null>(null);

  useEffect(() => {
    api<{ items: Product[] }>(`/stores/${storeId}/products?pageSize=100`)
      .then((r) => setProducts(r.items))
      .catch(() => setProducts([]));
    api<{ items: Discount[] }>(`/stores/${storeId}/discounts`)
      .then((r) => setCodes(r.items.filter((d) => d.status === 'active')))
      .catch(() => setCodes([]));
  }, [storeId]);

  const reach =
    audience === 'city'
      ? (overview.cities.find((c) => c.city === city)?.customers ?? 0)
      : overview.audiences[audience];

  async function draft() {
    setBusy('draft');
    setError(null);
    try {
      const res = await api<{ message: string; aiWritten: boolean }>(
        `/stores/${storeId}/campaigns/draft`,
        {
          method: 'POST',
          body: {
            goal,
            audience,
            ...(notes.trim() ? { notes: notes.trim() } : {}),
            ...(code ? { discountCode: code } : {}),
            ...(productId ? { productId } : {}),
          },
        },
      );
      setMessage(res.message);
      setAiNote(res.aiWritten ? 'Written by AI. Change anything you like.' : null);
      if (!name) setName(GOALS.find(([g]) => g === goal)?.[1] ?? 'Campaign');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not write a message');
    } finally {
      setBusy(null);
    }
  }

  async function create() {
    setBusy('create');
    setError(null);
    try {
      const res = await api<{ campaign: CampaignDetail }>(`/stores/${storeId}/campaigns`, {
        method: 'POST',
        body: {
          name: name.trim(),
          audience,
          ...(audience === 'city' ? { city } : {}),
          message,
          ...(code ? { discountCode: code } : {}),
          ...(productId ? { productId } : {}),
        },
      });
      onCreated(res.campaign);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the campaign');
    } finally {
      setBusy(null);
    }
  }

  const preview = message
    .replaceAll('{name}', 'Ayesha')
    .replaceAll('{store}', storeName)
    .replaceAll('{link}', `${storeUrl}${productId ? `/products/${productId}` : '/'}`)
    .replaceAll('{code}', code || 'CODE');

  return (
    <section
      aria-label="New campaign"
      className="space-y-6 rounded-2xl border border-neutral-200 bg-white p-5"
    >
      <div>
        <h2 className="font-semibold text-neutral-900">1. Who gets it</h2>
        <div
          role="radiogroup"
          aria-label="Customer group"
          className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3"
        >
          {AUDIENCES.map(([key, label, hint]) => {
            const count =
              key === 'city'
                ? overview.cities.reduce((n, c) => n + c.customers, 0)
                : overview.audiences[key];
            return (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={audience === key}
                onClick={() => setAudience(key)}
                className={`rounded-xl p-3 text-start ring-1 transition ${audience === key ? 'bg-brand-50 ring-2 ring-brand-600' : 'bg-white ring-neutral-200 hover:ring-neutral-300'}`}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-neutral-900">{label}</span>
                  {key === 'city' ? null : (
                    <span className="rounded-full bg-neutral-100 px-2 text-xs font-medium text-neutral-700 tabular-nums">
                      {count}
                    </span>
                  )}
                </span>
                <span className="mt-0.5 block text-xs text-neutral-600">{hint}</span>
              </button>
            );
          })}
        </div>
        {audience === 'city' ? (
          <label className="mt-3 block max-w-xs text-sm font-medium text-neutral-800">
            City
            <select value={city} onChange={(e) => setCity(e.target.value)} className={input}>
              {overview.cities.map((c) => (
                <option key={c.city} value={c.city}>
                  {c.city} ({c.customers})
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <p className="mt-2 text-sm text-neutral-700">
          Reaches <strong className="tabular-nums">{reach}</strong>{' '}
          {reach === 1 ? 'customer' : 'customers'}. Blocked numbers are left out.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-4">
          <h2 className="font-semibold text-neutral-900">2. The message</h2>
          <div role="group" aria-label="What is it about" className="flex flex-wrap gap-1.5">
            {GOALS.map(([g, label]) => (
              <button
                key={g}
                type="button"
                aria-pressed={goal === g}
                onClick={() => setGoal(g)}
                className={`h-8 rounded-full px-3 text-sm font-medium ring-1 ${goal === g ? 'bg-neutral-900 text-white ring-neutral-900' : 'bg-white text-neutral-700 ring-neutral-300 hover:ring-neutral-400'}`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-medium text-neutral-800">
              Discount code (optional)
              <select value={code} onChange={(e) => setCode(e.target.value)} className={input}>
                <option value="">No code</option>
                {codes.map((d) => (
                  <option key={d.code} value={d.code}>
                    {d.code}: {d.summary}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm font-medium text-neutral-800">
              Link opens
              <select
                value={productId}
                onChange={(e) => setProductId(e.target.value)}
                className={input}
              >
                <option value="">Home page</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="block text-sm font-medium text-neutral-800">
            Anything to mention (optional)
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={200}
              placeholder="e.g. new lawn collection, Eid delivery before the 25th"
              className={input}
            />
          </label>
          <Button variant="secondary" loading={busy === 'draft'} onClick={() => void draft()}>
            <Icon d={PATHS.sparkle} className="h-4 w-4" />
            Write it for me
          </Button>
          <label className="block text-sm font-medium text-neutral-800">
            Message
            <textarea
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              rows={5}
              maxLength={1000}
              placeholder="Salam {name}! {store} par sale shuru ho gayi hai: {link}"
              className="mt-1 w-full rounded-lg border border-neutral-300 bg-white p-3 text-sm focus:border-brand-500 focus:ring-2 focus:ring-brand-200 focus:outline-none"
            />
            <span className="mt-1 block text-xs font-normal text-neutral-600">
              {'{name}'} becomes each customer’s first name, {'{link}'} your tracked shop link
              {code ? `, {code} ${code}` : ''}.{aiNote ? ` ${aiNote}` : ''}
            </span>
          </label>
        </div>
        <div className="space-y-3">
          <h2 className="font-semibold text-neutral-900">Preview</h2>
          {message ? (
            <Bubble text={preview} />
          ) : (
            <p className="rounded-2xl bg-neutral-50 p-6 text-sm text-neutral-600">
              Pick a topic and tap “Write it for me”, or type your own message.
            </p>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-3 border-t border-neutral-100 pt-5">
        <label className="block min-w-60 flex-1 text-sm font-medium text-neutral-800">
          3. Campaign name (only you see it)
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
            placeholder="Eid sale"
            className={input}
          />
        </label>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          loading={busy === 'create'}
          disabled={!message.includes('{link}') || name.trim().length < 2 || !reach}
          onClick={() => void create()}
        >
          Create list of {reach}
        </Button>
      </div>
      {error ? <Notice tone="error">{error}</Notice> : null}
    </section>
  );
}

function Detail({
  storeId,
  storeName,
  campaign,
  currency,
  onChange,
  onClose,
}: {
  storeId: string;
  storeName: string;
  campaign: CampaignDetail;
  currency: string;
  onChange: (c: CampaignDetail) => void;
  onClose: () => void;
}) {
  const [filter, setFilter] = useState<'all' | 'waiting' | 'sent'>('all');
  const next = campaign.recipients.find((r) => !r.sentAt);
  const sent = campaign.recipients.filter((r) => r.sentAt).length;
  const total = campaign.recipients.length;

  function send(r: Recipient) {
    window.open(r.whatsappUrl, '_blank', 'noopener');
    if (r.sentAt) return;
    const now = new Date().toISOString();
    onChange({
      ...campaign,
      sent: campaign.sent + 1,
      recipients: campaign.recipients.map((x) => (x.id === r.id ? { ...x, sentAt: now } : x)),
    });
    void api(`/stores/${storeId}/campaigns/${campaign.id}/recipients/${r.id}/sent`, {
      method: 'POST',
    }).catch(() => undefined);
  }

  const shown = campaign.recipients.filter((r) =>
    filter === 'all' ? true : filter === 'sent' ? r.sentAt : !r.sentAt,
  );

  return (
    <section
      aria-label={`Campaign ${campaign.name}`}
      className="space-y-5 rounded-2xl border border-neutral-200 bg-white p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-neutral-900">{campaign.name}</h2>
          <p className="text-sm text-neutral-600">
            {AUDIENCE_LABEL[campaign.audience]}
            {campaign.city ? `: ${campaign.city}` : ''}
            {campaign.discountCode ? ` · code ${campaign.discountCode}` : ''}
          </p>
        </div>
        <Button variant="ghost" size="sm" onClick={onClose}>
          Back to campaigns
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Customers" value={String(total)} />
        <Stat label="Messaged" value={`${sent} of ${total}`} />
        <Stat label="Orders after" value={String(campaign.orders)} />
        <Stat label="Sales" value={formatMoney(campaign.revenue, currency)} />
      </div>
      <div
        className="h-2 overflow-hidden rounded-full bg-neutral-100"
        role="progressbar"
        aria-label="Messages sent"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={sent}
      >
        <span
          className="block h-full rounded-full bg-[#15803d] transition-all"
          style={{ width: `${total ? (sent / total) * 100 : 0}%` }}
        />
      </div>

      {next ? (
        <div className="flex flex-wrap items-center gap-3 rounded-xl bg-green-50 p-4 ring-1 ring-green-200">
          <p className="flex-1 text-sm text-green-900">
            Next: <strong>{next.name}</strong> ({local(next.phone)}). WhatsApp opens with the
            message ready; tap send there, then come back for the next one.
          </p>
          <button
            type="button"
            onClick={() => send(next)}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#15803d] px-4 text-sm font-semibold text-white hover:bg-[#166534]"
          >
            Send on WhatsApp ({sent + 1} of {total})
          </button>
        </div>
      ) : (
        <Notice tone="success">
          Everyone has been messaged. Orders from these customers in the next 14 days, and orders
          from the campaign link, count here.
        </Notice>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <div className="min-w-0 space-y-2">
          <h3 className="text-sm font-semibold text-neutral-900">Message</h3>
          <Bubble
            text={campaign.message
              .replaceAll('{name}', campaign.recipients[0]?.name.split(' ')[0] ?? '')
              .replaceAll('{store}', storeName)
              .replaceAll('{link}', campaign.link)
              .replaceAll('{code}', campaign.discountCode ?? '')}
          />
        </div>
        <div className="min-w-0">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-neutral-900">Customers</h3>
            <div
              role="group"
              aria-label="Show"
              className="flex gap-1 rounded-lg bg-neutral-100 p-1"
            >
              {(['all', 'waiting', 'sent'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  aria-pressed={filter === f}
                  onClick={() => setFilter(f)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium ${filter === f ? 'bg-white text-neutral-900 shadow-sm' : 'text-neutral-600'}`}
                >
                  {f === 'all' ? 'All' : f === 'waiting' ? 'Not sent' : 'Sent'}
                </button>
              ))}
            </div>
          </div>
          <ul className="max-h-96 divide-y divide-neutral-100 overflow-y-auto rounded-xl ring-1 ring-neutral-200">
            {shown.map((r) => (
              <li key={r.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate">
                  <span className="font-medium">{r.name}</span>
                  <span className="text-neutral-600"> · {local(r.phone)}</span>
                </span>
                {r.ordered ? (
                  <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-800">
                    Ordered
                  </span>
                ) : null}
                <button
                  type="button"
                  onClick={() => send(r)}
                  className={`h-8 rounded-lg px-3 text-xs font-semibold ${r.sentAt ? 'text-neutral-600 ring-1 ring-neutral-300 hover:bg-neutral-50' : 'bg-[#15803d] text-white hover:bg-[#166534]'}`}
                >
                  {r.sentAt ? 'Sent ✓' : 'Send'}
                  <span className="sr-only"> to {r.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

/** WhatsApp campaigns: message a group of customers and see who came back. */
export function CampaignsPage() {
  const { store } = useDashboard();
  const [data, setData] = useState<Overview | null>(null);
  const [composing, setComposing] = useState(false);
  const [open, setOpen] = useState<CampaignDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!store) return;
    try {
      setData(await api<Overview>(`/stores/${store.id}/campaigns`));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load campaigns');
    }
  }, [store]);
  useEffect(() => {
    void load();
  }, [load]);

  const totals = useMemo(
    () =>
      (data?.campaigns ?? []).reduce(
        (t, c) => ({
          sent: t.sent + c.sent,
          orders: t.orders + c.orders,
          revenue: t.revenue + Number(c.revenue),
        }),
        { sent: 0, orders: 0, revenue: 0 },
      ),
    [data],
  );

  async function openCampaign(id: string) {
    if (!store) return;
    try {
      setOpen(
        (await api<{ campaign: CampaignDetail }>(`/stores/${store.id}/campaigns/${id}`)).campaign,
      );
      setComposing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open the campaign');
    }
  }

  async function remove(c: CampaignRow) {
    if (!store || !window.confirm(`Delete “${c.name}”? Its list and results are removed.`)) return;
    await api(`/stores/${store.id}/campaigns/${c.id}`, { method: 'DELETE' }).catch(() => undefined);
    void load();
  }

  if (!store) return null;
  const currency = store.currency;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">WhatsApp campaigns</h1>
          <p className="text-sm text-neutral-600">
            Message a group of your customers from your own WhatsApp, and see who ordered after.
          </p>
        </div>
        {!composing && !open ? (
          <Button onClick={() => setComposing(true)} disabled={!store.url}>
            New campaign
          </Button>
        ) : null}
      </div>
      {error ? <Notice tone="error">{error}</Notice> : null}
      {!store.url ? <Notice>Publish your store to send campaigns.</Notice> : null}

      {open ? (
        <Detail
          storeId={store.id}
          storeName={store.name}
          campaign={open}
          currency={currency}
          onChange={setOpen}
          onClose={() => {
            setOpen(null);
            void load();
          }}
        />
      ) : composing && data && store.url ? (
        <Composer
          storeId={store.id}
          storeName={store.name}
          storeUrl={store.url}
          overview={data}
          onCreated={(c) => {
            setComposing(false);
            setOpen(c);
          }}
          onCancel={() => setComposing(false)}
        />
      ) : null}

      {!open && !composing ? (
        <>
          <div className="grid grid-cols-3 gap-3">
            <Stat label="Messages sent" value={totals.sent.toLocaleString('en-PK')} />
            <Stat label="Orders after" value={totals.orders.toLocaleString('en-PK')} />
            <Stat label="Sales" value={formatMoney(totals.revenue.toFixed(2), currency)} />
          </div>
          <section
            aria-label="Campaigns"
            className="rounded-2xl border border-neutral-200 bg-white"
          >
            {data?.campaigns.length ? (
              <ul className="divide-y divide-neutral-100">
                {data.campaigns.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center gap-4 p-4">
                    <button
                      type="button"
                      onClick={() => void openCampaign(c.id)}
                      className="min-w-0 flex-1 text-start"
                    >
                      <span className="block font-semibold text-neutral-900 hover:underline">
                        {c.name}
                      </span>
                      <span className="block text-sm text-neutral-600">
                        {AUDIENCE_LABEL[c.audience]}
                        {c.city ? `: ${c.city}` : ''} ·{' '}
                        {new Date(c.createdAt).toLocaleDateString('en-PK', {
                          day: 'numeric',
                          month: 'short',
                        })}
                      </span>
                    </button>
                    <span className="text-sm text-neutral-700 tabular-nums">
                      {c.sent}/{c.recipients} sent
                    </span>
                    <span className="text-sm text-neutral-700 tabular-nums">
                      {c.orders} {c.orders === 1 ? 'order' : 'orders'}
                    </span>
                    <span className="w-24 text-end text-sm font-semibold tabular-nums">
                      {formatMoney(c.revenue, currency)}
                    </span>
                    <button
                      type="button"
                      onClick={() => void remove(c)}
                      aria-label={`Delete ${c.name}`}
                      className="rounded-lg p-2 text-neutral-500 hover:bg-neutral-100 hover:text-red-700"
                    >
                      <Icon d={PATHS.trash} className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="p-8 text-center">
                <p className="font-medium text-neutral-900">No campaigns yet</p>
                <p className="mt-1 text-sm text-neutral-600">
                  {data
                    ? `You can message ${data.audiences.all} ${data.audiences.all === 1 ? 'customer' : 'customers'}. Start with a thank-you or an offer for repeat buyers.`
                    : 'Loading…'}
                </p>
              </div>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
