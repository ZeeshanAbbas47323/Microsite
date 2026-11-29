'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { formatMoney } from '@/lib/money';
import { api } from '../api';
import { useDashboard } from '../session';
import { cityPoint, GRATICULE, NEIGHBOURS, PAKISTAN_PATH, SEA_LABEL, VIEWBOX } from './pakistan';

interface LiveOrder {
  id: string;
  orderRef: string;
  customer: string;
  city: string;
  total: string;
  currency: string;
  items: number;
  firstItem: string | null;
  createdAt: string;
}

interface Snapshot {
  store: { name: string; currency: string; url: string | null };
  serverTime: string;
  today: {
    sales: string;
    orders: number;
    averageOrder: string;
    visits: number;
    conversion: number;
  };
  yesterdaySoFar: { sales: string; orders: number };
  visitorsNow: number;
  pagesNow: { path: string; label: string; count: number }[];
  recentOrders: LiveOrder[];
  cities: { city: string; orders: number; sales: string }[];
  topProducts: { name: string; qty: number; sales: string }[];
}

const POLL_MS = 3000;

/** Counts smoothly towards `value` whenever it changes. */
function useCountUp(value: number, ms = 900) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const start = performance.now();
    const a = from.current;
    let frame = 0;
    const step = (t: number) => {
      const p = Math.min(1, (t - start) / ms);
      const eased = 1 - Math.pow(1 - p, 3);
      setShown(a + (value - a) * eased);
      if (p < 1) frame = requestAnimationFrame(step);
      else from.current = value;
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value, ms]);
  return shown;
}

/** A short "cha-ching": two bright notes, made with the Web Audio API (no sound files). */
function chime(ctx: AudioContext) {
  const now = ctx.currentTime;
  const notes: [number, number][] = [
    [1318.5, 0],
    [1760, 0.08],
    [2637, 0.16],
  ];
  for (const [freq, at] of notes) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, now + at);
    gain.gain.exponentialRampToValueAtTime(0.3, now + at + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + at + 0.6);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now + at);
    osc.stop(now + at + 0.65);
  }
}

function ago(iso: string, now: number) {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 10) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

function Kpi({
  label,
  value,
  sub,
  accent,
  live,
}: {
  label: string;
  value: string;
  sub?: React.ReactNode;
  accent: string;
  live?: boolean;
}) {
  return (
    <div className="relative overflow-hidden rounded-2xl border border-neutral-200 bg-white p-5">
      <div
        className="pointer-events-none absolute -end-10 -top-10 h-32 w-32 rounded-full opacity-10 blur-2xl"
        style={{ background: accent }}
        aria-hidden="true"
      />
      <p className="flex items-center gap-2 text-sm text-neutral-600">
        {live ? (
          <span className="relative flex h-2.5 w-2.5" aria-hidden="true">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-green-500 opacity-75" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-green-500" />
          </span>
        ) : null}
        {label}
      </p>
      <p className="mt-2 text-3xl font-bold tracking-tight tabular-nums sm:text-4xl">{value}</p>
      {sub ? <div className="mt-1 text-xs text-neutral-600">{sub}</div> : null}
    </div>
  );
}

function Delta({ now, before }: { now: number; before: number }) {
  if (!before && !now) return <span>Same time yesterday: 0</span>;
  if (!before) return <span className="text-green-700">New today</span>;
  const pct = Math.round(((now - before) / before) * 100);
  return (
    <span className={pct >= 0 ? 'text-green-700' : 'text-red-700'}>
      {pct >= 0 ? '▲' : '▼'} {Math.abs(pct)}% vs this time yesterday
    </span>
  );
}

interface Burst {
  id: number;
  order: LiveOrder;
}

/**
 * Live Sales Room: a full-screen view for a big screen or a demo. Polls the store every few
 * seconds and celebrates each new order with a sound, confetti and a ripple on the map.
 */
