'use client';

import { Stars } from '@microstore/layouts/react';
import { useId, useState, type FormEvent } from 'react';
import type { PublicReview, ReviewsResponse } from '@/storefront/api';

type Sort = 'newest' | 'highest' | 'lowest';
const PAGE_SIZE = 6;

const button =
  'inline-flex items-center justify-center gap-2 rounded-[var(--ms-btn-radius)] px-5 py-2.5 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ms-primary)] disabled:opacity-50';
const primary = `${button} bg-[var(--ms-primary)] text-[var(--ms-on-primary)] hover:brightness-110`;
const outline = `${button} border border-[var(--ms-border)] hover:border-[var(--ms-primary)]`;
const field =
  'mt-1 block w-full rounded-[calc(var(--ms-radius)*0.6)] border border-[var(--ms-border)] bg-[var(--ms-bg)] px-3 py-2.5 text-base outline-none focus:border-[var(--ms-primary)] focus:ring-2 focus:ring-[color-mix(in_srgb,var(--ms-primary)_25%,transparent)]';

function formatDate(iso: string) {
  return new Intl.DateTimeFormat('en-PK', { dateStyle: 'medium', timeZone: 'Asia/Karachi' }).format(
    new Date(iso),
  );
}

function ReviewItem({ review, storeName }: { review: PublicReview; storeName: string }) {
  return (
    <li className="space-y-3 py-6 first:pt-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Stars value={review.rating} />
        {review.title ? <h3 className="font-semibold">{review.title}</h3> : null}
      </div>
      <p className="whitespace-pre-line leading-relaxed">{review.body}</p>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[var(--ms-muted)]">
        <span className="font-medium text-[var(--ms-text)]">{review.authorName}</span>
        {review.verified ? (
          <span className="inline-flex items-center gap-1 font-medium text-green-700">
            <svg viewBox="0 0 20 20" className="h-4 w-4" fill="currentColor" aria-hidden="true">
              <path d="M10 1.5l2.2 1.6 2.7-.1.8 2.6 2.2 1.6-.8 2.6.8 2.6-2.2 1.6-.8 2.6-2.7-.1L10 18.5l-2.2-1.6-2.7.1-.8-2.6-2.2-1.6.8-2.6-.8-2.6 2.2-1.6.8-2.6 2.7.1zm-1.2 10.9L6.2 9.8 5 11l3.8 3.8 6.4-6.4L14 7.2z" />
            </svg>
            Verified buyer
          </span>
        ) : null}
        <span aria-hidden="true">·</span>
        <time dateTime={review.createdAt}>{formatDate(review.createdAt)}</time>
      </p>
      {review.reply ? (
        <div className="rounded-[var(--ms-radius)] bg-[var(--ms-surface)] p-4 text-sm">
          <p className="font-semibold">Reply from {storeName}</p>
          <p className="mt-1 whitespace-pre-line text-[var(--ms-muted)]">{review.reply}</p>
        </div>
      ) : null}
    </li>
  );
}

