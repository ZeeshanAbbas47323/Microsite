import type { Queue } from 'bullmq';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import type { GetorioClient } from '@microstore/getorio-client';
import Fastify, { type FastifyServerOptions } from 'fastify';
import type { Redis } from 'ioredis';
import { authPlugin } from './auth/plugin';
import type { SessionManager } from './auth/sessions';
import type { AuthProvider } from './auth/sso';
import type { AssetService } from './assets/asset-service';
import type { CatalogService } from './catalog/catalog-service';
import type { MerchantProductService } from './catalog/merchant-products';
import type { CommandService } from './commands/command-service';
import type { Db } from './db';
import type { KeyValueCache } from './lib/cache';
import { errorHandler } from './lib/errors';
import { registerMetrics, type Metrics } from './lib/observability';
import { randomToken } from './lib/ids';
import { adminRoutes } from './routes/admin';
import { assetRoutes } from './routes/assets';
import { authRoutes } from './routes/auth';
import { commandRoutes } from './routes/commands';
import { healthRoutes } from './routes/health';
import { merchantCommerceRoutes } from './routes/merchant-commerce';
import { publicRoutes } from './routes/public';
import { storeRoutes } from './routes/stores';
import { webhookRoutes } from './routes/webhooks';
import type { CustomerAccountService } from './customers/customer-accounts';
import type { CustomerService } from './customers/customer-service';
import type { DiscountService } from './discounts/discount-service';
import { customerRoutes } from './routes/customers';
import { reviewRoutes } from './routes/reviews';
import type { ReviewService } from './reviews/review-service';
import type { LiveService } from './stores/live';
import type { AssistantService } from './assistant/assistant-service';
import type { OrderShieldService } from './orders/order-shield';
import type { AbandonedCheckoutService } from './orders/abandoned';
import type { SaleService } from './sales/sale-service';
import type { RecommendationService } from './catalog/recommendations';
import type { LoyaltyService } from './loyalty/loyalty-service';
import type { CheckoutService } from './orders/checkout-service';
import type { OrderTrackingService } from './orders/order-tracking';
import type { AnalyticsService } from './stores/analytics';
import type { CoachService } from './stores/coach';
import type { CampaignService } from './marketing/campaign-service';
import type { SocialService } from './marketing/social-service';
import type { DomainService } from './stores/domains';
import type { MagicStoreService } from './stores/magic';
import type { MerchantOrderService } from './orders/merchant-orders';
import type { SiteRevalidator, StoreService } from './stores/store-service';

export interface AppDeps {
  db: Db;
  redis?: Redis;
  sessions: SessionManager;
  authProvider: AuthProvider;
  getorio: GetorioClient;
  stores: StoreService;
  cache: KeyValueCache;
  catalog: CatalogService;
  merchantProducts: MerchantProductService;
  merchantOrders: MerchantOrderService;
  checkout: CheckoutService;
  tracking: OrderTrackingService;
  analytics: AnalyticsService;
  domains: DomainService;
  accounts: CustomerAccountService;
  customers: CustomerService;
  discounts: DiscountService;
  reviews: ReviewService;
  live: LiveService;
  assistant: AssistantService;
  coach: CoachService;
  campaigns: CampaignService;
  social: SocialService;
  shield: OrderShieldService;
  abandoned: AbandonedCheckoutService;
  sales: SaleService;
  recommendations: RecommendationService;
  loyalty: LoyaltyService;
  magic: MagicStoreService;
  commands: CommandService;
  revalidator: SiteRevalidator;
  /** Image uploads; routes answer 503 when object storage is not configured. */
  assets?: AssetService;
  /** Signs draft preview links. */
  previewSecret: string;
  /** GETORIO_WEBHOOK_SECRET; the webhook route answers 503 without it. */
  webhookSecret?: string;
  corsOrigins: string[];
  secureCookies: boolean;
  metrics?: Metrics;
  /** BullMQ queues shown to platform admins. */
  adminQueues?: Queue[];
  /** Bearer token for `/metrics`; the endpoint is hidden without it. */
  metricsToken?: string;
}

export const API_PREFIX = '/api/v1';

export async function buildApp(deps: AppDeps, options: FastifyServerOptions = {}) {
  const app = Fastify({
    genReqId: () => randomToken(12),
    requestIdHeader: false,
    bodyLimit: 1024 * 1024,
    ...options,
    logger: options.logger ?? false,
  });

  app.setErrorHandler(errorHandler);

  // Same strict JSON parsing as Fastify's default (rejects __proto__/constructor poisoning), but an
  // empty body is accepted as "no body": many clients send the JSON content type on bodiless POSTs.
  const strictJson = app.getDefaultJsonParser('error', 'error');
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) =>
    body === '' ? done(null, undefined) : strictJson(request, body as string, done),
  );
  app.setNotFoundHandler((_request, reply) =>
    reply.status(404).send({ error: { code: 'not_found', message: 'Route not found' } }),
  );

  await app.register(helmet, { contentSecurityPolicy: { directives: { defaultSrc: ["'none'"] } } });
  await app.register(cors, {
    origin: deps.corsOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['content-type', 'x-csrf-token', 'idempotency-key'],
  });
  await app.register(cookie);
  await app.register(multipart, { limits: { files: 1, fields: 5, parts: 6 } });
  await app.register(rateLimit, {
    global: false,
    ...(deps.redis ? { redis: deps.redis, nameSpace: 'ms:rl:' } : {}),
  });
  await app.register(authPlugin, { sessions: deps.sessions, secureCookies: deps.secureCookies });

  if (deps.metrics) registerMetrics(app, deps.metrics, deps.metricsToken);
  await app.register(async (api) => healthRoutes(api, deps));
  await app.register(
    async (api) => {
      await authRoutes(api, deps);
      await storeRoutes(api, deps);
      await api.register(async (scope) => merchantCommerceRoutes(scope, deps));
      await api.register(async (scope) => customerRoutes(scope, deps));
      await api.register(async (scope) => reviewRoutes(scope, deps));
      await api.register(async (scope) => publicRoutes(scope, deps));
      await api.register(async (scope) => webhookRoutes(scope, deps));
      await api.register(async (scope) => assetRoutes(scope, deps));
      await api.register(async (scope) => adminRoutes(scope, deps));
      await api.register(async (scope) => commandRoutes(scope, deps));
    },
    { prefix: API_PREFIX },
  );

  return app;
}
