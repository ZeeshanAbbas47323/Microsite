'use client';

import createGlobe, { type Arc, type Marker } from 'cobe';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { useDashboard } from '../session';
import { cityLonLat } from './cities';

interface Snapshot {
  store: { city: string };
  visitorsNow: number;
  recentOrders: { id: string; city: string; createdAt: string }[];
  cities: { city: string; orders: number }[];
}

const POLL_MS = 10_000;
/** Pakistan, roughly centred. */
const HOME: [number, number] = [30.4, 69.3];
const phiFor = (lon: number) => Math.PI - ((lon * Math.PI) / 180 - Math.PI / 2);

const toLatLon = (city: string): [number, number] | null => {
  const p = cityLonLat(city);
  return p ? [p[1], p[0]] : null;
};

/** Anchored to the newest order's marker where CSS anchor positioning exists. */
const TOOLTIP_CSS = `.ms-globe-tip{position:absolute;inset-inline-end:1rem;top:1rem}@supports (position-anchor:--a){.ms-globe-tip{position-anchor:--cobe-latest;inset:auto;bottom:anchor(top);left:anchor(center);translate:-50% -10px;opacity:var(--cobe-visible-latest,0);transition:opacity .4s}}`;

/**
 * The Overview's live globe, Shopify style: a dotted globe turned towards Pakistan that sits in
 * the corner of the header, with markers where orders come from, arcs from the store's city,
 * the live visitor count and the newest order.
 */
export function LiveGlobe() {
  const { store } = useDashboard();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [data, setData] = useState<Snapshot | null>(null);
  const [failed, setFailed] = useState(false);
  const globe = useRef<ReturnType<typeof createGlobe> | null>(null);
  const drag = useRef<{ x: number; phi: number } | null>(null);
  const spin = useRef(0);

  useEffect(() => {
    if (!store) return;
    let live = true;
    const load = () =>
      api<Snapshot>(`/stores/${store.id}/live`)
        .then((s) => live && setData(s))
        .catch(() => undefined);
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, POLL_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [store]);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const size = () => el.offsetWidth * dpr;
    const start = phiFor(HOME[1]);
    let instance: ReturnType<typeof createGlobe>;
    try {
      instance = createGlobe(el, {
        devicePixelRatio: dpr,
        width: size(),
        height: size(),
        phi: start,
        theta: 0.3,
        dark: 0,
        diffuse: 1.1,
        mapSamples: 22000,
        mapBrightness: 4.5,
        mapBaseBrightness: 0.05,
        baseColor: [0.86, 0.92, 1],
        markerColor: [0, 0.38, 0.9],
        glowColor: [0.7, 0.82, 1],
        arcColor: [0, 0.38, 0.9],
        arcWidth: 0.7,
        arcHeight: 0.28,
        markerElevation: 0.02,
        markers: [],
        arcs: [],
        opacity: 0.92,
      });
    } catch {
      setFailed(true);
      return;
    }
    globe.current = instance;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let frame = 0;
    let t = 0;
    const loop = () => {
      t += 0.003;
      instance.update({ phi: start + (still ? 0 : Math.sin(t) * 0.3) + spin.current });
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    const resize = new ResizeObserver(() => instance.update({ width: size(), height: size() }));
    resize.observe(el);
    requestAnimationFrame(() => (el.style.opacity = '1'));
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      instance.destroy();
      globe.current = null;
    };
  }, []);

  const latest = data?.recentOrders[0];
  useEffect(() => {
    if (!data || !globe.current) return;
    const max = Math.max(1, ...data.cities.map((c) => c.orders));
    const latestAt = latest ? toLatLon(latest.city) : null;
    const markers: Marker[] = data.cities.flatMap((c) => {
      const at = toLatLon(c.city);
      if (!at) return [];
      const isLatest = latestAt !== null && at[0] === latestAt[0] && at[1] === latestAt[1];
      return [
        {
          location: at,
          size: 0.03 + (c.orders / max) * 0.05,
          ...(isLatest
            ? { id: 'latest', color: [0.09, 0.64, 0.29] as [number, number, number] }
            : {}),
        },
      ];
    });
    const from = toLatLon(data.store.city) ?? toLatLon('Karachi');
    const arcs: Arc[] = [];
    if (from) {
      const seen = new Set<string>();
      for (const o of data.recentOrders) {
        const to = toLatLon(o.city);
        if (!to || seen.has(o.city.toLowerCase()) || (to[0] === from[0] && to[1] === from[1]))
          continue;
        seen.add(o.city.toLowerCase());
        arcs.push({ from, to });
        if (arcs.length >= 8) break;
      }
    }
    globe.current.update({ markers, arcs });
  }, [data, latest]);

  if (failed) return null;
  const time = latest
    ? new Intl.DateTimeFormat('en-PK', {
        hour: 'numeric',
        minute: '2-digit',
        timeZone: 'Asia/Karachi',
      }).format(new Date(latest.createdAt))
    : '';

  return (
    <>
      <div
        className="absolute -end-28 -top-24 hidden h-[460px] w-[460px] md:block lg:-end-16"
        aria-hidden="true"
      >
        <style>{TOOLTIP_CSS}</style>
        <canvas
          ref={canvas}
          className="h-full w-full cursor-grab opacity-0 transition-opacity duration-1000 active:cursor-grabbing"
          onPointerDown={(e) => {
            drag.current = { x: e.clientX, phi: spin.current };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (drag.current) spin.current = drag.current.phi + (e.clientX - drag.current.x) / 150;
          }}
          onPointerUp={() => (drag.current = null)}
          onPointerCancel={() => (drag.current = null)}
        />
        {latest && toLatLon(latest.city) ? (
          <div className="ms-globe-tip pointer-events-none whitespace-nowrap rounded-lg bg-white/90 px-3 py-1.5 text-start shadow-lg backdrop-blur">
            <p className="text-xs font-semibold text-neutral-900">{latest.city}, PK</p>
            <p className="text-[11px] text-neutral-600">Order · {time}</p>
          </div>
        ) : null}
      </div>
      <p className="absolute bottom-4 end-5 hidden items-center gap-2 rounded-full bg-white/95 px-3 py-1 text-sm font-medium text-neutral-800 shadow-md md:flex">
        Live visitors <span className="font-bold tabular-nums">{data?.visitorsNow ?? 0}</span>
        <span className="relative flex h-2.5 w-2.5" aria-hidden="true">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-green-500 opacity-60" />
          <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-green-600" />
        </span>
      </p>
    </>
  );
}
