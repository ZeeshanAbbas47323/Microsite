'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { Icon, PATHS } from '../editor/icons';

interface Insight {
  id: string;
  tone: 'good' | 'warn' | 'tip';
  title: string;
  body: string;
  action?: { label: string; href: string };
}

interface Coach {
  summary: string;
  aiWritten: boolean;
  insights: Insight[];
}

const TONE: Record<Insight['tone'], { icon: string; ring: string; dot: string; label: string }> = {
  good: {
    icon: PATHS.trendUp,
    ring: 'bg-emerald-50 text-emerald-700',
    dot: 'bg-emerald-500',
    label: 'Going well',
  },
  warn: {
    icon: PATHS.alert,
    ring: 'bg-amber-50 text-amber-700',
    dot: 'bg-amber-500',
    label: 'Needs attention',
  },
  tip: {
    icon: PATHS.sparkle,
    ring: 'bg-brand-50 text-brand-700',
    dot: 'bg-brand-500',
    label: 'Idea',
  },
};

/** AI Business Coach: this week's note and a few things to do, each one click away. */
export function CoachCard({ storeId }: { storeId: string }) {
  const [data, setData] = useState<Coach | null>(null);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let alive = true;
    api<Coach>(`/stores/${storeId}/coach`)
      .then((res) => alive && setData(res))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [storeId]);

  if (failed) return null;
  const shareText = data
    ? [
        'This week from my store coach:',
        data.summary,
        ...data.insights.slice(0, 3).map((i) => `• ${i.title}`),
      ].join('\n')
    : '';

  return (
    <section
      aria-label="Business coach"
      className="overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-xs"
    >
      <div className="flex flex-wrap items-start gap-4 bg-[linear-gradient(120deg,#f5f9ff,#ffffff_60%)] p-5">
        <span
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[linear-gradient(135deg,#0074fc,#7c3aed)] text-white shadow-sm"
          aria-hidden="true"
        >
          <Icon d={PATHS.sparkle} className="h-[22px] w-[22px]" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="flex flex-wrap items-center gap-2 font-semibold text-neutral-900">
            Your business coach
            <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs font-medium text-neutral-700">
              This week
            </span>
          </h2>
          {data ? (
            <p className="mt-1 text-sm leading-relaxed text-neutral-700">{data.summary}</p>
          ) : (
            <div className="mt-2 space-y-2" aria-hidden="true">
              <div className="h-3 w-4/5 animate-pulse rounded bg-neutral-100" />
              <div className="h-3 w-3/5 animate-pulse rounded bg-neutral-100" />
            </div>
          )}
          {data?.aiWritten ? (
            <p className="mt-1 text-xs text-neutral-600">
              Written by AI from your store’s own numbers.
            </p>
          ) : null}
        </div>
        {data ? (
          <div className="flex shrink-0 gap-2">
            <a
              href={`https://wa.me/?text=${encodeURIComponent(shareText)}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-9 items-center rounded-lg px-3 text-sm font-medium text-neutral-700 ring-1 ring-neutral-300 hover:bg-neutral-50"
            >
              Share on WhatsApp
            </a>
            <button
              type="button"
              onClick={() =>
                void navigator.clipboard.writeText(shareText).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                })
              }
              className="inline-flex h-9 items-center rounded-lg px-3 text-sm font-medium text-neutral-700 ring-1 ring-neutral-300 hover:bg-neutral-50"
            >
              {copied ? 'Copied ✓' : 'Copy'}
            </button>
          </div>
        ) : null}
      </div>
      {data?.insights.length ? (
        <ul className="grid gap-3 border-t border-neutral-100 p-4 sm:grid-cols-2 lg:grid-cols-3">
          {data.insights.map((i) => {
            const tone = TONE[i.tone];
            return (
              <li
                key={i.id}
                className="flex flex-col gap-2 rounded-xl border border-neutral-200 p-4"
              >
                <div className="flex items-start gap-3">
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${tone.ring}`}
                    aria-hidden="true"
                  >
                    <Icon d={tone.icon} className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="sr-only">{tone.label}:</p>
                    <h3 className="text-sm font-semibold text-neutral-900">{i.title}</h3>
                    <p className="mt-0.5 text-sm text-neutral-600">{i.body}</p>
                  </div>
                </div>
                {i.action ? (
                  <Link
                    href={i.action.href}
                    className="ms-11 inline-flex w-fit items-center gap-1 text-sm font-semibold text-brand-700 hover:underline"
                  >
                    {i.action.label}
                    <span aria-hidden="true">→</span>
                  </Link>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
