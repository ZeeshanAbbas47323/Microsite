'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button, Card, Notice, Toggle } from '@/components/ui';
import { api, type Store } from './api';

interface Blocked {
  id: string;
  phone: string;
  reason: string | null;
  createdAt: string;
}

const local = (p: string) => p.replace(/^\+92/, '0');

/** Settings → Fake order protection: hold risky cash orders, and numbers the store refuses. */
export function ShieldSettings({ store, onSaved }: { store: Store; onSaved: (s: Store) => void }) {
  const hold = store.settings.risk?.holdHighRisk !== false;
  const [items, setItems] = useState<Blocked[] | null>(null);
  const [phone, setPhone] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await api<{ items: Blocked[] }>(`/stores/${store.id}/blocked-phones`);
    setItems(res.items);
  }, [store.id]);
  useEffect(() => {
    void load().catch(() => setItems([]));
  }, [load]);

  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong');
    } finally {
      setBusy(null);
    }
  }

  function add(e: FormEvent) {
    e.preventDefault();
    void run('add', async () => {
      await api(`/stores/${store.id}/blocked-phones`, {
        method: 'POST',
        body: { phone: phone.trim(), ...(reason.trim() ? { reason: reason.trim() } : {}) },
      });
      setPhone('');
      setReason('');
      await load();
    });
  }

  return (
    <Card id="shield" title="Fake order protection">
      <div className="space-y-5">
        <p className="text-sm text-neutral-600">
          Every cash order gets a risk score from your own order history: refused or cancelled
          orders from the same number, many orders in a day, made-up names and addresses without a
          house number. Open an order to see why and to ask the customer on WhatsApp.
        </p>
        <Toggle
          label="Hold high-risk orders until the customer confirms"
          description="They wait in Orders → On hold and go to Getorio only after the customer taps your WhatsApp link, or you confirm them."
          checked={hold}
          disabled={busy === 'hold'}
          onChange={(v) =>
            void run('hold', async () => {
              const res = await api<{ store: Store }>(`/stores/${store.id}/settings`, {
                method: 'PATCH',
                body: { risk: { holdHighRisk: v } },
              });
              onSaved(res.store);
            })
          }
        />

        <div className="space-y-3 border-t border-neutral-100 pt-4">
          <h3 className="text-sm font-semibold text-neutral-900">Blocked numbers</h3>
          <form onSubmit={add} className="grid gap-2 sm:grid-cols-[1fr_1.4fr_auto]">
            <label className="text-sm">
              <span className="sr-only">Phone number to block</span>
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                type="tel"
                required
                maxLength={20}
                placeholder="03XX XXXXXXX"
                className="h-10 w-full rounded-lg border border-neutral-300 px-3 focus:border-brand-500 focus:ring-2 focus:ring-brand-200 focus:outline-none"
              />
            </label>
            <label className="text-sm">
              <span className="sr-only">Reason (only you see it)</span>
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={200}
                placeholder="Reason, only you see it"
                className="h-10 w-full rounded-lg border border-neutral-300 px-3 focus:border-brand-500 focus:ring-2 focus:ring-brand-200 focus:outline-none"
              />
            </label>
            <Button type="submit" loading={busy === 'add'} disabled={!phone.trim()}>
              Block
            </Button>
          </form>
          {items?.length ? (
            <ul className="divide-y divide-neutral-100 rounded-lg border border-neutral-200">
              {items.map((b) => (
                <li
                  key={b.id}
                  className="flex items-center justify-between gap-3 px-3 py-2 text-sm"
                >
                  <div className="min-w-0">
                    <p className="font-medium tabular-nums">{local(b.phone)}</p>
                    {b.reason ? (
                      <p className="truncate text-xs text-neutral-600">{b.reason}</p>
                    ) : null}
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={busy === b.id}
                    onClick={() =>
                      void run(b.id, async () => {
                        await api(`/stores/${store.id}/blocked-phones/${b.id}`, {
                          method: 'DELETE',
                        });
                        await load();
                      })
                    }
                  >
                    Unblock
                  </Button>
                </li>
              ))}
            </ul>
          ) : items ? (
            <p className="text-sm text-neutral-600">No blocked numbers.</p>
          ) : null}
        </div>
        {error ? <Notice tone="error">{error}</Notice> : null}
      </div>
    </Card>
  );
}
