import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { devLoginEnabled, isLocalHost, signDemoSsoToken, stagingLogin } from '../src/lib/dev-login';

describe('dev demo login', () => {
  it('is off unless explicitly enabled with a shared secret', () => {
    expect(devLoginEnabled({})).toBe(false);
    expect(devLoginEnabled({ DEV_DEMO_LOGIN: 'true' })).toBe(false);
    expect(devLoginEnabled({ DEV_DEMO_LOGIN: '1', SSO_SHARED_SECRET: 's' })).toBe(false);
    expect(devLoginEnabled({ DEV_DEMO_LOGIN: 'true', SSO_SHARED_SECRET: 's' })).toBe(true);
  });

  it('only answers on local hosts', () => {
    for (const h of ['localhost', 'localhost:3001', '127.0.0.1:3000', 'app.microstore.localhost'])
      expect(isLocalHost(h), h).toBe(true);
    for (const h of ['app.getorio.com', 'localhost.evil.com', 'evil.com:3001', null])
      expect(isLocalHost(h), String(h)).toBe(false);
  });

  it('signs a short-lived HS256 token with the demo claims', () => {
    const now = Date.UTC(2026, 10, 17, 10, 0, 0);
    const token = signDemoSsoToken('admin', 'secret-0123456789', now);
    const [h, p, sig] = token.split('.') as [string, string, string];
    expect(createHmac('sha256', 'secret-0123456789').update(`${h}.${p}`).digest('base64url')).toBe(
      sig,
    );
    const payload = JSON.parse(Buffer.from(p, 'base64url').toString());
    expect(payload).toMatchObject({
      getorioTenantId: 'getorio-ops',
      getorioUserId: 'ops-1',
      role: 'platform_admin',
      iat: now / 1000,
      exp: now / 1000 + 60,
    });
    expect(payload.jti).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('staging login link', () => {
  const KEY = 'k'.repeat(32);
  const env = { STAGING_LOGIN_KEY: KEY, SSO_SHARED_SECRET: 'secret-0123456789' };
  const url = (q: string) => new URL(`https://app.example.test/api/staging-login?${q}`);

  it('is off without a long key and the shared secret, and hides a wrong key', () => {
    expect(stagingLogin(url(`key=${KEY}`), {}).status).toBe(404);
    expect(stagingLogin(url('key=short'), { ...env, STAGING_LOGIN_KEY: 'short' }).status).toBe(404);
    expect(stagingLogin(url(`key=${KEY}`), { STAGING_LOGIN_KEY: KEY }).status).toBe(404);
    expect(stagingLogin(url('key=wrong'), env).status).toBe(404);
    expect(stagingLogin(url(''), env).status).toBe(404);
  });

  it('signs the demo merchant by default and any valid account on request', () => {
    const now = Date.UTC(2026, 11, 11, 10, 0, 0);
    const demo = stagingLogin(url(`key=${KEY}`), env, now);
    expect(demo).toMatchObject({
      status: 200,
      claims: { getorioTenantId: 'tenant-demo', getorioUserId: 'demo-owner', role: 'owner' },
    });
    const custom = stagingLogin(url(`key=${KEY}&tenant=shop-ali&user=ali&role=staff`), env, now);
    if (custom.status !== 200) throw new Error('expected a token');
    const [h, p, sig] = custom.token.split('.') as [string, string, string];
    expect(
      createHmac('sha256', env.SSO_SHARED_SECRET).update(`${h}.${p}`).digest('base64url'),
    ).toBe(sig);
    expect(JSON.parse(Buffer.from(p, 'base64url').toString())).toMatchObject({
      getorioTenantId: 'shop-ali',
      getorioUserId: 'ali',
      role: 'staff',
      exp: now / 1000 + 60,
    });
  });

  it('rejects odd account names and roles', () => {
    expect(stagingLogin(url(`key=${KEY}&tenant=a b`), env).status).toBe(400);
    expect(stagingLogin(url(`key=${KEY}&user=${'x'.repeat(65)}`), env).status).toBe(400);
    expect(stagingLogin(url(`key=${KEY}&role=root`), env).status).toBe(400);
  });
});
