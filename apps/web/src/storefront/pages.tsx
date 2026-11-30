import 'server-only';
import {
  PageHeader,
  ProductDetail,
  ProductList,
  Sections,
  SiteShell,
} from '@microstore/layouts/react';
import { contrastRatio, type Page } from '@microstore/site-schema';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense, type ReactNode } from 'react';
import { AccountApp } from '@/components/account/AccountApp';
import { ShopAssistant } from '@/components/assistant/ShopAssistant';
import { AddToCart } from '@/components/cart/AddToCart';
import { Carousels } from '@/components/Carousels';
import { SaleBar, SaleCountdown } from '@/components/sale/Countdown';
import { BoughtTogether } from '@/components/upsell/Upsell';
import { CartView } from '@/components/cart/CartView';
import { CheckoutForm } from '@/components/cart/CheckoutForm';
import { ConfirmOrder } from '@/components/cart/ConfirmOrder';
import { RecoverCart } from '@/components/cart/RecoverCart';
import { RefCatcher } from '@/components/cart/RefCatcher';
import { OrderConfirmation } from '@/components/cart/OrderConfirmation';
import { TrackOrderForm } from '@/components/cart/TrackOrderForm';
import { PreviewBridge } from '@/components/PreviewBridge';
import { ProductReviews } from '@/components/reviews/ProductReviews';
import { PreviewScrollKeeper } from '@/components/PreviewScrollKeeper';
import { VisitBeacon } from '@/components/VisitBeacon';
import { serverEnv, storefrontUrl } from '@/lib/env';
import { fontFamilyFor } from '@/lib/fonts';
import {
  getProduct,
  getProducts,
  getBio,
  getRecommendations,
  getReviews,
  type Mode,
  type StoreResponse,
} from './api';
import { buildContext, findPage, hrefBuilder, loadStore, PreviewBanner } from './context';
import { JsonLd } from './json-ld';

export interface StoreParams {
  host: string;
  token?: string;
}
export type Props<Extra = object> = { params: Promise<StoreParams & Extra> };

export function modeOf(params: StoreParams): Mode {
  // Preview segment: `<token>`, `<token>~<commandId>` or `<token>~<commandId>~<draftId>` (proxy.ts).
  const [preview, command, draft] = params.token ? decodeURIComponent(params.token).split('~') : [];
  return {
    host: decodeURIComponent(params.host).toLowerCase(),
    ...(preview ? { preview } : {}),
    ...(preview && command ? { command } : {}),
    ...(preview && draft ? { draft } : {}),
  };
}

// ---------------------------------------------------------------------------------------------
// Metadata (FR-4.3)

function buildMetadata(
  data: StoreResponse,
  mode: Mode,
  {
    title,
    description,
    path,
    image,
  }: { title: string; description: string; path: string; image?: string },
): Metadata {
  const url = storefrontUrl(data.store.hostname, path);
  const ogImage = image ?? (data.config.business.logoUrl || undefined);
  return {
    title,
    description: description || undefined,
    alternates: { canonical: url },
    openGraph: {
      title,
      description: description || undefined,
      url,
      siteName: data.store.name,
      type: 'website',
      ...(ogImage ? { images: [{ url: ogImage }] } : {}),
    },
    robots: mode.preview ? { index: false, follow: false } : undefined,
  };
}

function pageTitle(data: StoreResponse, page: Page | undefined, fallback: string) {
  return (
    page?.seo.title ||
    (page ? `${page.title} | ${data.store.name}` : `${fallback} | ${data.store.name}`)
  );
}

export async function homeMetadata({ params }: Props): Promise<Metadata> {
  const mode = modeOf(await params);
  const data = await loadStore(mode);
  const page = findPage(data.config, 'home');
  return buildMetadata(data, mode, {
    title: page?.seo.title || data.store.name,
    description: page?.seo.description || data.config.business.tagline,
    path: '/',
  });
}

