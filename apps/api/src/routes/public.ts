import { migrateSiteConfig } from '@microstore/site-schema';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppDeps } from '../app';
import { PRODUCT_SORTS, toPublicProduct } from '../catalog/catalog-service';
import { AppError, notFound } from '../lib/errors';
import { PUBLIC_REVIEW_SORTS } from '../reviews/review-service';
import { withSale } from '../sales/sale-service';
import { FUNNEL_EVENTS, trafficSource } from '../stores/analytics';
import { idempotencyKeySchema } from '../orders/checkout-service';
import { verifyPreviewToken } from '../public/preview';
import { loadLivePreview } from '../stores/live-preview';
import { normalizeHost, resolveStoreByHost, type ResolvedStore } from '../public/tenant';
import { storeSettingsSchema } from '../stores/settings';

export const STORE_HOST_HEADER = 'x-store-host';
/** Customer session token, forwarded by the web app from its httpOnly cookie. */
export const CUSTOMER_TOKEN_HEADER = 'x-customer-token';
const tokenOf = (request: FastifyRequest) =>
  (request.headers[CUSTOMER_TOKEN_HEADER] as string | undefined) || undefined;

const previewQuery = z.object({
  preview: z.string().max(300).optional(),
  command: z.uuid().optional(),
  draft: z.uuid().optional(),
});

/**
 * Public storefront API (unauthenticated, rate limited). The store comes from `X-Store-Host`
 * (set by the Next.js server) or the Host header, resolved through the `domains` table.
 */
