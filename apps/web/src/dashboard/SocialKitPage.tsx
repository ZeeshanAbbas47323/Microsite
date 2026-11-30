'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Notice } from '@/components/ui';
import { formatMoney } from '@/lib/money';
import { api, type Store } from './api';
import { Icon, PATHS } from './editor/icons';
import { useDashboard } from './session';

interface Product {
  id: string;
  name: string;
  price: string;
  image: { url: string; alt: string } | null;
  visible: boolean;
  stockQty: number;
}

type Platform = 'instagram' | 'tiktok' | 'facebook' | 'whatsapp';
type Format = 'post' | 'story';
type Style = 'clean' | 'bold' | 'sale';

interface Caption {
  caption: string;
  hashtags: string[];
  link: string;
  aiWritten: boolean;
}

interface Social {
  bio: { headline: string; productIds: string[] };
  bioUrl: string | null;
  links: {
    campaign: string;
    kind: 'post' | 'whatsapp' | 'bio' | 'link';
    orders: number;
    revenue: string;
  }[];
}

const PLATFORMS: [Platform, string][] = [
  ['instagram', 'Instagram'],
  ['tiktok', 'TikTok'],
  ['facebook', 'Facebook'],
  ['whatsapp', 'WhatsApp status'],
];
const KIND: Record<Social['links'][number]['kind'], string> = {
  post: 'Social post',
  whatsapp: 'WhatsApp campaign',
  bio: 'Link in bio',
  link: 'Tracked link',
};
const SIZE: Record<Format, [number, number]> = { post: [1080, 1080], story: [1080, 1920] };

/** Product photos come through Next's image optimizer: same origin, so the canvas can export. */
const proxied = (src: string) =>
  src.startsWith('/') ? src : `/_next/image?url=${encodeURIComponent(src)}&w=1080&q=75`;

function loadImage(src: string) {
  return new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = proxied(src);
  });
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number) {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else line = test;
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = `${kept[maxLines - 1]?.replace(/\s+\S*$/, '')}…`;
    return kept;
  }
  return lines;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
}

/** Draws the photo to cover a box (like CSS object-fit: cover). */
function cover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | null,
  x: number,
  y: number,
  w: number,
  h: number,
  fallback: string,
) {
  if (!img) {
    ctx.fillStyle = fallback;
    ctx.fillRect(x, y, w, h);
    return;
  }
  const scale = Math.max(w / img.width, h / img.height);
  const sw = w / scale;
  const sh = h / scale;
  ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, x, y, w, h);
}