export async function contentMetadata({ params }: Props<{ slug: string }>): Promise<Metadata> {
  const p = await params;
  const mode = modeOf(p);
  const data = await loadStore(mode);
  const page = contentPage(data, p.slug);
  return buildMetadata(data, mode, {
    title: pageTitle(data, page, page.title),
    description: page.seo.description,
    path: `/${page.slug}`,
  });
}

export async function productsMetadata({ params }: Props): Promise<Metadata> {
  const mode = modeOf(await params);
  const data = await loadStore(mode);
  const page = findPage(data.config, 'products');
  return buildMetadata(data, mode, {
    title: pageTitle(data, page, 'Products'),
    description: page?.seo.description ?? '',
    path: '/products',
  });
}

export async function productMetadata({ params }: Props<{ id: string }>): Promise<Metadata> {
  const p = await params;
  const mode = modeOf(p);
  const data = await loadStore(mode);
  const product = await getProduct(mode, decodeURIComponent(p.id));
  if (!product) notFound();
  return buildMetadata(data, mode, {
    title: `${product.name} | ${data.store.name}`,
    description: product.description.slice(0, 160),
    path: `/products/${encodeURIComponent(product.id)}`,
    image: absoluteImage(data, product.images[0]?.url),
  });
}

/** Social previews and JSON-LD need absolute image URLs; demo images are site-relative. */
function absoluteImage(data: StoreResponse, url: string | undefined) {
  return url?.startsWith('/') ? storefrontUrl(data.store.hostname, url) : url;
}

export function systemMetadata(title: string) {
  return async ({ params }: Props): Promise<Metadata> => {
    const mode = modeOf(await params);
    const data = await loadStore(mode);
    return { title: `${title} | ${data.store.name}`, robots: { index: false, follow: false } };
  };
}

// ---------------------------------------------------------------------------------------------
// Pages

async function Shell({
  mode,
  data,
  currentPath,
  page,
  children,
}: {
  mode: Mode;
  data: StoreResponse;
  currentPath: string;
  page?: Page;
  children: (ctx: Awaited<ReturnType<typeof buildContext>>) => ReactNode;
}) {
  const ctx = await buildContext(mode, data, { currentPath, page });
  return (
    <SiteShell
      ctx={ctx}
      fontFamily={fontFamilyFor(data.config.theme.fontFamily)}
      banner={
        <>
          <PreviewBanner mode={mode} />
          {data.sale ? (
            <SaleBar {...data.sale} productsHref={hrefBuilder(mode)('/products')} />
          ) : null}
        </>
      }
    >
      {children(ctx)}
      <Carousels />
      {mode.preview ? (
        <>
          <PreviewScrollKeeper />
          <PreviewBridge />
        </>
      ) : (
        <>
          <VisitBeacon />
          {data.store.settings.loyalty?.enabled ? <RefCatcher /> : null}
          {data.store.settings.assistant ? (
            <ShopAssistant
              storeName={data.config.business.name}
              raised={
                data.store.settings.whatsappButton && Boolean(data.config.business.contact.whatsapp)
              }
            />
          ) : null}
        </>
      )}
    </SiteShell>
  );
}

export async function HomePage({ params }: Props) {
  const mode = modeOf(await params);
  const data = await loadStore(mode);
  const page = findPage(data.config, 'home');
  const { business } = data.config;
  const url = storefrontUrl(data.store.hostname);
  return (
    <Shell mode={mode} data={data} currentPath="/" page={page}>
      {(ctx) => (
        <>
          <JsonLd
            data={{
              '@context': 'https://schema.org',
              '@type': 'Organization',
              name: business.name,
              url,
              ...(business.logoUrl ? { logo: business.logoUrl } : {}),
              ...(business.contact.phone ? { telephone: business.contact.phone } : {}),
              sameAs: Object.values(business.social).filter(Boolean),
            }}
          />
          <Sections ctx={ctx} sections={page?.sections ?? []} />
        </>
      )}
    </Shell>
  );
}

