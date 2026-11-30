'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { sessionCampaign, sessionSource, trackStep } from '@/lib/track';

const SESSION_KEY = 'ms_visit';
const SID_KEY = 'ms_sid';
const PING_MS = 60_000;

/** A random id for this browser tab session; it never leaves the store and is never stored. */
function sessionId(): string | undefined {
  try {
    let sid = sessionStorage.getItem(SID_KEY);
    if (!sid) {
      sid = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) =>
        b.toString(16).padStart(2, '0'),
      ).join('');
      sessionStorage.setItem(SID_KEY, sid);
    }
    return sid;
  } catch {
    return undefined;
  }
}

function send(body: Record<string, unknown>) {
  const json = JSON.stringify(body);
  const sent =
    typeof navigator.sendBeacon === 'function' &&
    navigator.sendBeacon('/api/storefront/visit', new Blob([json], { type: 'application/json' }));
  if (!sent) {
    void fetch('/api/storefront/visit', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json,
      keepalive: true,
    }).catch(() => undefined);
  }
}

/**
 * Phase 3 analytics: one beacon per page view; the first in a browser session counts a visit.
 * While the tab stays open a light ping each minute keeps the visitor in the merchant's live view.
 */
export function VisitBeacon() {
  const pathname = usePathname();
  useEffect(() => {
    let newVisit = false;
    try {
      newVisit = sessionStorage.getItem(SESSION_KEY) === null;
      sessionStorage.setItem(SESSION_KEY, '1');
    } catch {
      // storage blocked: count page views only
    }
    const sid = sessionId();
    const source = newVisit ? sessionSource() : null;
    sessionCampaign();
    send({ newVisit, ...(source ? { source } : {}), ...(sid ? { sid, path: pathname } : {}) });
    // Funnel steps reached by visiting a page.
    if (/^\/products\/[^/]+$/.test(pathname)) trackStep('product');
    if (pathname === '/checkout') trackStep('checkout');
    if (!sid) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') send({ ping: true, sid, path: pathname });
    }, PING_MS);
    return () => window.clearInterval(timer);
  }, [pathname]);
  return null;
}
