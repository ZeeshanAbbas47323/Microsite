'use client';

import { useEffect } from 'react';
import { REF_STORAGE } from './CheckoutForm';

/** Remembers a referral code from a shared link (?ref=CODE) until checkout. */
export function RefCatcher() {
  useEffect(() => {
    const ref = new URLSearchParams(window.location.search).get('ref')?.trim().toUpperCase();
    if (!ref || !/^[A-Z0-9_-]{3,32}$/.test(ref)) return;
    try {
      localStorage.setItem(REF_STORAGE, ref);
    } catch {
      // storage blocked
    }
  }, []);
  return null;
}