function contentPage(data: StoreResponse, slug: string): Page {
  const page = findPage(data.config, decodeURIComponent(slug));
  if (!page || page.template === 'home' || page.template === 'products') notFound();
  return page;
}

export async function ContentPage({ params }: Props<{ slug: string }>) {
  const p = await params;
  const mode = modeOf(p);
  const data = await loadStore(mode);
  const page = contentPage(data, p.slug);
  const startsWithTitle = page.sections.find((s) => s.visible)?.type === 'hero';
  return (
    <Shell mode={mode} data={data} currentPath={`/${page.slug}`} page={page}>
      {(ctx) => (
        <>
          {startsWithTitle ? null : <PageHeader ctx={ctx} title={page.title} />}
          <Sections ctx={ctx} sections={page.sections} />
        </>
      )}
    </Shell>
  );
}

const SORTS = [
  ['featured', 'Featured'],
  ['newest', 'Newest'],
  ['price-asc', 'Price: low to high'],
  ['price-desc', 'Price: high to low'],
  ['name', 'Name'],
] as const;
const PAGE_SIZE = 24;

export type ProductsProps = Props & {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function ProductsPage({ params, searchParams }: ProductsProps) {
  const mode = modeOf(await params);
  const sp = await searchParams;
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]?.[0] : sp[k]) as string | undefined;
  const search = one('q')?.slice(0, 100) ?? '';
  const category = one('category') ?? '';
  const sort = SORTS.some(([k]) => k === one('sort')) ? (one('sort') as string) : 'featured';
  const pageNo = Math.max(1, Math.min(1000, Number(one('page')) || 1));

  const data = await loadStore(mode);
  const page = findPage(data.config, 'products');
  const products = await getProducts(mode, {
    page: pageNo,
    pageSize: PAGE_SIZE,
    search,
    category,
    sort,
  });
  const pages = Math.max(1, Math.ceil(products.total / PAGE_SIZE));
  const href = hrefBuilder(mode);
  const qs = (overrides: Record<string, string | number>) => {
    const q = new URLSearchParams();
    const merged = { q: search, category, sort, page: pageNo, ...overrides };
    for (const [k, v] of Object.entries(merged))
      if (v && !(k === 'sort' && v === 'featured') && !(k === 'page' && v === 1))
        q.set(k, String(v));
    const s = q.toString();
    return href(`/products${s ? `?${s}` : ''}`);
  };
  const extraSections = (page?.sections ?? []).filter((s) => s.type !== 'productGrid');

  return (
    <Shell mode={mode} data={data} currentPath="/products" page={page}>
      {(ctx) => (
        <>
          <Sections ctx={ctx} sections={extraSections} />
          <PageHeader ctx={ctx} title={page?.title ?? 'Products'}>
            <p className="mt-2 text-[var(--ms-muted)]">
              {products.total === 1 ? '1 product' : `${products.total} products`}
              {search ? ` for “${search}”` : ''}
            </p>
          </PageHeader>
          <div className="mx-auto w-full max-w-6xl space-y-6 px-4 pb-16 pt-6 sm:px-6">
            <form
              action="/products"
              method="get"
              role="search"
              className="flex flex-col gap-3 sm:flex-row"
            >
              {mode.preview ? <input type="hidden" name="preview" value={mode.preview} /> : null}
              {category ? <input type="hidden" name="category" value={category} /> : null}
              <label className="flex-1">
                <span className="sr-only">Search products</span>
                <input
                  type="search"
                  name="q"
                  defaultValue={search}
                  placeholder="Search products"
                  className="h-11 w-full rounded-[var(--ms-radius)] border border-[var(--ms-border)] bg-transparent px-3"
                />
              </label>
              <label className="flex items-center gap-2 text-sm">
                <span className="shrink-0">Sort</span>
                <select
                  name="sort"
                  defaultValue={sort}
                  className="h-11 rounded-[var(--ms-radius)] border border-[var(--ms-border)] bg-transparent px-3"
                >
                  {SORTS.map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="submit"
                className="h-11 rounded-[var(--ms-btn-radius)] bg-[var(--ms-primary)] px-5 text-sm font-semibold text-[var(--ms-on-primary)]"
              >
                Apply
              </button>
            </form>
            {products.categories.length > 1 ? (
              <nav aria-label="Categories">
                <ul className="flex flex-wrap gap-2 text-sm">
                  {[{ id: '', name: 'All' }, ...products.categories].map((c) => (
                    <li key={c.id || 'all'}>
                      <Link
                        href={qs({ category: c.id, page: 1 })}
                        className={`inline-flex rounded-full border px-4 py-1.5 ${category === c.id ? 'border-[var(--ms-primary)] bg-[var(--ms-primary)] text-[var(--ms-on-primary)]' : 'border-[var(--ms-border)]'}`}
                        {...(category === c.id ? { 'aria-current': 'page' as const } : {})}
                      >
                        {c.name}
                      </Link>
                    </li>
                  ))}
                </ul>
              </nav>
            ) : null}
            {products.stale ? (
              <p className="text-sm text-[var(--ms-muted)]">
                Some prices and stock may be slightly out of date.
              </p>
            ) : null}
            {products.items.length ? (
              <ProductList ctx={ctx} products={products.items} priorityCount={4} headingLevel={2} />
            ) : (
              <p className="py-16 text-center text-[var(--ms-muted)]">No products found.</p>
            )}
            {pages > 1 ? (
              <nav
                aria-label="Pagination"
                className="flex items-center justify-center gap-4 pt-4 text-sm"
              >
                {pageNo > 1 ? (
                  <Link href={qs({ page: pageNo - 1 })} className="underline">
                    Previous
                  </Link>
                ) : (
                  <span />
                )}
                <span>
                  Page {pageNo} of {pages}
                </span>
                {pageNo < pages ? (
                  <Link href={qs({ page: pageNo + 1 })} className="underline">
                    Next
                  </Link>
                ) : (
                  <span />
                )}
              </nav>
            ) : null}
          </div>
        </>
      )}
    </Shell>
  );
}