export async function publicRoutes(app: FastifyInstance, deps: AppDeps) {
  async function viewable(request: FastifyRequest, { allowPreview }: { allowPreview: boolean }) {
    const host = (request.headers[STORE_HOST_HEADER] as string | undefined) ?? request.headers.host;
    const resolved = await resolveStoreByHost(deps.db, host);
    if (!resolved) throw new AppError(404, 'store_not_found', 'Store not found');
    const { preview } = previewQuery.parse(request.query);
    const isPreview =
      allowPreview &&
      preview !== undefined &&
      verifyPreviewToken(deps.previewSecret, resolved.store.id, preview);
    if (!isPreview) assertPublic(resolved);
    return { ...resolved, isPreview };
  }

  /**
   * Cheap availability check used by the web proxy to answer unavailable stores with the right
   * status (FR-4.6: 404 unpublished / unknown, 503 suspended) and the store's name.
   */
  app.get(
    '/public/store-status',
    { config: { rateLimit: { max: 3000, timeWindow: '1 minute' } } },
    async (request) => {
      const host =
        (request.headers[STORE_HOST_HEADER] as string | undefined) ?? request.headers.host;
      const resolved = await resolveStoreByHost(deps.db, host);
      if (!resolved) return { status: 'not_found' as const };
      const { store } = resolved;
      const status =
        store.status === 'suspended'
          ? ('suspended' as const)
          : store.status === 'published' && store.publishedConfig !== null
            ? ('published' as const)
            : ('unpublished' as const);
      return { status, name: store.name };
    },
  );

  app.get(
    '/public/store',
    { config: { rateLimit: { max: 300, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const { store, primaryHostname, isPreview } = await viewable(request, { allowPreview: true });
      const settings = storeSettingsSchema.parse(store.settings);
      // In preview, a pending command-box suggestion can be shown before it is applied (FR-7.1).
      // Unsaved editor changes (live preview) win over a suggestion; both need a preview token.
      const { command, draft } = previewQuery.parse(request.query);
      const unsaved =
        isPreview && draft ? await loadLivePreview(deps.cache, store.id, draft) : null;
      const proposed =
        unsaved ??
        (isPreview && command
          ? await deps.commands.previewConfig(store.getorioTenantId, store.id, command)
          : null);
      const config =
        proposed ?? migrateSiteConfig(isPreview ? store.draftConfig : store.publishedConfig);
      reply.header('cache-control', isPreview ? 'no-store' : 'public, max-age=30');
      return {
        store: {
          name: store.name,
          hostname: primaryHostname,
          currency: store.currency,
          timezone: store.timezone,
          settings: {
            shippingFlatFee: settings.shippingFlatFee,
            freeShippingThreshold: settings.freeShippingThreshold,
            cityShippingRates: settings.cityShippingRates,
            whatsappButton: settings.whatsappButton,
            rtl: settings.rtl,
            reviews: { enabled: settings.reviews.enabled, buyersOnly: settings.reviews.buyersOnly },
            assistant: deps.assistant.available && settings.assistant.enabled,
            loyalty: {
              enabled: settings.loyalty.enabled,
              pointsPerHundred: settings.loyalty.pointsPerHundred,
              referralReward: settings.loyalty.referralReward,
            },
          },
        },
        config,
        preview: isPreview,
        /** Running flash sale for the countdown bar, or null. */
        sale: await deps.sales.banner(store.id),
      };
    },
  );

  // Link-in-bio page: the store's picks for social media visitors.
  app.get(
    '/public/bio',
    { config: { rateLimit: { max: 300, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const { store } = await viewable(request, { allowPreview: true });
      reply.header('cache-control', 'public, max-age=30');
      return deps.social.bio(store);
    },
  );

  const productsQuery = z.object({
    page: z.coerce.number().int().min(1).max(1000).default(1),
    pageSize: z.coerce.number().int().min(1).max(48).default(24),
    search: z.string().trim().max(100).optional(),
    category: z.string().max(64).optional(),
    featured: z.enum(['true', 'false']).optional(),
    sort: z.enum(PRODUCT_SORTS).default('featured'),
    preview: z.string().optional(),
  });

  app.get(
    '/public/products',
    { config: { rateLimit: { max: 300, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const { store } = await viewable(request, { allowPreview: true });
      const q = productsQuery.parse(request.query);
      const res = await deps.catalog.list(store.getorioTenantId, {
        page: q.page,
        pageSize: q.pageSize,
        search: q.search,
        categoryId: q.category,
        featured: q.featured === 'true',
        sort: q.sort,
      });
      reply.header('cache-control', 'public, max-age=30');
      const [ratings, sales] = await Promise.all([
        deps.reviews.ratings(
          store,
          res.items.map((p) => p.id),
        ),
        deps.sales.running(store.id),
      ]);
      return {
        ...res,
        items: res.items.map((p) => ({
          ...withSale(toPublicProduct(p), sales),
          rating: ratings.get(p.id) ?? null,
        })),
      };
    },
  );

  app.get(
    '/public/products/:id',
    { config: { rateLimit: { max: 300, timeWindow: '1 minute' } } },
    async (request) => {
      const { store } = await viewable(request, { allowPreview: true });
      const { id } = z.object({ id: z.string().min(1).max(64) }).parse(request.params);
      const product = await deps.catalog.find(store.getorioTenantId, id);
      if (!product) throw notFound('Product');
      const [ratings, sales] = await Promise.all([
        deps.reviews.ratings(store, [product.id]),
        deps.sales.running(store.id),
      ]);
      return {
        product: {
          ...withSale(toPublicProduct(product), sales),
          rating: ratings.get(product.id) ?? null,
        },
      };
    },
  );

  // ---- AI shopping assistant ----
  app.post(
    '/public/assistant',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const { store } = await viewable(request, { allowPreview: false });
      reply.header('cache-control', 'no-store');
      const [answer, sales] = await Promise.all([
        deps.assistant.chat(store, request.body),
        deps.sales.running(store.id),
      ]);
      return { ...answer, products: answer.products.map((p) => withSale(p, sales)) };
    },
  );

  // ---- Upsell: frequently bought together (product page and cart) ----
  app.get(
    '/public/recommendations',
    { config: { rateLimit: { max: 300, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const { store } = await viewable(request, { allowPreview: true });
      const q = z
        .object({
          ids: z
            .string()
            .max(1400)
            .transform((v) =>
              v
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean)
                .slice(0, 20),
            ),
          limit: z.coerce.number().int().min(1).max(8).default(4),
        })
        .parse(request.query);
      const [items, sales] = await Promise.all([
        deps.recommendations.together(store, q.ids, q.limit),
        deps.sales.running(store.id),
      ]);
      reply.header('cache-control', 'public, max-age=60');
      return { items: items.map((p) => withSale(p, sales)) };
    },
  );

  // ---- Product reviews ----
  app.get(
    '/public/products/:id/reviews',
    { config: { rateLimit: { max: 300, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const { store, isPreview } = await viewable(request, { allowPreview: true });
      const { id } = z.object({ id: z.string().min(1).max(64) }).parse(request.params);
      const q = z
        .object({
          page: z.coerce.number().int().min(1).max(500).default(1),
          pageSize: z.coerce.number().int().min(1).max(20).default(6),
          sort: z.enum(PUBLIC_REVIEW_SORTS).default('newest'),
        })
        .parse(request.query);
      reply.header('cache-control', isPreview ? 'no-store' : 'public, max-age=30');
      return deps.reviews.publicList(store, id, q);
    },
  );

  app.post(
    '/public/reviews',
    { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const { store } = await viewable(request, { allowPreview: false });
      reply.header('cache-control', 'no-store');
      return reply
        .status(201)
        .send(await deps.reviews.submit(store, request.body, tokenOf(request)));
    },
  );

  app.post(
    '/public/checkout',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const { store } = await viewable(request, { allowPreview: false });
      const key = idempotencyKeySchema.parse(request.headers['idempotency-key']);
      const { order, created } = await deps.checkout.placeOrder(
        store,
        request.body,
        key,
        request.ip,
        tokenOf(request),
      );
      return reply.status(created ? 201 : 200).send({ order });
    },
  );

  // Discount code "Apply" on the checkout page.
  app.post(
    '/public/discounts/quote',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const { store } = await viewable(request, { allowPreview: false });
      reply.header('cache-control', 'no-store');
      return deps.checkout.quote(store, request.body);
    },
  );

  // ---- Customer accounts (email or phone + password) ----
  const authLimit = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };
  const accountLimit = { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } };
  const signedIn = async (request: FastifyRequest) => {
    const { store } = await viewable(request, { allowPreview: false });
    return { store, customer: await deps.accounts.require(store, tokenOf(request)) };
  };

  app.post('/public/account/register', authLimit, async (request, reply) => {
    const { store } = await viewable(request, { allowPreview: false });
    reply.header('cache-control', 'no-store');
    return reply.status(201).send(await deps.accounts.register(store, request.body));
  });

  app.post('/public/account/login', authLimit, async (request, reply) => {
    const { store } = await viewable(request, { allowPreview: false });
    reply.header('cache-control', 'no-store');
    return deps.accounts.login(store, request.body);
  });

  app.post('/public/account/logout', accountLimit, async (request, reply) => {
    await deps.accounts.logout(tokenOf(request));
    return reply.status(204).send();
  });

  app.get('/public/account', accountLimit, async (request, reply) => {
    const { customer } = await signedIn(request);
    reply.header('cache-control', 'no-store');
    return { customer: await deps.accounts.me(customer.id) };
  });

  app.patch('/public/account', accountLimit, async (request) => {
    const { customer } = await signedIn(request);
    return { customer: await deps.accounts.updateProfile(customer, request.body) };
  });

  app.post('/public/account/password', authLimit, async (request, reply) => {
    const { customer } = await signedIn(request);
    await deps.accounts.changePassword(customer, request.body);
    return reply.status(204).send();
  });

  app.get('/public/account/orders', accountLimit, async (request, reply) => {
    const { customer } = await signedIn(request);
    const { page } = z
      .object({ page: z.coerce.number().int().min(1).max(1000).default(1) })
      .parse(request.query);
    reply.header('cache-control', 'no-store');
    return deps.accounts.orders(customer, page);
  });

  app.get('/public/account/loyalty', accountLimit, async (request, reply) => {
    const { store, customer } = await signedIn(request);
    reply.header('cache-control', 'no-store');
    return deps.loyalty.account(store, customer);
  });

  app.post('/public/account/loyalty/redeem', authLimit, async (request, reply) => {
    const { store, customer } = await signedIn(request);
    return reply.status(201).send(await deps.loyalty.redeem(store, customer, request.body));
  });

  app.post('/public/account/addresses', accountLimit, async (request, reply) => {
    const { customer } = await signedIn(request);
    return reply
      .status(201)
      .send({ customer: await deps.accounts.addAddress(customer, request.body) });
  });

  const addressParams = z.object({ aid: z.uuid() });
  app.patch('/public/account/addresses/:aid', accountLimit, async (request) => {
    const { customer } = await signedIn(request);
    const { aid } = addressParams.parse(request.params);
    return { customer: await deps.accounts.updateAddress(customer, aid, request.body) };
  });

  app.delete('/public/account/addresses/:aid', accountLimit, async (request) => {
    const { customer } = await signedIn(request);
    const { aid } = addressParams.parse(request.params);
    return { customer: await deps.accounts.removeAddress(customer, aid) };
  });

  // Phase 3 analytics beacon: counts a page view (and a visit for a new session). Nothing about
  // the visitor is stored; bots are ignored.
  app.post(
    '/public/visits',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const { store } = await viewable(request, { allowPreview: false });
      const body = z
        .object({
          newVisit: z.boolean().default(false),
          /** Heartbeat from an open tab: keeps the visitor "on the store now" without a page view. */
          ping: z.boolean().default(false),
          sid: z.string().max(64).optional(),
          path: z.string().max(200).optional(),
          /** A funnel step this session just reached (sent once per session). */
          event: z.enum(FUNNEL_EVENTS).optional(),
          /** Where the session came from (with the first page view). */
          source: z.string().max(20).optional(),
        })
        .parse(request.body ?? {});
      if (body.event) {
        if (!/bot|crawl|spider/i.test(request.headers['user-agent'] ?? 'bot'))
          await deps.analytics.recordEvent(store, body.event);
        return reply.status(204).send();
      }
      const human = body.ping
        ? !/bot|crawl|spider/i.test(request.headers['user-agent'] ?? 'bot')
        : await deps.analytics.recordPageView(store, {
            newVisit: body.newVisit,
            userAgent: request.headers['user-agent'],
          });
      if (human) await deps.live.touch(store.id, body);
      const source = trafficSource(body.source);
      if (human && body.newVisit && source) await deps.analytics.recordSourceVisit(store, source);
      return reply.status(204).send();
    },
  );

  // On-demand TLS (Caddy `ask`): a certificate is only issued for our subdomains and verified
  // custom domains, so nobody can make us request certificates for arbitrary hosts.
  app.get('/public/tls/ask', async (request, reply) => {
    const { domain } = z.object({ domain: z.string().max(253) }).parse(request.query);
    const host = normalizeHost(domain);
    const ok = host ? await deps.domains.allowsCertificate(host) : false;
    return reply.status(ok ? 200 : 404).send();
  });

  // Abandoned cart recovery: the checkout page saves the cart once a phone is typed.
  app.post(
    '/public/checkouts',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const { store } = await viewable(request, { allowPreview: false });
      reply.header('cache-control', 'no-store');
      return deps.abandoned.save(store, request.body);
    },
  );
  app.get(
    '/public/checkouts/:token',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const { store } = await viewable(request, { allowPreview: false });
      const { token } = z.object({ token: z.string().max(64) }).parse(request.params);
      reply.header('cache-control', 'no-store');
      return deps.abandoned.restore(store, token);
    },
  );

  // Fake order shield: the link the merchant sends on WhatsApp.
  const confirmLimit = { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } };
  app.get('/public/confirm/:token', confirmLimit, async (request, reply) => {
    const { store } = await viewable(request, { allowPreview: false });
    const { token } = z.object({ token: z.string().max(64) }).parse(request.params);
    reply.header('cache-control', 'no-store');
    return deps.shield.view(store, token);
  });
  app.post('/public/confirm/:token', confirmLimit, async (request, reply) => {
    const { store } = await viewable(request, { allowPreview: false });
    const { token } = z.object({ token: z.string().max(64) }).parse(request.params);
    reply.header('cache-control', 'no-store');
    return deps.shield.respond(store, token, request.body);
  });

  // FR-5.10: POST so the phone number never ends up in URLs or access logs.
  app.post(
    '/public/orders/track',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const { store } = await viewable(request, { allowPreview: false });
      reply.header('cache-control', 'no-store');
      return deps.tracking.track(store, request.body);
    },
  );
}

function assertPublic({ store }: ResolvedStore) {
  if (store.status === 'suspended') {
    throw new AppError(503, 'store_suspended', 'This store is temporarily unavailable', {
      name: store.name,
    });
  }
  if (store.status !== 'published' || store.publishedConfig === null) {
    throw new AppError(404, 'store_unavailable', 'This store is not available', {
      name: store.name,
    });
  }
}