async function drawPost(
  canvas: HTMLCanvasElement,
  opts: {
    product: Product;
    store: Store;
    format: Format;
    style: Style;
    badge: string;
    color: string;
    currency: string;
  },
) {
  const [W, H] = SIZE[opts.format];
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const img = opts.product.image ? await loadImage(opts.product.image.url) : null;
  const font = (weight: number, size: number) =>
    `${weight} ${size}px ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif`;
  const price = formatMoney(opts.product.price, opts.currency);
  const host = (opts.store.hostname ?? '').replace(/^www\./, '');
  const story = opts.format === 'story';

  if (opts.style === 'clean') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    const photoH = story ? 1250 : 720;
    cover(ctx, img, 0, 0, W, photoH, '#f1f5f9');
    ctx.fillStyle = '#0f172a';
    ctx.font = font(700, story ? 72 : 60);
    const lines = wrap(ctx, opts.product.name, W - 160, 2);
    let y = photoH + (story ? 130 : 95);
    for (const l of lines) {
      ctx.fillText(l, 80, y);
      y += story ? 86 : 70;
    }
    ctx.fillStyle = opts.color;
    ctx.font = font(800, story ? 84 : 64);
    ctx.fillText(price, 80, y + (story ? 30 : 10));
    ctx.fillStyle = '#64748b';
    ctx.font = font(500, story ? 40 : 32);
    ctx.fillText(`${opts.store.name} · ${host}`, 80, H - (story ? 110 : 50));
  } else {
    // bold / sale: full-bleed photo with a coloured panel.
    cover(ctx, img, 0, 0, W, H, opts.color);
    const grad = ctx.createLinearGradient(0, H * 0.45, 0, H);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(0,0,0,0.78)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#ffffff';
    ctx.font = font(800, story ? 84 : 66);
    const lines = wrap(ctx, opts.product.name, W - 160, 2);
    let y = H - (story ? 520 : 300) - (lines.length - 1) * (story ? 96 : 76);
    for (const l of lines) {
      ctx.fillText(l, 80, y);
      y += story ? 96 : 76;
    }
    ctx.fillStyle = opts.style === 'sale' ? '#dc2626' : opts.color;
    ctx.font = font(800, story ? 76 : 60);
    const pw = ctx.measureText(price).width + 80;
    roundRect(ctx, 80, y - (story ? 10 : 20), pw, story ? 120 : 96, 24);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(price, 120, y + (story ? 78 : 50));
    ctx.font = font(600, story ? 42 : 34);
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.fillText(`Order now · ${host}`, 80, H - (story ? 150 : 70));
  }

  const badge = opts.badge.trim() || (opts.style === 'sale' ? 'SALE' : '');
  if (badge) {
    ctx.font = font(800, story ? 52 : 42);
    const bw = ctx.measureText(badge.toUpperCase()).width + 72;
    ctx.fillStyle = opts.style === 'sale' ? '#dc2626' : '#ffffff';
    roundRect(ctx, W - bw - 60, story ? 180 : 60, bw, story ? 96 : 80, 48);
    ctx.fillStyle = opts.style === 'sale' ? '#ffffff' : '#0f172a';
    ctx.fillText(badge.toUpperCase(), W - bw - 24, story ? 244 : 114);
  }
  if (story) {
    const clean = opts.style === 'clean';
    ctx.fillStyle = clean ? opts.color : 'rgba(255,255,255,0.95)';
    roundRect(ctx, W / 2 - 230, H - 330, 460, 96, 48);
    ctx.fillStyle = clean ? '#ffffff' : '#0f172a';
    ctx.font = font(700, 40);
    const t = 'Link in bio ↑';
    ctx.fillText(t, W / 2 - ctx.measureText(t).width / 2, H - 268);
  }
}