export async function ProductPage({ params }: Props<{ id: string }>) {
  const p = await params;
  const mode = modeOf(p);
  const data = await loadStore(mode);
  const product = await getProduct(mode, decodeURIComponent(p.id));
  if (!product) notFound();
  // "You may also like": same category first, then featured products.
  const [sameCategory, featured, reviews, together] = await Promise.all([
    product.category
      ? getProducts(mode, { pageSize: 8, category: product.category.id })
      : Promise.resolve(null),
    getProducts(mode, { pageSize: 8, featured: true }),
    data.store.settings.reviews?.enabled === false
      ? Promise.resolve(null)
      : getReviews(mode, product.id),
    getRecommendations(mode, [product.id]),
  ]);
  const rated = reviews?.enabled && reviews.summary?.count ? reviews : null;
  const related = [...(sameCategory?.items ?? []), ...featured.items]
    .filter((x, i, all) => x.id !== product.id && all.findIndex((y) => y.id === x.id) === i)
    .slice(0, 4);
  const href = hrefBuilder(mode);
  const base = storefrontUrl(data.store.hostname);
  const url = storefrontUrl(data.store.hostname, `/products/${encodeURIComponent(product.id)}`);
  return (
    <Shell mode={mode} data={data} currentPath="/products">
      {(ctx) => (
        <>
          <JsonLd
            data={[
              {
                '@context': 'https://schema.org',
                '@type': 'Product',
                name: product.name,
                sku: product.sku,
                description: product.description,
                image: product.images.map((i) => absoluteImage(data, i.url)),
                url,
                offers: {
                  '@type': 'Offer',
                  price: product.price,
                  priceCurrency: product.currency,
                  availability: product.inStock
                    ? 'https://schema.org/InStock'
                    : 'https://schema.org/OutOfStock',
                  url,
                },
                ...(rated?.summary
                  ? {
                      aggregateRating: {
                        '@type': 'AggregateRating',
                        ratingValue: rated.summary.average,
                        reviewCount: rated.summary.count,
                        bestRating: 5,
                        worstRating: 1,
                      },
                      review: rated.items.slice(0, 5).map((r) => ({
                        '@type': 'Review',
                        reviewRating: { '@type': 'Rating', ratingValue: r.rating, bestRating: 5 },
                        author: { '@type': 'Person', name: r.authorName },
                        datePublished: r.createdAt.slice(0, 10),
                        ...(r.title ? { name: r.title } : {}),
                        reviewBody: r.body,
                      })),
                    }
                  : {}),
              },
              {
                '@context': 'https://schema.org',
                '@type': 'BreadcrumbList',
                itemListElement: [
                  { '@type': 'ListItem', position: 1, name: 'Home', item: base },
                  { '@type': 'ListItem', position: 2, name: 'Products', item: `${base}/products` },
                  { '@type': 'ListItem', position: 3, name: product.name, item: url },
                ],
              },
            ]}
          />
          <ProductDetail
            ctx={ctx}
            product={product}
            purchase={
              <>
                {product.sale ? <SaleCountdown {...product.sale} /> : null}
                <AddToCart product={product} cartHref={href('/cart')} />
                <BoughtTogether
                  product={product}
                  others={together}
                  productHref={href('/products/{id}')}
                />
              </>
            }
            reviews={
              reviews?.enabled ? (
                <ProductReviews
                  key={product.id}
                  productId={product.id}
                  storeName={data.config.business.name}
                  initial={reviews}
                />
              ) : undefined
            }
            related={related}
          />
        </>
      )}
    </Shell>
  );
}

