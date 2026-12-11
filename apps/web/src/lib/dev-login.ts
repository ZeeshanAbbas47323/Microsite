import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

/**
 * Local development only: one-click sign-in as a demo account, so nobody has to run
 * `dev:sso-link` by hand. Needs `DEV_DEMO_LOGIN=true` and the HS256 `SSO_SHARED_SECRET`
 * (production uses RS256 and the API refuses HS256 there), and only answers on localhost hosts.
 */
export const DEMO_ACCOUNTS = {
  merchant: { getorioTenantId: 'tenant-demo', getorioUserId: 'demo-owner', role: 'owner' },
  admin: { getorioTenantId: 'getorio-ops', getorioUserId: 'ops-1', role: 'platform_admin' },
} as const;
export type DemoAccount = keyof typeof DEMO_ACCOUNTS;

export function devLoginEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.DEV_DEMO_LOGIN === 'true' && Boolean(env.SSO_SHARED_SECRET);
}

/** `localhost`, `127.0.0.1` or any `*.localhost` name, with or without a port. */
export function isLocalHost(host: string | null): boolean {
  const name = (host ?? '').toLowerCase().replace(/:\d+$/, '');
  return name === 'localhost' || name === '127.0.0.1' || name.endsWith('.localhost');
}

const b64url = (value: string | Buffer) => Buffer.from(value).toString('base64url');

export interface SsoClaims {
  getorioTenantId: string;
  getorioUserId: string;
  role: 'owner' | 'staff' | 'platform_admin';
}

/** HS256 SSO token in the same shape Getorio issues (60 s, single use). */
export function signSsoToken(claims: SsoClaims, secret: string, now = Date.now()): string {
  const iat = Math.floor(now / 1000);
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = b64url(
    JSON.stringify({
      getorioTenantId: claims.getorioTenantId,
      getorioUserId: claims.getorioUserId,
      role: claims.role,
      jti: randomUUID(),
      iat,
      exp: iat + 60,
      ...(process.env.SSO_ISSUER ? { iss: process.env.SSO_ISSUER } : {}),
      ...(process.env.SSO_AUDIENCE ? { aud: process.env.SSO_AUDIENCE } : {}),
    }),
  );
  const signature = createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${signature}`;
}

/** HS256 SSO token for one of the demo accounts. */
export function signDemoSsoToken(account: DemoAccount, secret: string, now = Date.now()): string {
  return signSsoToken(DEMO_ACCOUNTS[account], secret, now);
}

const ROLES = new Set<SsoClaims['role']>(['owner', 'staff', 'platform_admin']);
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const sha256 = (v: string) => createHash('sha256').update(v).digest();

/**
 * Staging only: `GET /api/staging-login?key=...` answers with a fresh sign-in link, so the team can
 * sign in on a staging server without shell access until Getorio SSO is connected. Off unless
 * STAGING_LOGIN_KEY (24+ characters) and the HS256 SSO_SHARED_SECRET are set; a wrong key looks
 * exactly like the feature being off. Production uses RS256 and the API rejects these tokens.
 */
export function stagingLogin(
  url: URL,
  env: Record<string, string | undefined> = process.env,
  now = Date.now(),
): { status: 404 | 400; error: string } | { status: 200; claims: SsoClaims; token: string } {
  const expected = env.STAGING_LOGIN_KEY ?? '';
  const secret = env.SSO_SHARED_SECRET ?? '';
  const given = url.searchParams.get('key') ?? '';
  if (expected.length < 24 || !secret || !timingSafeEqual(sha256(given), sha256(expected)))
    return { status: 404, error: 'Not found' };

  const claims: SsoClaims = {
    getorioTenantId: url.searchParams.get('tenant') || DEMO_ACCOUNTS.merchant.getorioTenantId,
    getorioUserId: url.searchParams.get('user') || DEMO_ACCOUNTS.merchant.getorioUserId,
    role: (url.searchParams.get('role') || 'owner') as SsoClaims['role'],
  };
  if (!ID_PATTERN.test(claims.getorioTenantId) || !ID_PATTERN.test(claims.getorioUserId))
    return { status: 400, error: 'tenant and user: letters, numbers, - and _ only' };
  if (!ROLES.has(claims.role))
    return { status: 400, error: 'role must be owner, staff or platform_admin' };
  return { status: 200, claims, token: signSsoToken(claims, secret, now) };
}
