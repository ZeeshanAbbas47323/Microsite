import { createGetorioClient, type GetorioClient } from '@microstore/getorio-client';
import { Redis } from 'ioredis';
import type { AppDeps } from './app';
import { RedisSessionStore, SessionManager } from './auth/sessions';
import { JwtSsoProvider } from './auth/sso';
import { CatalogService } from './catalog/catalog-service';
import { MerchantProductService } from './catalog/merchant-products';
import { AssetService } from './assets/asset-service';
import { S3Storage } from './assets/storage';
import { CommandService } from './commands/command-service';
import { AnthropicCommandLlm, OpenRouterCommandLlm, type CommandLlm } from './commands/llm';
import { StubCommandLlm } from './commands/stub-llm';
import { createDb } from './db';
import { captureError, Metrics } from './lib/observability';
import type { Env } from './env';
import { RedisCache } from './lib/cache';
import { OrderNotifier } from './notifications/order-notifier';
import { BullNotificationQueue } from './notifications/queue';
import { ConsoleEmailSender, SmtpEmailSender, WebhookMessageSender } from './notifications/senders';
import { TurnstileVerifier } from './orders/captcha';
import { CheckoutService } from './orders/checkout-service';
import { OrderTrackingService } from './orders/order-tracking';
import { AnalyticsService } from './stores/analytics';
import { CoachService } from './stores/coach';
import { CampaignService } from './marketing/campaign-service';
import { SocialService } from './marketing/social-service';
import { MagicStoreService } from './stores/magic';
import { MerchantOrderService } from './orders/merchant-orders';
import { BullOrderSyncQueue, OrderSyncService, type Alert } from './orders/order-sync';
import { ReviewService } from './reviews/review-service';
import { LiveService } from './stores/live';
import { AssistantService } from './assistant/assistant-service';
import { OrderShieldService } from './orders/order-shield';
import { AbandonedCheckoutService } from './orders/abandoned';
import { SaleService } from './sales/sale-service';
import { RecommendationService } from './catalog/recommendations';
import { LoyaltyService } from './loyalty/loyalty-service';
import { HttpSiteRevalidator } from './stores/http-revalidator';
import { createDnsLookup, DomainService } from './stores/domains';
import { CustomerAccountService } from './customers/customer-accounts';
import { CustomerService } from './customers/customer-service';
import { DiscountService } from './discounts/discount-service';
import { noopRevalidator, StoreService } from './stores/store-service';

/** Wires production dependencies from the environment. Shared by the API server and the worker. */
export type Logger = (msg: string, meta?: Record<string, unknown>) => void;