export async function CartPage({ params }: Props) {
  const mode = modeOf(await params);
  const data = await loadStore(mode);
  const href = hrefBuilder(mode);
  return (
    <Shell mode={mode} data={data} currentPath="/cart">
      {(ctx) => (
        <>
          <PageHeader ctx={ctx} title="Your cart" />
          <div className="mx-auto w-full max-w-6xl px-4 pb-16 sm:px-6">
            <CartView
              rules={data.store.settings}
              currency={data.store.currency}
              checkoutHref={href('/checkout')}
              productsHref={href('/products')}
              productHref={href('/products/{id}')}
            />
          </div>
        </>
      )}
    </Shell>
  );
}

export async function CheckoutPage({ params }: Props) {
  const mode = modeOf(await params);
  const data = await loadStore(mode);
  const href = hrefBuilder(mode);
  return (
    <Shell mode={mode} data={data} currentPath="/checkout">
      {(ctx) => (
        <>
          <PageHeader ctx={ctx} title="Checkout" />
          <div className="mx-auto w-full max-w-6xl px-4 pb-16 sm:px-6">
            {mode.preview ? (
              <p className="py-10 text-center text-[var(--ms-muted)]">
                Checkout is disabled in preview. Publish the store to take orders.
              </p>
            ) : (
              <CheckoutForm
                rules={data.store.settings}
                currency={data.store.currency}
                orderHref={href('/order/{ref}')}
                cartHref={href('/cart')}
                accountHref={href('/account')}
                turnstileSiteKey={serverEnv.turnstileSiteKey}
                loyalty={data.store.settings.loyalty}
              />
            )}
          </div>
        </>
      )}
    </Shell>
  );
}

export async function AccountPage({ params }: Props) {
  const mode = modeOf(await params);
  const data = await loadStore(mode);
  const href = hrefBuilder(mode);
  return (
    <Shell mode={mode} data={data} currentPath="/account">
      {(ctx) => (
        <>
          <PageHeader ctx={ctx} title="My account" />
          <div className="mx-auto w-full max-w-6xl px-4 pb-16 sm:px-6">
            {mode.preview ? (
              <p className="py-10 text-center text-[var(--ms-muted)]">
                Customer accounts are not available in preview.
              </p>
            ) : (
              <Suspense>
                <AccountApp
                  storeName={data.store.name}
                  currency={data.store.currency}
                  homeHref={href('/products')}
                  trackHref={href('/track')}
                  loyalty={data.store.settings.loyalty?.enabled === true}
                />
              </Suspense>
            )}
          </div>
        </>
      )}
    </Shell>
  );
}

