'use client';

import { useState } from 'react';
import { Badge, Button } from '@/components/ui';
import { api } from './api';
import type { OrderRow } from './Overview';

const LEVEL: Record<OrderRow['risk']['level'], ['red' | 'amber' | 'green', string, string]> = {
  high: ['red', 'High risk', 'bg-red-600'],
  medium: ['amber', 'Check before sending', 'bg-amber-500'],
  low: ['green', 'Low risk', 'bg-green-600'],
};

const CONFIRM: Record<OrderRow['confirmStatus'], string> = {
  none: 'Not asked yet',
  pending: 'Waiting for the customer',
  confirmed: 'Confirmed',
  declined: 'Customer refused',
};

export function RiskBadge({ order }: { order: OrderRow }) {
  if (order.confirmStatus === 'confirmed') return <Badge tone="green">Confirmed</Badge>;
  if (order.confirmStatus === 'declined') return <Badge tone="red">Refused</Badge>;
  if (order.risk.level === 'low') return null;
  const [tone, label] = LEVEL[order.risk.level];
  return <Badge tone={tone}>{label}</Badge>;
}

/**
 * Fake order shield, inside an opened order: why it looks risky, and what to do about it —
 * ask the customer on WhatsApp, confirm or cancel it, or block the number.
 */
export function RiskPanel({
  storeId,
  order,
  onChanged,
}: {
  storeId: string;
  order: OrderRow;
  onChanged: (message: string) => Promise<void>;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [tone, label, bar] = LEVEL[order.risk.level];
  const open = order.status !== 'cancelled' && order.confirmStatus !== 'confirmed';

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

  async function ask() {
    // Opened right away so the browser does not treat it as a pop-up; filled in when ready.
    const tab = window.open('', '_blank');
    await run('ask', async () => {
      const res = await api<{ url: string; whatsappUrl: string }>(
        `/stores/${storeId}/orders/${order.id}/confirm-link`,
        { method: 'POST' },
      );
      setLink(res.url);
      if (tab) tab.location.href = res.whatsappUrl;
      else window.location.href = res.whatsappUrl;
      await onChanged('WhatsApp opened with the confirmation message.');
    });
    if (tab && !tab.location.href.startsWith('http')) tab.close();
  }

  return (
    <div
      className={`mb-4 rounded-xl border bg-white p-4 ${order.risk.level === 'high' ? 'border-red-200' : order.risk.level === 'medium' ? 'border-amber-200' : 'border-neutral-200'}`}
    >
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm font-semibold text-neutral-900">Fake order shield</p>
        <Badge tone={tone}>{label}</Badge>
        <span className="flex items-center gap-2 text-xs text-neutral-600">
          <span
            className="h-1.5 w-24 overflow-hidden rounded-full bg-neutral-200"
            aria-hidden="true"
          >
            <span className={`block h-full ${bar}`} style={{ width: `${order.risk.score}%` }} />
          </span>
          Score {order.risk.score}/100
        </span>
        <span className="text-xs text-neutral-600">
          · {order.status === 'on_hold' ? 'On hold until confirmed · ' : ''}
          {CONFIRM[order.confirmStatus]}
        </span>
      </div>
      {order.risk.reasons.length ? (
        <ul className="mt-2 list-disc space-y-0.5 ps-5 text-sm text-neutral-700">
          {order.risk.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-sm text-neutral-600">Nothing unusual about this order.</p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {open ? (
          <>
            <Button size="sm" loading={busy === 'ask'} onClick={() => void ask()}>
              Ask on WhatsApp
            </Button>
            <Button
              size="sm"
              variant="secondary"
              loading={busy === 'confirm'}
              onClick={() =>
                void run('confirm', async () => {
                  await api(`/stores/${storeId}/orders/${order.id}/decision`, {
                    method: 'POST',
                    body: { action: 'confirm' },
                  });
                  await onChanged(
                    order.status === 'on_hold'
                      ? 'Order confirmed and sent to Getorio.'
                      : 'Order marked as confirmed.',
                  );
                })
              }
            >
              Confirm order
            </Button>
            {order.status === 'on_hold' || order.status === 'pending_sync' ? (
              <Button
                size="sm"
                variant="ghost"
                loading={busy === 'cancel'}
                onClick={() => {
                  if (!confirm(`Cancel order ${order.orderRef}?`)) return;
                  void run('cancel', async () => {
                    await api(`/stores/${storeId}/orders/${order.id}/decision`, {
                      method: 'POST',
                      body: { action: 'cancel' },
                    });
                    await onChanged('Order cancelled.');
                  });
                }}
              >
                <span className="text-red-700">Cancel order</span>
              </Button>
            ) : null}
          </>
        ) : null}
        <Button
          size="sm"
          variant="ghost"
          loading={busy === 'block'}
          onClick={() => {
            if (
              !confirm(`Block ${order.customerPhone}? This number will not be able to order again.`)
            )
              return;
            void run('block', async () => {
              await api(`/stores/${storeId}/blocked-phones`, {
                method: 'POST',
                body: { phone: order.customerPhone, reason: `Order ${order.orderRef}` },
              });
              await onChanged('Number blocked. Manage blocked numbers in Settings.');
            });
          }}
        >
          Block number
        </Button>
        {link ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void navigator.clipboard.writeText(link).catch(() => undefined)}
          >
            Copy link
          </Button>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-sm text-red-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}