export function createContainer(
  env: Env,
  alert: Alert,
  onRevalidateError: (error: unknown) => void = () => {},
  info: Logger = () => {},
) {
  if (!env.REDIS_URL) {
    if (env.NODE_ENV === 'production') throw new Error('REDIS_URL is required in production');
    throw new Error(
      'REDIS_URL is required (sessions, cache and the order-sync queue). Start it with docker compose.',
    );
  }
  const db = createDb(env.DATABASE_URL);
  const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
  const queueConnection = { url: env.REDIS_URL, maxRetriesPerRequest: null };
  const getorio: GetorioClient = createGetorioClient(env);
  const cache = new RedisCache(redis);
  const revalidator =
    env.WEB_REVALIDATE_URL && env.REVALIDATE_SECRET
      ? new HttpSiteRevalidator(env.WEB_REVALIDATE_URL, env.REVALIDATE_SECRET, onRevalidateError)
      : noopRevalidator;
  const stores = new StoreService(db, {
    rootDomain: env.ROOT_DOMAIN,
    storefrontUrlTemplate: env.STOREFRONT_URL_TEMPLATE,
    revalidator,
  });
  const catalog = new CatalogService(getorio, cache);
  const queue = new BullOrderSyncQueue(queueConnection, { prefix: env.QUEUE_PREFIX });
  const metrics = new Metrics(() =>
    queue.queue.getJobCounts('waiting', 'active', 'delayed', 'failed'),
  );
  const alertAndReport: Alert = (message, meta) => {
    alert(message, meta);
    captureError(new Error(message), meta);
  };
  const orderSync = new OrderSyncService(db, getorio, alertAndReport, undefined, (outcome) =>
    metrics.orderSync.inc({ outcome }),
  );
  const notifier = new OrderNotifier(
    db,
    env.SMTP_URL ? new SmtpEmailSender(env.SMTP_URL, env.MAIL_FROM) : new ConsoleEmailSender(info),
    env.MESSAGE_WEBHOOK_URL
      ? new WebhookMessageSender(env.MESSAGE_WEBHOOK_URL, env.MESSAGE_WEBHOOK_TOKEN ?? '')
      : null,
    info,
  );
  const notifications = new BullNotificationQueue(queueConnection, { prefix: env.QUEUE_PREFIX });
  // The command box needs a key for the chosen provider; without one it reports itself unavailable.
  const commandLlm: CommandLlm | null =
    env.COMMAND_LLM === 'stub'
      ? new StubCommandLlm()
      : env.COMMAND_LLM === 'openrouter'
        ? env.OPENROUTER_API_KEY
          ? new OpenRouterCommandLlm({
              model: env.OPENROUTER_MODEL,
              apiKey: env.OPENROUTER_API_KEY,
            })
          : null
        : env.ANTHROPIC_API_KEY
          ? new AnthropicCommandLlm({ model: env.ANTHROPIC_MODEL, apiKey: env.ANTHROPIC_API_KEY })
          : null;
  const commands = new CommandService(db, stores, commandLlm, {
    dailyLimit: env.COMMANDS_PER_STORE_PER_DAY,
  });
  const assets =
    env.S3_BUCKET && env.S3_ACCESS_KEY && env.S3_SECRET_KEY
      ? new AssetService(
          db,
          new S3Storage({
            endpoint: env.S3_ENDPOINT,
            bucket: env.S3_BUCKET,
            accessKeyId: env.S3_ACCESS_KEY,
            secretAccessKey: env.S3_SECRET_KEY,
            region: env.S3_REGION,
          }),
          stores,
        )
      : undefined;

  const accounts = new CustomerAccountService(db, cache);
  const loyalty = new LoyaltyService(db, stores);
  const reviews = new ReviewService(db, stores, catalog, accounts, revalidator);
  const live = new LiveService(db, stores, catalog, redis);
  const analytics = new AnalyticsService(db, stores);
  const deps: AppDeps = {
    accounts,
    customers: new CustomerService(db, stores),
    discounts: new DiscountService(db, stores),
    reviews,
    live,
    assistant: new AssistantService(catalog, commandLlm, cache),
    shield: new OrderShieldService(db, stores, queue, loyalty),
    loyalty,
    abandoned: new AbandonedCheckoutService(db, stores, catalog),
    sales: new SaleService(db, stores, revalidator),
    recommendations: new RecommendationService(db, catalog),
    db,
    redis,
    sessions: new SessionManager(new RedisSessionStore(redis, env.SESSION_SECRET)),
    authProvider: new JwtSsoProvider({
      publicKeyPem: env.SSO_JWT_PUBLIC_KEY,
      sharedSecret: env.SSO_SHARED_SECRET,
      issuer: env.SSO_ISSUER,
      audience: env.SSO_AUDIENCE,
    }),
    getorio,
    stores,
    cache,
    catalog,
    merchantProducts: new MerchantProductService(db, getorio, stores, catalog, revalidator),
    merchantOrders: new MerchantOrderService(
      db,
      stores,
      orderSync,
      queue,
      env.GETORIO_ORDER_URL_TEMPLATE,
    ),
    tracking: new OrderTrackingService(db, getorio, cache),
    analytics,
    coach: new CoachService(db, stores, analytics, catalog, commandLlm, cache),
    campaigns: new CampaignService(db, stores, catalog, commandLlm),
    social: new SocialService(db, stores, catalog, commandLlm, cache),
    domains: new DomainService(db, stores, createDnsLookup(), revalidator, {
      rootDomain: env.ROOT_DOMAIN,
      targetIps: env.CUSTOM_DOMAIN_IPS,
      cnameTarget: env.CUSTOM_DOMAIN_CNAME ?? `stores.${env.ROOT_DOMAIN}`,
      storefrontUrlTemplate: env.STOREFRONT_URL_TEMPLATE,
    }),
    magic: new MagicStoreService(stores, commandLlm, cache),
    checkout: new CheckoutService(db, catalog, queue, {
      notifications,
      accounts,
      loyalty,
      onOrderPlaced: () => metrics.ordersPlaced.inc(),
      ...(env.TURNSTILE_SECRET ? { captcha: new TurnstileVerifier(env.TURNSTILE_SECRET) } : {}),
    }),
    revalidator,
    commands,
    assets,
    previewSecret: env.SESSION_SECRET,
    webhookSecret: env.GETORIO_WEBHOOK_SECRET,
    metrics,
    metricsToken: env.METRICS_TOKEN,
    adminQueues: [queue.queue, notifications.queue],
    corsOrigins: env.CORS_ORIGINS,
    secureCookies: env.NODE_ENV === 'production' || env.SECURE_COOKIES,
  };

  return {
    deps,
    queue,
    queueConnection,
    queuePrefix: env.QUEUE_PREFIX,
    orderSync,
    notifier,
    metrics,
    async close() {
      await queue.close();
      await notifications.close();
      await db.$disconnect();
      redis.disconnect();
    },
  };
}