export async function TrackPage({ params }: Props) {
  const mode = modeOf(await params);
  const data = await loadStore(mode);
  return (
    <Shell mode={mode} data={data} currentPath="/track">
      {(ctx) => (
        <>
          <PageHeader ctx={ctx} title="Track your order" />
          <div className="mx-auto w-full max-w-6xl px-4 pb-16 sm:px-6">
            <TrackOrderForm />
          </div>
        </>
      )}
    </Shell>
  );
}

export async function OrderPage({ params }: Props<{ ref: string }>) {
  const p = await params;
  const mode = modeOf(p);
  const data = await loadStore(mode);
  const ref = decodeURIComponent(p.ref);
  if (!/^MS-[A-Z0-9]{4,12}$/.test(ref)) notFound();
  return (
    <Shell mode={mode} data={data} currentPath="/order">
      {() => (
        <div className="px-4">
          <OrderConfirmation
            orderRef={ref}
            homeHref={hrefBuilder(mode)('/')}
            trackHref={hrefBuilder(mode)(`/track?ref=${encodeURIComponent(ref)}`)}
          />
        </div>
      )}
    </Shell>
  );
}

/** Fake order shield: the link a merchant sends on WhatsApp to confirm a cash order. */
export async function ConfirmPage({ params }: Props<{ code: string }>) {
  const p = await params;
  const mode = modeOf(p);
  const data = await loadStore(mode);
  const token = decodeURIComponent(p.code);
  if (!/^[A-Za-z0-9_-]{20,48}$/.test(token)) notFound();
  return (
    <Shell mode={mode} data={data} currentPath="/confirm">
      {(ctx) => (
        <>
          <PageHeader ctx={ctx} title="Confirm your order" />
          <div className="mx-auto w-full max-w-6xl px-4 pt-6 pb-16 sm:px-6">
            <ConfirmOrder token={token} homeHref={hrefBuilder(mode)('/')} />
          </div>
        </>
      )}
    </Shell>
  );
}

