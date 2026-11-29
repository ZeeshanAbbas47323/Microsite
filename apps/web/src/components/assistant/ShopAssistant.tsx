'use client';

import type { PublicProduct } from '@microstore/layouts/react';
import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { formatMoney } from '@/lib/money';
import { cart } from '../cart/cart-store';

interface Message {
  role: 'user' | 'assistant';
  content: string;
  products?: PublicProduct[];
}

const STORAGE_KEY = 'ms_assistant_v1';
const STARTERS = [
  'Bestsellers dikhao',
  'Delivery kitne din mein hoti hai?',
  'Rs 3000 tak gift ideas',
];
const SPARK = 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 3v4M17 5h4';

function Spark({ className }: { className: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={SPARK} />
    </svg>
  );
}

function ProductChip({ product }: { product: PublicProduct }) {
  const [added, setAdded] = useState(false);
  const image = product.images[0];
  const quickAdd = product.inStock && product.variants.length === 0;
  return (
    <li className="w-40 shrink-0 overflow-hidden rounded-xl border border-[var(--ms-border)] bg-[var(--ms-bg)]">
      <Link href={`/products/${encodeURIComponent(product.id)}`} className="block">
        <div className="aspect-square bg-[var(--ms-surface)]">
          {image ? (
            <Image
              src={image.url}
              alt={image.alt || product.name}
              width={160}
              height={160}
              className="h-full w-full object-cover"
            />
          ) : null}
        </div>
        <div className="space-y-0.5 p-2.5">
          <p className="line-clamp-2 text-xs font-semibold leading-snug">{product.name}</p>
          <p className="text-xs font-bold">{formatMoney(product.price, product.currency)}</p>
        </div>
      </Link>
      <div className="px-2.5 pb-2.5">
        {quickAdd ? (
          <button
            type="button"
            onClick={() => {
              cart.add(
                {
                  productId: product.id,
                  variantId: null,
                  name: product.name,
                  variantName: null,
                  price: product.price,
                  currency: product.currency,
                  image: image?.url ?? null,
                },
                1,
              );
              setAdded(true);
            }}
            className="w-full rounded-[var(--ms-btn-radius)] bg-[var(--ms-primary)] px-2 py-1.5 text-xs font-semibold text-[var(--ms-on-primary)] hover:brightness-110"
          >
            {added ? 'Added ✓' : 'Add to cart'}
          </button>
        ) : (
          <Link
            href={`/products/${encodeURIComponent(product.id)}`}
            className="block w-full rounded-[var(--ms-btn-radius)] border border-[var(--ms-border)] px-2 py-1.5 text-center text-xs font-semibold hover:border-[var(--ms-primary)]"
          >
            {product.inStock ? 'Choose options' : 'Out of stock'}
          </Link>
        )}
      </div>
    </li>
  );
}

/**
 * The storefront's AI shopping assistant: a chat bubble that answers from the store's own facts
 * and catalog, suggests products with an Add to cart button, and remembers the chat in this tab.
 */
