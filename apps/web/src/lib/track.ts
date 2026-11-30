'use client';

/**
 * Storefront analytics: where a session came from, and which funnel steps it reached. Each step
 * is sent once per browser session; nothing identifies the visitor.
 */
const SOURCE_KEY = 'ms_src';
const STEP_KEY = 'ms_steps';
const CAMPAIGN_KEY = 'ms_cmp';

export type FunnelStep = 'product' | 'cart' | 'checkout';

const UTM: [RegExp, string][] = [
  [/^(ig|insta|instagram)/, 'instagram'],
  [/^(fb|facebook|meta)/, 'facebook'],
  [/^(tt|tiktok)/, 'tiktok'],
  [/^(wa|whatsapp)/, 'whatsapp'],
  [/^(google|gads|adwords)/, 'google'],
  [/^(yt|youtube)/, 'youtube'],
  [/^(x|twitter)$/, 'twitter'],
  [/^(email|newsletter|mail)/, 'email'],
];
const REFERRERS: [RegExp, string][] = [
  [/(^|\.)instagram\.com$/, 'instagram'],
  [/(^|\.)(facebook\.com|fb\.com|fb\.me)$/, 'facebook'],
  [/(^|\.)tiktok\.com$/, 'tiktok'],
  [/(^|\.)(whatsapp\.com|wa\.me)$/, 'whatsapp'],
  [/(^|\.)google\.[a-z.]+$/, 'google'],
  [/(^|\.)(youtube\.com|youtu\.be)$/, 'youtube'],
  [/(^|\.)(twitter\.com|x\.com|t\.co)$/, 'twitter'],
  [/(^|\.)(mail\.google\.com|outlook\.live\.com)$/, 'email'],
];

/** The session's source, worked out on its first page and kept for the rest of it. */
export function sessionSource(): string | null {
  try {
    const saved = sessionStorage.getItem(SOURCE_KEY);
    if (saved) return saved;
    const utm = new URLSearchParams(window.location.search).get('utm_source')?.toLowerCase().trim();
    let source = 'direct';
    if (utm) source = UTM.find(([re]) => re.test(utm))?.[1] ?? 'other';
    else if (document.referrer) {
      const host = new URL(document.referrer).hostname.toLowerCase();
      if (host !== window.location.hostname)
        source = REFERRERS.find(([re]) => re.test(host))?.[1] ?? 'other';
    }
    sessionStorage.setItem(SOURCE_KEY, source);
    return source;
  } catch {
    return null;
  }
}

/**
 * The session's utm_campaign (a WhatsApp campaign, a social post or the bio link), so the order
 * can say which one brought it. A later tagged link in the same session replaces it.
 */
export function sessionCampaign(): string | null {
  try {
    const utm = new URLSearchParams(window.location.search).get('utm_campaign')?.trim();
    if (utm) sessionStorage.setItem(CAMPAIGN_KEY, utm.slice(0, 60));
    return sessionStorage.getItem(CAMPAIGN_KEY);
  } catch {
    return null;
  }
}

/** Counts a funnel step the first time this session reaches it. */
export function trackStep(step: FunnelStep) {
  try {
    const done = new Set((sessionStorage.getItem(STEP_KEY) ?? '').split(',').filter(Boolean));
    if (done.has(step)) return;
    done.add(step);
    sessionStorage.setItem(STEP_KEY, [...done].join(','));
  } catch {
    return;
  }
  const body = new Blob([JSON.stringify({ event: step })], { type: 'application/json' });
  if (!(
    typeof navigator.sendBeacon === 'function' &&
    navigator.sendBeacon('/api/storefront/visit', body)
  ))
    void fetch('/api/storefront/visit', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ event: step }),
      keepalive: true,
    }).catch(() => undefined);
}