/** Link in bio: a phone-sized page for Instagram and TikTok visitors. */
export async function LinksPage({ params }: Props) {
  const mode = modeOf(await params);
  const [data, bio] = await Promise.all([loadStore(mode), getBio(mode)]);
  const { business, theme } = data.config;
  const href = hrefBuilder(mode);
  const wa = business.contact.whatsapp.replace(/\D/g, '').replace(/^0/, '92');
  const money = (v: string) =>
    `Rs ${Number(v).toLocaleString('en-PK', { maximumFractionDigits: 0 })}`;
  const socials = (
    [
      ['Instagram', business.social.instagram],
      ['Facebook', business.social.facebook],
      ['TikTok', business.social.tiktok],
    ] as const
  ).filter(([, url]) => Boolean(url));
  // Merchant colours: pick readable text on the brand colour (WCAG AA).
  const onPrimary = contrastRatio(theme.primaryColor, '#ffffff') >= 4.5 ? '#ffffff' : '#111827';
  const button =
    'flex h-12 w-full items-center justify-center rounded-full text-sm font-semibold shadow-sm transition hover:opacity-90';
  return (
    <div
      className="min-h-dvh px-4 py-10"
      style={{
        background: `linear-gradient(180deg, color-mix(in srgb, ${theme.primaryColor} 16%, ${theme.backgroundColor}), ${theme.backgroundColor} 45%)`,
        color: theme.textColor,
        fontFamily: fontFamilyFor(theme.fontFamily),
      }}
    >
      <PreviewBanner mode={mode} />
      <main className="mx-auto w-full max-w-md space-y-6">
        <header className="text-center">
          {business.logoUrl ? (
            <img
              src={business.logoUrl}
              alt=""
              className="mx-auto h-20 w-20 rounded-full bg-white object-contain p-2 shadow-sm"
            />
          ) : (
            <span
              aria-hidden="true"
              className="mx-auto flex h-20 w-20 items-center justify-center rounded-full text-3xl font-bold shadow-sm"
              style={{ background: theme.primaryColor, color: onPrimary }}
            >
              {business.name.slice(0, 1).toUpperCase()}
            </span>
          )}
          <h1 className="mt-3 text-2xl font-bold">{business.name}</h1>
          <p className="mt-1 text-sm opacity-80">
            {bio.headline || business.tagline || 'Cash on delivery all over Pakistan'}
          </p>
        </header>
        <nav aria-label="Links" className="space-y-3">
          <Link
            href={href('/products')}
            className={button}
            style={{ background: theme.primaryColor, color: onPrimary }}
          >
            Shop all products
          </Link>
          {wa ? (
            <a
              href={`https://wa.me/${wa}`}
              className={button}
              style={{ background: '#15803d', color: '#fff' }}
            >
              Order on WhatsApp
            </a>
          ) : null}
          <Link
            href={href('/track')}
            className={`${button} bg-white text-neutral-900 ring-1 ring-black/10`}
          >
            Track your order
          </Link>
        </nav>
        {bio.products.length ? (
          <section aria-label="Popular products">
            <h2 className="mb-3 text-center text-sm font-semibold tracking-wide uppercase opacity-80">
              Popular right now
            </h2>
            <ul className="grid grid-cols-2 gap-3">
              {bio.products.map((p) => (
                <li key={p.id}>
                  <Link
                    href={href(`/products/${encodeURIComponent(p.id)}`)}
                    className="block overflow-hidden rounded-2xl bg-white text-neutral-900 shadow-sm ring-1 ring-black/5 transition hover:-translate-y-0.5"
                  >
                    {p.images[0] ? (
                      <img
                        src={p.images[0].url}
                        alt={p.images[0].alt || p.name}
                        className="aspect-square w-full object-cover"
                      />
                    ) : (
                      <span className="block aspect-square w-full bg-neutral-100" />
                    )}
                    <span className="block p-3">
                      <span className="line-clamp-2 text-sm font-medium">{p.name}</span>
                      <span className="mt-1 flex items-baseline gap-1.5">
                        <span className="font-semibold">{money(p.price)}</span>
                        {p.compareAtPrice && Number(p.compareAtPrice) > Number(p.price) ? (
                          <span className="text-xs text-neutral-600 line-through">
                            {money(p.compareAtPrice)}
                          </span>
                        ) : null}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {socials.length ? (
          <ul className="flex justify-center gap-4 text-sm font-medium">
            {socials.map(([name, url]) => (
              <li key={name}>
                <a href={url} className="underline underline-offset-4 opacity-80 hover:opacity-100">
                  {name}
                </a>
              </li>
            ))}
          </ul>
        ) : null}
        <p className="text-center text-xs opacity-70">
          <Link href={href('/')} className="underline underline-offset-4">
            Visit our website
          </Link>
        </p>
      </main>
      {mode.preview ? null : <VisitBeacon />}
    </div>
  );
}

/** Abandoned cart recovery: the link in the merchant's WhatsApp reminder. */
export async function RecoverPage({ params }: Props<{ code: string }>) {
  const p = await params;
  const mode = modeOf(p);
  const data = await loadStore(mode);
  const token = decodeURIComponent(p.code);
  if (!/^[A-Za-z0-9_-]{20,48}$/.test(token)) notFound();
  const href = hrefBuilder(mode);
  return (
    <Shell mode={mode} data={data} currentPath="/cart">
      {() => (
        <div className="px-4">
          <RecoverCart token={token} checkoutHref={href('/checkout')} homeHref={href('/')} />
        </div>
      )}
    </Shell>
  );
}