export function LiveRoom() {
  const { store } = useDashboard();
  const [data, setData] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sound, setSound] = useState(false);
  const [bursts, setBursts] = useState<Burst[]>([]);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [clock, setClock] = useState(() => Date.now());
  const seen = useRef<Set<string> | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const soundOn = useRef(false);
  soundOn.current = sound;
  const burstId = useRef(0);

  const celebrate = useCallback((orders: LiveOrder[]) => {
    for (const order of orders.slice(0, 3)) {
      const id = ++burstId.current;
      setBursts((b) => [...b, { id, order }]);
      window.setTimeout(() => setBursts((b) => b.filter((x) => x.id !== id)), 5000);
    }
    setFresh(new Set(orders.map((o) => o.id)));
    window.setTimeout(() => setFresh(new Set()), 6000);
    if (soundOn.current && audio.current) chime(audio.current);
  }, []);

  const poll = useCallback(async () => {
    if (!store) return;
    try {
      const snap = await api<Snapshot>(`/stores/${store.id}/live`);
      setError(null);
      setData(snap);
      const ids = snap.recentOrders.map((o) => o.id);
      if (seen.current === null) {
        // First load: everything so far is history, not news.
        seen.current = new Set(ids);
        return;
      }
      const known = seen.current;
      const added = snap.recentOrders.filter((o) => !known.has(o.id));
      for (const id of ids) known.add(id);
      if (added.length) celebrate(added);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Live data is not reachable right now');
    }
  }, [store, celebrate]);

  useEffect(() => {
    void poll();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void poll();
    }, POLL_MS);
    const tick = window.setInterval(() => setClock(Date.now()), 1000);
    return () => {
      window.clearInterval(timer);
      window.clearInterval(tick);
    };
  }, [poll]);

  useEffect(() => () => void audio.current?.close(), []);

  function toggleSound() {
    if (!sound) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctor) {
        audio.current ??= new Ctor();
        void audio.current.resume();
        chime(audio.current);
      }
    }
    setSound(!sound);
  }

  function fullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => undefined);
  }

  const currency = data?.store.currency ?? store?.currency ?? 'PKR';
  const sales = useCountUp(Number(data?.today.sales ?? 0));
  const orders = useCountUp(data?.today.orders ?? 0, 600);
  const visitors = useCountUp(data?.visitorsNow ?? 0, 600);
  const maxCity = Math.max(1, ...(data?.cities ?? []).map((c) => c.orders));
  const time = new Intl.DateTimeFormat('en-PK', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZone: 'Asia/Karachi',
  }).format(clock);

  return (
    <div className="mx-auto max-w-6xl">
      <style>{`@keyframes ms-ripple{0%{r:4;opacity:.9}100%{r:46;opacity:0}}@keyframes ms-fall{0%{transform:translate3d(0,-10vh,0) rotate(0)}100%{transform:translate3d(var(--dx),110vh,0) rotate(720deg)}}@keyframes ms-pop{0%{transform:translateY(-24px) scale(.96);opacity:0}12%{transform:none;opacity:1}88%{opacity:1}100%{opacity:0;transform:translateY(-12px)}}@keyframes ms-glow{0%,100%{opacity:.55}50%{opacity:1}}@media (prefers-reduced-motion:reduce){.ms-motion{animation:none!important}}`}</style>

      {/* New order popups and confetti */}
      <div
        className="pointer-events-none fixed inset-x-0 top-4 z-20 flex flex-col items-center gap-2 px-4"
        aria-live="assertive"
      >
        {bursts.map(({ id, order }) => (
          <div
            key={id}
            className="ms-motion flex items-center gap-4 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-500 px-6 py-4 shadow-2xl shadow-emerald-500/30"
            style={{ animation: 'ms-pop 5s ease forwards' }}
          >
            <span className="text-3xl" aria-hidden="true">
              🎉
            </span>
            <div>
              <p className="text-sm font-medium text-white/90">New order from {order.city}</p>
              <p className="text-2xl font-bold">{formatMoney(order.total, order.currency)}</p>
              <p className="text-sm text-white/90">
                {order.customer ? `${order.customer} · ` : ''}
                {order.firstItem ?? 'Order'}
                {order.items > 1 ? ` +${order.items - 1} more` : ''}
              </p>
            </div>
          </div>
        ))}
      </div>
      {bursts.length ? (
        <div className="pointer-events-none fixed inset-0 z-10 overflow-hidden" aria-hidden="true">
          {Array.from({ length: 60 }, (_, i) => (
            <span
              key={`${bursts[bursts.length - 1]?.id}-${i}`}
              className="ms-motion absolute top-0 block h-3 w-2 rounded-sm"
              style={
                {
                  left: `${(i * 37) % 100}%`,
                  background: ['#22c55e', '#0074fc', '#f59e0b', '#ec4899', '#a855f7', '#ffffff'][
                    i % 6
                  ],
                  animation: `ms-fall ${2.2 + (i % 5) * 0.35}s ${(i % 10) * 0.06}s ease-in forwards`,
                  '--dx': `${((i * 53) % 160) - 80}px`,
                } as React.CSSProperties
              }
            />
          ))}
        </div>
      ) : null}

      <div className="relative space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div>
              <h1 className="flex items-center gap-3 text-2xl font-bold">
                {data?.store.name ?? store?.name ?? 'Your store'}
                <span className="flex items-center gap-1.5 rounded-full bg-red-50 px-2.5 py-1 text-xs font-bold tracking-widest text-red-700 ring-1 ring-red-200">
                  <span
                    className="ms-motion h-2 w-2 rounded-full bg-red-500"
                    style={{ animation: 'ms-glow 1.4s ease-in-out infinite' }}
                    aria-hidden="true"
                  />
                  LIVE
                </span>
              </h1>
              <p className="text-sm text-neutral-600">Live Sales Room · Karachi time {time}</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={toggleSound}
              aria-pressed={sound}
              className={`flex h-10 items-center gap-2 rounded-full px-4 text-sm font-semibold ring-1 ${sound ? 'bg-green-50 text-green-800 ring-green-200' : 'bg-neutral-900 text-white ring-neutral-900'}`}
            >
              {sound ? '🔔 Sound on' : '🔕 Turn on sound'}
            </button>
            <button
              type="button"
              onClick={fullscreen}
              className="flex h-10 items-center gap-2 rounded-full bg-white px-4 text-sm font-semibold ring-1 ring-neutral-300 hover:bg-neutral-50"
            >
              ⛶ Full screen
            </button>
          </div>
        </header>

        {error ? (
          <p
            role="alert"
            className="rounded-xl bg-red-50 p-3 text-sm text-red-800 ring-1 ring-red-200"
          >
            {error}
          </p>
        ) : null}

        <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
          <Kpi
            label="Sales today"
            value={formatMoney(sales.toFixed(0), currency)}
            accent="#22c55e"
            sub={
              data ? (
                <Delta now={Number(data.today.sales)} before={Number(data.yesterdaySoFar.sales)} />
              ) : null
            }
          />
          <Kpi
            label="Orders today"
            value={Math.round(orders).toString()}
            accent="#0074fc"
            sub={data ? `Average ${formatMoney(data.today.averageOrder, currency)}` : null}
          />
          <Kpi
            label="On your store now"
            value={Math.round(visitors).toString()}
            accent="#10b981"
            live
            sub="People browsing in the last 5 minutes"
          />
          <Kpi
            label="Conversion today"
            value={`${data?.today.conversion ?? 0}%`}
            accent="#a855f7"
            sub={data ? `${data.today.visits} visits today` : null}
          />
        </div>

        <div className="grid gap-4 lg:grid-cols-[1.35fr_1fr]">
          <section
            aria-labelledby="map-title"
            className="flex flex-col rounded-2xl border border-neutral-200 bg-white p-5"
          >
            <div className="flex items-center justify-between">
              <h2 id="map-title" className="font-semibold">
                Orders across Pakistan
              </h2>
              <span className="text-xs text-neutral-600">Last 30 days</span>
            </div>
            <svg
              viewBox={VIEWBOX}
              className="mt-3 min-h-[320px] w-full flex-1 overflow-hidden rounded-xl bg-[radial-gradient(ellipse_at_35%_80%,#f5f9ff,#e6efff_75%)]"
              role="img"
              aria-label="Map of Pakistan with the cities orders came from"
            >
              <defs>
                <linearGradient id="ms-land" x1="0" y1="0" x2="0.4" y2="1">
                  <stop offset="0" stopColor="#dbe8ff" />
                  <stop offset="1" stopColor="#bcd3ff" />
                </linearGradient>
                <filter id="ms-shadow" x="-10%" y="-10%" width="120%" height="120%">
                  <feDropShadow
                    dx="0"
                    dy="6"
                    stdDeviation="8"
                    floodColor="#0074fc"
                    floodOpacity="0.22"
                  />
                </filter>
                <radialGradient id="ms-dot">
                  <stop offset="0" stopColor="#0074fc" stopOpacity="0.95" />
                  <stop offset="1" stopColor="#0074fc" stopOpacity="0" />
                </radialGradient>
              </defs>
              <path
                d={GRATICULE}
                fill="none"
                stroke="#0074fc"
                strokeOpacity="0.07"
                strokeWidth="1"
              />
              {NEIGHBOURS.map((n) => (
                <path
                  key={n.id}
                  d={n.d}
                  fill="#ffffff"
                  fillOpacity="0.85"
                  stroke="#cbd5e1"
                  strokeOpacity="1"
                  strokeWidth="0.8"
                  strokeLinejoin="round"
                />
              ))}
              {NEIGHBOURS.map((n) =>
                n.label && n.at ? (
                  <text
                    key={`${n.id}-label`}
                    x={n.at[0]}
                    y={n.at[1]}
                    textAnchor="middle"
                    fill="#64748b"
                    fillOpacity="0.75"
                    fontSize="11"
                    fontWeight="600"
                    letterSpacing="3"
                  >
                    {n.label}
                  </text>
                ) : null,
              )}
              {SEA_LABEL ? (
                <text
                  x={SEA_LABEL[0]}
                  y={SEA_LABEL[1]}
                  textAnchor="middle"
                  fill="#2563eb"
                  fillOpacity="0.6"
                  fontSize="11"
                  fontStyle="italic"
                  letterSpacing="2"
                >
                  Arabian Sea
                </text>
              ) : null}
              <path
                d={PAKISTAN_PATH}
                fill="url(#ms-land)"
                stroke="#0074fc"
                strokeOpacity="0.9"
                strokeWidth="1.4"
                strokeLinejoin="round"
                filter="url(#ms-shadow)"
              />
              {(data?.cities ?? []).map((c) => {
                const p = cityPoint(c.city);
                if (!p) return null;
                const r = 5 + (c.orders / maxCity) * 16;
                return (
                  <g key={c.city}>
                    <circle
                      cx={p[0]}
                      cy={p[1]}
                      r={r * 1.8}
                      fill="url(#ms-dot)"
                      className="ms-motion"
                      style={{ animation: 'ms-glow 2.4s ease-in-out infinite' }}
                    />
                    <circle cx={p[0]} cy={p[1]} r={4} fill="#0074fc" />
                    <text
                      x={p[0] + 8}
                      y={p[1] - 8}
                      fill="#0f172a"
                      fillOpacity="0.9"
                      fontSize="13"
                      fontWeight="600"
                    >
                      {c.city} · {c.orders}
                    </text>
                  </g>
                );
              })}
              {bursts.map(({ id, order }) => {
                const p = cityPoint(order.city);
                if (!p) return null;
                return (
                  <g key={id}>
                    {[0, 0.5, 1].map((d) => (
                      <circle
                        key={d}
                        cx={p[0]}
                        cy={p[1]}
                        r="4"
                        fill="none"
                        stroke="#f59e0b"
                        strokeWidth="3"
                        className="ms-motion"
                        style={{ animation: `ms-ripple 1.6s ${d}s ease-out 3` }}
                      />
                    ))}
                  </g>
                );
              })}
            </svg>
          </section>

          <div className="space-y-4">
            <section
              aria-labelledby="feed-title"
              className="rounded-2xl border border-neutral-200 bg-white p-5"
            >
              <h2 id="feed-title" className="font-semibold">
                Latest orders
              </h2>
              <ul className="mt-3 space-y-2">
                {(data?.recentOrders ?? []).slice(0, 7).map((o) => (
                  <li
                    key={o.id}
                    className={`flex items-center gap-3 rounded-xl px-3 py-2.5 transition-colors duration-700 ${fresh.has(o.id) ? 'bg-green-50 ring-1 ring-green-300' : 'bg-neutral-50'}`}
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-neutral-200 text-sm font-bold text-neutral-700">
                      {(o.customer || '?').slice(0, 1).toUpperCase()}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">
                        {o.customer || 'Customer'} · {o.city}
                      </p>
                      <p className="truncate text-xs text-neutral-600">
                        {o.firstItem ?? o.orderRef}
                        {o.items > 1 ? ` +${o.items - 1}` : ''} · {ago(o.createdAt, clock)}
                      </p>
                    </div>
                    <p className="shrink-0 font-semibold tabular-nums">
                      {formatMoney(o.total, o.currency)}
                    </p>
                  </li>
                ))}
                {data && !data.recentOrders.length ? (
                  <li className="rounded-xl bg-neutral-50 p-4 text-sm text-neutral-600">
                    Waiting for the first order… it will pop up here the moment it arrives.
                  </li>
                ) : null}
              </ul>
            </section>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
              <section
                aria-labelledby="now-title"
                className="rounded-2xl border border-neutral-200 bg-white p-5"
              >
                <h2 id="now-title" className="font-semibold">
                  Looking at right now
                </h2>
                <ul className="mt-3 space-y-2 text-sm">
                  {(data?.pagesNow ?? []).map((p) => (
                    <li key={p.path} className="space-y-1">
                      <div className="flex justify-between gap-2">
                        <span className="truncate">{p.label}</span>
                        <span className="tabular-nums text-neutral-600">{p.count}</span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-neutral-100">
                        <div
                          className="h-full rounded-full bg-green-500 transition-all duration-700"
                          style={{
                            width: `${Math.round((p.count / Math.max(1, data?.visitorsNow ?? 1)) * 100)}%`,
                          }}
                        />
                      </div>
                    </li>
                  ))}
                  {data && !data.pagesNow.length ? (
                    <li className="text-neutral-600">Nobody on the store this minute.</li>
                  ) : null}
                </ul>
              </section>
              <section
                aria-labelledby="top-title"
                className="rounded-2xl border border-neutral-200 bg-white p-5"
              >
                <h2 id="top-title" className="font-semibold">
                  Selling today
                </h2>
                <ol className="mt-3 space-y-2 text-sm">
                  {(data?.topProducts ?? []).map((p, i) => (
                    <li key={p.name} className="flex items-center gap-2">
                      <span className="w-4 text-neutral-500">{i + 1}</span>
                      <span className="min-w-0 flex-1 truncate">{p.name}</span>
                      <span className="tabular-nums text-neutral-600">×{p.qty}</span>
                    </li>
                  ))}
                  {data && !data.topProducts.length ? (
                    <li className="text-neutral-600">No sales yet today.</li>
                  ) : null}
                </ol>
              </section>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
