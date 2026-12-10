import { z } from 'zod';

const csv = z.string().transform((v) =>
  v
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
);

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().default('0.0.0.0'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    ROOT_DOMAIN: z.string().min(1),
    /** Public storefront URL; `{host}` is the store hostname. Dev: `http://{host}:3000`. */
    STOREFRONT_URL_TEMPLATE: z.string().includes('{host}').default('https://{host}'),
    /** Custom domains (Phase 4): server IPv4(s) merchants point their A record at. */
    CUSTOM_DOMAIN_IPS: csv.default(['203.0.113.10']),
    /** Custom domains: CNAME target for www/shop subdomains; default `stores.<ROOT_DOMAIN>`. */
    CUSTOM_DOMAIN_CNAME: z.string().optional(),
    DATABASE_URL: z.string().min(1),
    REDIS_URL: z.string().optional(),
    SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
    SSO_SHARED_SECRET: z.string().optional(),
    SSO_JWT_PUBLIC_KEY: z.string().optional(),
    SSO_ISSUER: z.string().optional(),
    SSO_AUDIENCE: z.string().optional(),
    /** Browser origins allowed to call the API with cookies (the dashboard). */
    CORS_ORIGINS: csv.default(['http://localhost:3000']),
    GETORIO_CLIENT: z.enum(['mock', 'http']).optional(),
    GETORIO_API_BASE_URL: z.string().optional(),
    GETORIO_API_KEY: z.string().optional(),
    GETORIO_WEBHOOK_SECRET: z.string().min(16).optional(),
    /** Link to an order inside Getorio, `{id}` = Getorio order id. */
    GETORIO_ORDER_URL_TEMPLATE: z.string().includes('{id}').optional(),
    S3_ENDPOINT: z.url().optional(),
    S3_BUCKET: z.string().optional(),
    S3_ACCESS_KEY: z.string().optional(),
    S3_SECRET_KEY: z.string().optional(),
    S3_REGION: z.string().optional(),
    /** Customer emails: SMTP URL (e.g. smtp://user:pass@host:587). Unset = log only. */
    SMTP_URL: z.string().optional(),
    MAIL_FROM: z.string().default('Microstore <no-reply@getorio.com>'),
    /** Optional SMS/WhatsApp hook (FR-5.8), disabled when unset. */
    MESSAGE_WEBHOOK_URL: z.url().optional(),
    MESSAGE_WEBHOOK_TOKEN: z.string().optional(),
    /** Cloudflare Turnstile on checkout; enabled when set (web needs TURNSTILE_SITE_KEY). */
    TURNSTILE_SECRET: z.string().optional(),
    SENTRY_DSN: z.string().optional(),
    /** Enables GET /metrics (Prometheus) for requests with `Authorization: Bearer <token>`. */
    METRICS_TOKEN: z.string().min(16).optional(),
    ANTHROPIC_API_KEY: z.string().optional(),
    /** Model for the command box (FR-7.8). */
    ANTHROPIC_MODEL: z.string().default('claude-opus-5-5'),
    OPENROUTER_API_KEY: z.string().optional(),
    /** OpenRouter model for the command box; must support structured outputs. */
    OPENROUTER_MODEL: z.string().default('z-ai/glm-5.3-flash'),
    /** `anthropic` (default), `openrouter`, or `stub` (deterministic, for demos without a key). */
    COMMAND_LLM: z.enum(['anthropic', 'openrouter', 'stub']).default('anthropic'),
    COMMANDS_PER_STORE_PER_DAY: z.coerce.number().int().min(0).max(10_000).default(30),
    /** apps/web revalidation endpoint, e.g. http://localhost:3000/api/revalidate */
    WEB_REVALIDATE_URL: z.url().optional(),
    REVALIDATE_SECRET: z.string().min(16).optional(),
    /** Proxies whose X-Forwarded-For is trusted (comma-separated IPs/CIDRs, or "true"). */
    TRUST_PROXY: z.string().optional(),
    /** Redis key prefix for BullMQ queues (separate per environment when they share a Redis). */
    QUEUE_PREFIX: z
      .string()
      .regex(/^[a-z0-9-]{1,40}$/)
      .default('microstore'),
    /** Secure-only session cookies outside production too (a staging server behind HTTPS). */
    SECURE_COOKIES: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    /** Run the background workers inside the API process (dev). In production run `worker.js` separately. */
    RUN_WORKER_IN_PROCESS: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
  })
  .refine((e) => e.SSO_SHARED_SECRET || e.SSO_JWT_PUBLIC_KEY, {
    error: 'Set SSO_JWT_PUBLIC_KEY (RS256) or SSO_SHARED_SECRET (HS256)',
    path: ['SSO_SHARED_SECRET'],
  })
  .refine((e) => e.NODE_ENV !== 'production' || e.SSO_JWT_PUBLIC_KEY, {
    error: 'Production requires SSO_JWT_PUBLIC_KEY (RS256)',
    path: ['SSO_JWT_PUBLIC_KEY'],
  })
  .refine((e) => !e.SSO_SHARED_SECRET || e.SSO_SHARED_SECRET.length >= 32, {
    error: 'SSO_SHARED_SECRET must be at least 32 characters',
    path: ['SSO_SHARED_SECRET'],
  });

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  // `FOO=` in an env file means "not set", not "set to an empty string".
  const cleaned = Object.fromEntries(
    Object.entries(source).filter(([, v]) => v !== undefined && v.trim() !== ''),
  );
  const parsed = envSchema.safeParse(cleaned);
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((i) => `  ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment:\n${problems}`);
  }
  return parsed.data;
}