function Designer({ store, products }: { store: Store; products: Product[] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [productId, setProductId] = useState(products[0]?.id ?? '');
  const [format, setFormat] = useState<Format>('post');
  const [style, setStyle] = useState<Style>('clean');
  const [badge, setBadge] = useState('');
  const [color, setColor] = useState('#0074fc');
  const [platform, setPlatform] = useState<Platform>('instagram');
  const [language, setLanguage] = useState<'roman_urdu' | 'english'>('roman_urdu');
  const [caption, setCaption] = useState<Caption | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const product = products.find((p) => p.id === productId) ?? products[0];

  useEffect(() => {
    api<{ config: { theme: { primaryColor: string } } }>(`/stores/${store.id}/draft`)
      .then((r) => setColor(r.config.theme.primaryColor))
      .catch(() => undefined);
  }, [store.id]);

  useEffect(() => {
    if (!product || !canvasRef.current) return;
    void drawPost(canvasRef.current, {
      product,
      store,
      format,
      style,
      badge,
      color,
      currency: store.currency,
    });
  }, [product, store, format, style, badge, color]);

  async function write() {
    if (!product) return;
    setBusy(true);
    setError(null);
    try {
      setCaption(
        await api<Caption>(`/stores/${store.id}/social/caption`, {
          method: 'POST',
          body: { productId: product.id, platform, language },
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not write a caption');
    } finally {
      setBusy(false);
    }
  }

  function copy(text: string, what: string) {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(what);
      setTimeout(() => setCopied(null), 1500);
    });
  }

  async function download() {
    const canvas = canvasRef.current;
    if (!canvas || !product) return;
    const name = `${product.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${format}.png`;
    canvas.toBlob(async (blob) => {
      if (!blob) return;
      const file = new File([blob], name, { type: 'image/png' });
      // Phones: share straight to Instagram / WhatsApp; desktops: download.
      if (
        navigator.canShare?.({ files: [file] }) &&
        window.matchMedia('(pointer: coarse)').matches
      ) {
        await navigator.share({ files: [file] }).catch(() => undefined);
        return;
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }, 'image/png');
  }

  if (!product)
    return <p className="text-sm text-neutral-600">Add products to your store to make posts.</p>;
  const fullCaption = caption
    ? `${caption.caption}\n\n${caption.hashtags.map((h) => `#${h}`).join(' ')}`
    : '';
  const chip = (on: boolean) =>
    `h-8 rounded-full px-3 text-sm font-medium ring-1 ${on ? 'bg-neutral-900 text-white ring-neutral-900' : 'bg-white text-neutral-700 ring-neutral-300 hover:ring-neutral-400'}`;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="space-y-3">
        <div
          className={`mx-auto overflow-hidden rounded-2xl bg-neutral-100 shadow-sm ring-1 ring-neutral-200 ${format === 'story' ? 'max-w-[300px]' : 'max-w-[440px]'}`}
        >
          <canvas
            ref={canvasRef}
            className="block h-auto w-full"
            role="img"
            aria-label={`${format === 'story' ? 'Story' : 'Post'} image for ${product.name}`}
          />
        </div>
        <div className="flex justify-center gap-2">
          <Button onClick={() => void download()}>
            <Icon d={PATHS.down} className="h-4 w-4" />
            Download image
          </Button>
        </div>
      </div>

      <div className="space-y-5">
        <label className="block text-sm font-medium text-neutral-800">
          Product
          <select
            value={product.id}
            onChange={(e) => {
              setProductId(e.target.value);
              setCaption(null);
            }}
            className="mt-1 h-10 w-full rounded-lg border border-neutral-300 bg-white px-3 text-sm"
          >
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-wrap gap-6">
          <div role="group" aria-label="Size" className="flex gap-1.5">
            <button
              type="button"
              aria-pressed={format === 'post'}
              onClick={() => setFormat('post')}
              className={chip(format === 'post')}
            >
              Post (square)
            </button>
            <button
              type="button"
              aria-pressed={format === 'story'}
              onClick={() => setFormat('story')}
              className={chip(format === 'story')}
            >
              Story
            </button>
          </div>
          <div role="group" aria-label="Look" className="flex gap-1.5">
            {(['clean', 'bold', 'sale'] as const).map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={style === s}
                onClick={() => setStyle(s)}
                className={chip(style === s)}
              >
                {s === 'clean' ? 'Clean' : s === 'bold' ? 'Bold' : 'Sale'}
              </button>
            ))}
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
          <label className="block text-sm font-medium text-neutral-800">
            Badge text (optional)
            <input
              value={badge}
              onChange={(e) => setBadge(e.target.value)}
              maxLength={18}
              placeholder="NEW · 20% OFF · EID"
              className="mt-1 h-10 w-full rounded-lg border border-neutral-300 bg-white px-3 text-sm"
            />
          </label>
          <label className="block text-sm font-medium text-neutral-800">
            Colour
            <input
              type="color"
              value={color}
              onChange={(e) => setColor(e.target.value)}
              className="mt-1 block h-10 w-16 cursor-pointer rounded-lg border border-neutral-300 bg-white p-1"
            />
          </label>
        </div>

        <div className="space-y-3 rounded-xl bg-neutral-50 p-4 ring-1 ring-neutral-200">
          <h3 className="font-semibold text-neutral-900">Caption and tracked link</h3>
          <div role="group" aria-label="Platform" className="flex flex-wrap gap-1.5">
            {PLATFORMS.map(([p, label]) => (
              <button
                key={p}
                type="button"
                aria-pressed={platform === p}
                onClick={() => {
                  setPlatform(p);
                  setCaption(null);
                }}
                className={chip(platform === p)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div
              role="group"
              aria-label="Language"
              className="flex gap-1 rounded-lg bg-white p-1 ring-1 ring-neutral-200"
            >
              {(['roman_urdu', 'english'] as const).map((l) => (
                <button
                  key={l}
                  type="button"
                  aria-pressed={language === l}
                  onClick={() => setLanguage(l)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium ${language === l ? 'bg-neutral-900 text-white' : 'text-neutral-700'}`}
                >
                  {l === 'english' ? 'English' : 'Roman Urdu'}
                </button>
              ))}
            </div>
            <Button variant="secondary" loading={busy} onClick={() => void write()}>
              <Icon d={PATHS.sparkle} className="h-4 w-4" />
              {caption ? 'Write another' : 'Write caption'}
            </Button>
          </div>
          {error ? <Notice tone="error">{error}</Notice> : null}
          {caption ? (
            <div className="space-y-3">
              <p className="rounded-lg bg-white p-3 text-sm whitespace-pre-wrap text-neutral-800 ring-1 ring-neutral-200">
                {caption.caption}
                {'\n\n'}
                <span className="text-brand-700">
                  {caption.hashtags.map((h) => `#${h}`).join(' ')}
                </span>
              </p>
              <div className="flex gap-2">
                <code className="min-w-0 flex-1 truncate rounded-lg bg-white px-3 py-2 text-xs text-neutral-800 ring-1 ring-neutral-200">
                  {caption.link}
                </code>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => copy(fullCaption, 'caption')}>
                  {copied === 'caption' ? 'Copied ✓' : 'Copy caption'}
                </Button>
                <Button size="sm" variant="secondary" onClick={() => copy(caption.link, 'link')}>
                  {copied === 'link' ? 'Copied ✓' : 'Copy link'}
                </Button>
              </div>
              <p className="text-xs text-neutral-600">
                Put the link in your bio, story link sticker or WhatsApp status. Orders from it show
                under “What sold” below.
                {caption.aiWritten ? ' Caption written by AI: check it before posting.' : ''}
              </p>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function BioEditor({
  store,
  products,
  social,
  onSaved,
}: {
  store: Store;
  products: Product[];
  social: Social;
  onSaved: () => void;
}) {
  const { setStore } = useDashboard();
  const [headline, setHeadline] = useState(social.bio.headline);
  const [picked, setPicked] = useState<string[]>(social.bio.productIds);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const bioLink = social.bioUrl
    ? `${social.bioUrl}?utm_source=instagram&utm_medium=bio&utm_campaign=bio`
    : null;

  async function save() {
    setBusy(true);
    setNote(null);
    try {
      const res = await api<{ store: Store }>(`/stores/${store.id}/settings`, {
        method: 'PATCH',
        body: { bio: { headline: headline.trim(), productIds: picked } },
      });
      setStore(res.store);
      setNote({ tone: 'success', text: 'Saved. Your link page is updated.' });
      onSaved();
    } catch (e) {
      setNote({ tone: 'error', text: e instanceof Error ? e.message : 'Could not save' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {bioLink ? (
        <div className="flex flex-wrap items-center gap-2">
          <code className="min-w-0 flex-1 truncate rounded-lg bg-neutral-100 px-3 py-2 text-xs text-neutral-800">
            {bioLink}
          </code>
          <Button
            size="sm"
            onClick={() =>
              void navigator.clipboard.writeText(bioLink).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              })
            }
          >
            {copied ? 'Copied ✓' : 'Copy bio link'}
          </Button>
          <a
            href={social.bioUrl ?? '#'}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-9 items-center gap-1 rounded-lg px-3 text-sm font-medium text-neutral-700 ring-1 ring-neutral-300 hover:bg-neutral-50"
          >
            Open page
            <Icon d={PATHS.external} className="h-4 w-4" />
          </a>
        </div>
      ) : (
        <Notice>Publish your store to get a link-in-bio page.</Notice>
      )}
      <label className="block text-sm font-medium text-neutral-800">
        Line under your store name
        <input
          value={headline}
          onChange={(e) => setHeadline(e.target.value)}
          maxLength={120}
          placeholder="Handmade bags · Cash on delivery all over Pakistan"
          className="mt-1 h-10 w-full rounded-lg border border-neutral-300 bg-white px-3 text-sm"
        />
      </label>
      <fieldset>
        <legend className="text-sm font-medium text-neutral-800">
          Products on the page ({picked.length}/8). None picked: your featured products show.
        </legend>
        <div className="mt-2 grid max-h-64 gap-1 overflow-y-auto rounded-xl p-1 ring-1 ring-neutral-200 sm:grid-cols-2">
          {products.map((p) => {
            const on = picked.includes(p.id);
            return (
              <label
                key={p.id}
                className={`flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm ${on ? 'bg-brand-50' : 'hover:bg-neutral-50'}`}
              >
                <input
                  type="checkbox"
                  checked={on}
                  disabled={!on && picked.length >= 8}
                  onChange={() =>
                    setPicked(on ? picked.filter((x) => x !== p.id) : [...picked, p.id])
                  }
                />
                <span className="truncate">{p.name}</span>
              </label>
            );
          })}
        </div>
      </fieldset>
      <Button loading={busy} onClick={() => void save()}>
        Save link page
      </Button>
      {note ? <Notice tone={note.tone}>{note.text}</Notice> : null}
    </div>
  );
}

/** Social commerce kit: post images, AI captions with tracked links, and a link-in-bio page. */
export function SocialKitPage() {
  const { store } = useDashboard();
  const [products, setProducts] = useState<Product[] | null>(null);
  const [social, setSocial] = useState<Social | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadSocial = useCallback(async () => {
    if (!store) return;
    setSocial(await api<Social>(`/stores/${store.id}/social`));
  }, [store]);
  useEffect(() => {
    if (!store) return;
    api<{ items: Product[] }>(`/stores/${store.id}/products?pageSize=100`)
      .then((r) => setProducts(r.items.filter((p) => p.visible)))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Could not load products'));
    void loadSocial().catch(() => undefined);
  }, [store, loadSocial]);

  if (!store) return null;
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Social kit</h1>
        <p className="text-sm text-neutral-600">
          Make a post for any product in seconds, with a caption and a link that tracks sales.
        </p>
      </div>
      {error ? <Notice tone="error">{error}</Notice> : null}

      <section
        aria-label="Post maker"
        className="rounded-2xl border border-neutral-200 bg-white p-5"
      >
        <h2 className="mb-4 font-semibold text-neutral-900">Post maker</h2>
        {products ? (
          <Designer store={store} products={products} />
        ) : (
          <p className="text-sm text-neutral-600">Loading products…</p>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section
          aria-label="Link in bio"
          className="rounded-2xl border border-neutral-200 bg-white p-5"
        >
          <h2 className="font-semibold text-neutral-900">Link in bio</h2>
          <p className="mb-4 text-sm text-neutral-600">
            One link for your Instagram and TikTok bio: your best products and contact buttons.
          </p>
          {social && products ? (
            <BioEditor
              store={store}
              products={products}
              social={social}
              onSaved={() => void loadSocial()}
            />
          ) : null}
        </section>
        <section
          aria-label="What sold"
          className="rounded-2xl border border-neutral-200 bg-white p-5"
        >
          <h2 className="font-semibold text-neutral-900">What sold</h2>
          <p className="mb-4 text-sm text-neutral-600">
            Orders from your tracked links in the last 30 days.
          </p>
          {social?.links.length ? (
            <ul className="divide-y divide-neutral-100 text-sm">
              {social.links.map((l) => (
                <li key={l.campaign} className="flex items-center gap-3 py-2">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{l.campaign}</span>
                    <span className="text-xs text-neutral-600">{KIND[l.kind]}</span>
                  </span>
                  <span className="text-neutral-700 tabular-nums">
                    {l.orders} {l.orders === 1 ? 'order' : 'orders'}
                  </span>
                  <span className="w-24 text-end font-semibold tabular-nums">
                    {formatMoney(l.revenue, store.currency)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-neutral-600">
              Nothing yet. Share a caption’s link or your bio link, and orders from it appear here.
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