function StarPicker({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const [hover, setHover] = useState(0);
  const name = useId();
  const shown = hover || value;
  const words = ['', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent'];
  return (
    <fieldset>
      <legend className="text-sm font-medium">
        Your rating <span className="text-red-700">*</span>
      </legend>
      <div className="mt-1 flex items-center gap-3">
        <div className="flex" onMouseLeave={() => setHover(0)}>
          {[1, 2, 3, 4, 5].map((n) => (
            <label key={n} className="cursor-pointer p-0.5" onMouseEnter={() => setHover(n)}>
              <input
                type="radio"
                name={name}
                value={n}
                checked={value === n}
                onChange={() => onChange(n)}
                className="peer sr-only"
                required
              />
              <span className="sr-only">
                {n} {n === 1 ? 'star' : 'stars'}
              </span>
              <svg
                viewBox="0 0 24 24"
                className={`h-8 w-8 rounded transition peer-focus-visible:outline-2 peer-focus-visible:outline-offset-1 peer-focus-visible:outline-[var(--ms-primary)] ${n <= shown ? 'text-[#f5a524]' : 'text-[#d4d4d4]'}`}
                fill="currentColor"
                aria-hidden="true"
              >
                <path d="M12 2.5l2.94 5.96 6.56.95-4.75 4.63 1.12 6.53L12 17.5l-5.87 3.07 1.12-6.53L2.5 9.41l6.56-.95z" />
              </svg>
            </label>
          ))}
        </div>
        <span className="text-sm text-[var(--ms-muted)]" aria-live="polite">
          {words[shown]}
        </span>
      </div>
    </fieldset>
  );
}

function ReviewForm({
  productId,
  buyersOnly,
  onDone,
  onCancel,
}: {
  productId: string;
  buyersOnly: boolean;
  onDone: (status: 'published' | 'pending') => void;
  onCancel: () => void;
}) {
  const [rating, setRating] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    if (!rating) {
      setError('Choose how many stars you give this product.');
      return;
    }
    const form = new FormData(e.currentTarget);
    const value = (k: string) => String(form.get(k) ?? '').trim();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/storefront/reviews', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          productId,
          rating,
          name: value('name'),
          title: value('title'),
          body: value('body'),
          orderRef: value('orderRef'),
          phone: value('phone'),
          website: value('website'),
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        status?: 'published' | 'pending';
        error?: { message?: string; details?: { message: string }[] };
      } | null;
      if (!res.ok) {
        setError(
          data?.error?.details?.[0]?.message ??
            data?.error?.message ??
            'Your review could not be sent. Please try again.',
        );
        return;
      }
      onDone(data?.status ?? 'pending');
    } catch {
      setError('Your review could not be sent. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      className="space-y-4 rounded-[var(--ms-radius)] border border-[var(--ms-border)] p-5 sm:p-6"
      noValidate={false}
    >
      <h3 className="text-lg font-semibold">Write a review</h3>
      <StarPicker value={rating} onChange={setRating} />
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block text-sm font-medium">
          Your name <span className="text-red-700">*</span>
          <input
            name="name"
            required
            minLength={2}
            maxLength={60}
            autoComplete="name"
            className={field}
          />
        </label>
        <label className="block text-sm font-medium">
          Title <span className="font-normal text-[var(--ms-muted)]">(optional)</span>
          <input
            name="title"
            maxLength={100}
            className={field}
            placeholder="Sum it up in a few words"
          />
        </label>
      </div>
      <label className="block text-sm font-medium">
        Your review <span className="text-red-700">*</span>
        <textarea
          name="body"
          required
          minLength={10}
          maxLength={2000}
          rows={5}
          className={field}
          placeholder="What did you like? How was the quality, size or delivery?"
        />
      </label>
      <fieldset className="space-y-3 rounded-[var(--ms-radius)] bg-[var(--ms-surface)] p-4">
        <legend className="sr-only">Proof of purchase</legend>
        <p className="text-sm">
          {buyersOnly
            ? 'Only customers who bought this product can review it. Enter your order number and the phone you ordered with.'
            : 'Bought it here? Add your order number and phone to get a "Verified buyer" badge. Your phone is never shown.'}
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm font-medium">
            Order number
            <input
              name="orderRef"
              required={buyersOnly}
              maxLength={20}
              placeholder="MS-AB12CD"
              autoCapitalize="characters"
              className={`${field} uppercase`}
            />
          </label>
          <label className="block text-sm font-medium">
            Phone
            <input
              name="phone"
              type="tel"
              required={buyersOnly}
              maxLength={20}
              autoComplete="tel"
              placeholder="03XX XXXXXXX"
              className={field}
            />
          </label>
        </div>
      </fieldset>
      {/* Honeypot for bots; hidden from people and assistive tech. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label>
          Website
          <input name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      {error ? (
        <p role="alert" className="text-sm font-medium text-red-700">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <button type="submit" className={primary} disabled={busy}>
          {busy ? 'Sending…' : 'Submit review'}
        </button>
        <button type="button" className={outline} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** Product page reviews: rating summary, published reviews (sort, load more) and the form. */
export function ProductReviews({
  productId,
  storeName,
  initial,
}: {
  productId: string;
  storeName: string;
  initial: ReviewsResponse;
}) {
  const [items, setItems] = useState(initial.items);
  const [total, setTotal] = useState(initial.total);
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<Sort>('newest');
  const [loading, setLoading] = useState(false);
  const [writing, setWriting] = useState(false);
  const [thanks, setThanks] = useState<string | null>(null);
  const summary = initial.summary ?? { average: 0, count: 0, distribution: [0, 0, 0, 0, 0] };

  async function load(nextPage: number, nextSort: Sort) {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        productId,
        page: String(nextPage),
        pageSize: String(PAGE_SIZE),
        sort: nextSort,
      });
      const res = await fetch(`/api/storefront/reviews?${qs}`);
      if (!res.ok) return;
      const data = (await res.json()) as ReviewsResponse;
      setItems((current) => (nextPage === 1 ? data.items : [...current, ...data.items]));
      setTotal(data.total);
      setPage(nextPage);
    } finally {
      setLoading(false);
    }
  }

  const sortId = useId();
  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,300px)_minmax(0,1fr)] lg:gap-14">
      <div className="space-y-5">
        {summary.count ? (
          <>
            <div className="flex items-center gap-4">
              <p className="text-5xl font-bold tracking-tight">{summary.average.toFixed(1)}</p>
              <div className="space-y-1">
                <Stars value={summary.average} className="h-5 w-5" />
                <p className="text-sm text-[var(--ms-muted)]">
                  Based on {summary.count} {summary.count === 1 ? 'review' : 'reviews'}
                </p>
              </div>
            </div>
            <ul className="space-y-1.5" aria-label="Ratings breakdown">
              {summary.distribution.map((n, i) => {
                const stars = 5 - i;
                const pct = summary.count ? Math.round((n / summary.count) * 100) : 0;
                return (
                  <li key={stars} className="flex items-center gap-3 text-sm">
                    <span className="w-12 shrink-0">
                      {stars} {stars === 1 ? 'star' : 'stars'}
                    </span>
                    <span
                      className="h-2 flex-1 overflow-hidden rounded-full bg-[var(--ms-border)]"
                      aria-hidden="true"
                    >
                      <span
                        className="block h-full rounded-full bg-[#f5a524]"
                        style={{ width: `${pct}%` }}
                      />
                    </span>
                    <span className="w-9 shrink-0 text-end text-[var(--ms-muted)]">{pct}%</span>
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <p className="text-[var(--ms-muted)]">
            No reviews yet. Be the first to share what you think.
          </p>
        )}
        {thanks ? (
          <p
            role="status"
            className="rounded-[var(--ms-radius)] bg-[var(--ms-surface)] p-4 text-sm"
          >
            {thanks}
          </p>
        ) : !writing ? (
          <button
            type="button"
            className={`${primary} w-full sm:w-auto`}
            onClick={() => setWriting(true)}
          >
            Write a review
          </button>
        ) : null}
      </div>

      <div className="min-w-0 space-y-6">
        {writing ? (
          <ReviewForm
            productId={productId}
            buyersOnly={initial.buyersOnly}
            onCancel={() => setWriting(false)}
            onDone={(status) => {
              setWriting(false);
              setThanks(
                status === 'published'
                  ? 'Thank you! Your review is now live.'
                  : 'Thank you! Your review will appear once the store has checked it.',
              );
              if (status === 'published') void load(1, sort);
            }}
          />
        ) : null}
        {total ? (
          <>
            <div className="flex items-center justify-between gap-4">
              <p className="text-sm text-[var(--ms-muted)]">
                Showing {items.length} of {total}
              </p>
              <label htmlFor={sortId} className="flex items-center gap-2 text-sm">
                Sort by
                <select
                  id={sortId}
                  value={sort}
                  onChange={(e) => {
                    const next = e.target.value as Sort;
                    setSort(next);
                    void load(1, next);
                  }}
                  className="rounded-[calc(var(--ms-radius)*0.6)] border border-[var(--ms-border)] bg-[var(--ms-bg)] px-2 py-1.5"
                >
                  <option value="newest">Newest</option>
                  <option value="highest">Highest rating</option>
                  <option value="lowest">Lowest rating</option>
                </select>
              </label>
            </div>
            <ul className="divide-y divide-[var(--ms-border)]" aria-busy={loading}>
              {items.map((r) => (
                <ReviewItem key={r.id} review={r} storeName={storeName} />
              ))}
            </ul>
            {items.length < total ? (
              <button
                type="button"
                className={outline}
                disabled={loading}
                onClick={() => void load(page + 1, sort)}
              >
                {loading ? 'Loading…' : 'Show more reviews'}
              </button>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}