export function ShopAssistant({ storeName, raised }: { storeName: string; raised: boolean }) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [suggestions, setSuggestions] = useState<string[]>(STARTERS);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const titleId = useId();

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(STORAGE_KEY);
      if (saved) setMessages(JSON.parse(saved) as Message[]);
    } catch {
      // storage blocked: start fresh
    }
  }, []);
  useEffect(() => {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(messages.slice(-12)));
    } catch {
      // ignore
    }
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' });
  }, [messages, busy]);
  useEffect(() => {
    if (!open) return;
    field.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  async function send(text: string) {
    const content = text.trim().slice(0, 600);
    if (!content || busy) return;
    const next: Message[] = [...messages, { role: 'user', content }];
    setMessages(next);
    setInput('');
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/storefront/assistant', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          messages: next
            .slice(-10)
            .map(({ role, content: c }) => ({ role, content: c.slice(0, 600) })),
          path: window.location.pathname,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        reply?: string;
        products?: PublicProduct[];
        suggestions?: string[];
        error?: { message?: string };
      } | null;
      if (!res.ok || !data?.reply) {
        setError(data?.error?.message ?? 'The assistant could not answer. Please try again.');
        return;
      }
      setMessages((m) => [
        ...m,
        { role: 'assistant', content: data.reply ?? '', products: data.products ?? [] },
      ]);
      setSuggestions(data.suggestions?.length ? data.suggestions : []);
    } catch {
      setError('No connection. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void send(input);
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={open ? titleId : undefined}
        aria-label={open ? 'Close the shopping assistant' : 'Ask us: AI shopping assistant'}
        className={`fixed end-5 z-40 flex h-14 items-center gap-2 rounded-full bg-[var(--ms-primary)] px-4 text-[var(--ms-on-primary)] shadow-lg transition hover:scale-105 ${raised ? 'bottom-[5.75rem]' : 'bottom-5'}`}
      >
        <Spark className="h-6 w-6" />
        <span className="hidden text-sm font-semibold sm:inline">{open ? 'Close' : 'Ask us'}</span>
      </button>

      {open ? (
        <div
          role="dialog"
          aria-labelledby={titleId}
          className="fixed inset-x-2 bottom-2 z-50 flex h-[min(620px,85dvh)] flex-col overflow-hidden rounded-2xl border border-[var(--ms-border)] bg-[var(--ms-bg)] text-[var(--ms-text)] shadow-2xl sm:inset-x-auto sm:end-5 sm:bottom-24 sm:w-[390px]"
        >
          <div className="flex items-center gap-3 bg-[var(--ms-primary)] px-4 py-3 text-[var(--ms-on-primary)]">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/20">
              <Spark className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <h2 id={titleId} className="truncate font-semibold">
                {storeName} assistant
              </h2>
              <p className="text-xs opacity-90">
                AI · replies instantly · Urdu, Roman Urdu or English
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close"
              className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-white/15"
            >
              <svg
                viewBox="0 0 24 24"
                className="h-5 w-5"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          </div>

          <div ref={list} className="flex-1 space-y-3 overflow-y-auto p-4" aria-live="polite">
            <div className="max-w-[85%] rounded-2xl rounded-ss-sm bg-[var(--ms-surface)] px-3.5 py-2.5 text-sm">
              Assalam-o-alaikum! 👋 Main {storeName} ka shopping assistant hoon. Products, delivery
              ya payment ke baare mein kuch bhi poochein.
            </div>
            {messages.map((m, i) =>
              m.role === 'user' ? (
                <div key={i} className="flex justify-end">
                  <p className="max-w-[85%] whitespace-pre-line rounded-2xl rounded-se-sm bg-[var(--ms-primary)] px-3.5 py-2.5 text-sm text-[var(--ms-on-primary)]">
                    {m.content}
                  </p>
                </div>
              ) : (
                <div key={i} className="space-y-2">
                  <p className="max-w-[90%] whitespace-pre-line rounded-2xl rounded-ss-sm bg-[var(--ms-surface)] px-3.5 py-2.5 text-sm">
                    {m.content}
                  </p>
                  {m.products?.length ? (
                    <ul
                      className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1"
                      aria-label="Suggested products"
                    >
                      {m.products.map((p) => (
                        <ProductChip key={p.id} product={p} />
                      ))}
                    </ul>
                  ) : null}
                </div>
              ),
            )}
            {busy ? (
              <div
                className="flex w-16 items-center justify-center gap-1 rounded-2xl rounded-ss-sm bg-[var(--ms-surface)] px-3.5 py-3"
                role="status"
                aria-label="Typing"
              >
                {[0, 1, 2].map((d) => (
                  <span
                    key={d}
                    className="h-2 w-2 animate-bounce rounded-full bg-[var(--ms-muted)]"
                    style={{ animationDelay: `${d * 150}ms` }}
                  />
                ))}
              </div>
            ) : null}
            {error ? (
              <p role="alert" className="text-sm text-red-700">
                {error}
              </p>
            ) : null}
          </div>

          {suggestions.length && !busy ? (
            <div className="flex gap-2 overflow-x-auto px-4 pb-2">
              {suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => void send(s)}
                  className="shrink-0 rounded-full border border-[var(--ms-border)] px-3 py-1.5 text-xs hover:border-[var(--ms-primary)]"
                >
                  {s}
                </button>
              ))}
            </div>
          ) : null}

          <form
            onSubmit={submit}
            className="flex items-center gap-2 border-t border-[var(--ms-border)] p-3"
          >
            <label className="min-w-0 flex-1">
              <span className="sr-only">Your question</span>
              <input
                ref={field}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                maxLength={600}
                placeholder="Apna sawal likhein…"
                className="h-11 w-full rounded-full border border-[var(--ms-border)] bg-[var(--ms-bg)] px-4 text-sm outline-none focus:border-[var(--ms-primary)]"
              />
            </label>
            <button
              type="submit"
              disabled={!input.trim() || busy}
              aria-label="Send"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--ms-primary)] text-[var(--ms-on-primary)] disabled:opacity-50"
            >
              <svg
                viewBox="0 0 24 24"
                className="h-5 w-5 rtl:rotate-180"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M5 12h14M13 6l6 6-6 6" />
              </svg>
            </button>
          </form>
        </div>
      ) : null}
    </>
  );
}
