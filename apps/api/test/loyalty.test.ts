import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, login, publishedStore, resetDb, type Login } from './helpers';

let ctx: Awaited<ReturnType<typeof createTestApp>>;
let owner: Login;
let storeId: string;
let host: string;

beforeEach(async () => {
  await resetDb();
  ctx = await createTestApp();
  const s = await publishedStore(ctx);
  owner = s.auth;
  storeId = s.store.id;
  host = s.host;
});
afterAll(async () => ctx?.app.close());

let seq = 0;
const pub = (method: 'GET' | 'POST', path: string, payload?: object, token?: string) =>
  ctx.app.inject({
    method,
    url: `/api/v1/public${path}`,
    headers: {
      'x-store-host': host,
      ...(token ? { 'x-customer-token': token } : {}),
      ...(path === '/checkout' ? { 'idempotency-key': `loyal-${Date.now()}-${++seq}-abcdef` } : {}),
    },
    ...(payload ? { payload } : {}),
  });
const dash = (method: 'GET' | 'POST' | 'PATCH', path: string, payload?: object, auth = owner) =>
  ctx.app.inject({
    method,
    url: `/api/v1/stores/${storeId}${path}`,
    headers: auth.headers,
    ...(payload ? { payload } : {}),
  });
const order = (phone: string, extra: Record<string, unknown> = {}, token?: string) =>
  pub(
    'POST',
    '/checkout',
    {
      customer: { name: 'Sana Malik', phone },
      shipping: { address: 'House 12, Street 4, Model Town', city: 'Lahore' },
      items: [{ productId: 'p-1001', qty: 1 }],
      ...extra,
    },
    token,
  );

async function member() {
  const reg = await pub('POST', '/account/register', {
    name: 'Sana Malik',
    phone: '0301 2223334',
    password: 'secret-pass-1',
  });
  expect(reg.statusCode, reg.body).toBe(201);
  return reg.json().token as string;
}

describe('loyalty and referrals', () => {
  it('is off until the merchant switches it on', async () => {
    const token = await member();
    expect((await pub('GET', '/account/loyalty', undefined, token)).json()).toEqual({
      enabled: false,
    });
    expect((await pub('GET', '/store')).json().store.settings.loyalty.enabled).toBe(false);
  });

  it('earns points, turns them into a personal code, and uses it', async () => {
    await dash('PATCH', '/settings', {
      loyalty: { enabled: true, pointsPerHundred: 5, minRedeem: 100 },
    });
    const token = await member();
    expect((await order('0301 2223334', {}, token)).statusCode).toBe(201);
    // Rs 4,500 → 45 hundreds × 5 points.
    let account = (await pub('GET', '/account/loyalty', undefined, token)).json();
    expect(account).toMatchObject({ enabled: true, balance: 225, minRedeem: 100 });
    expect(account.history[0]).toMatchObject({ points: 225, reason: 'order' });

    expect((await pub('POST', '/account/loyalty/redeem', { points: 50 }, token)).statusCode).toBe(
      400,
    );
    expect((await pub('POST', '/account/loyalty/redeem', { points: 900 }, token)).statusCode).toBe(
      400,
    );
    const redeemed = await pub('POST', '/account/loyalty/redeem', { points: 200 }, token);
    expect(redeemed.statusCode, redeemed.body).toBe(201);
    const { code } = redeemed.json();
    expect(code).toMatch(/^PTS-/);
    account = (await pub('GET', '/account/loyalty', undefined, token)).json();
    expect(account.balance).toBe(25);
    expect(account.rewards).toEqual([expect.objectContaining({ code, value: '200.00' })]);

    // Somebody else cannot use it; the owner can, once.
    expect((await order('0345 1112223', { discountCode: code })).statusCode).toBe(400);
    const used = await order('0301 2223334', { discountCode: code }, token);
    expect(used.statusCode, used.body).toBe(201);
    expect(used.json().order.discountTotal).toBe('200.00');
    // Reward codes stay off the merchant's Discounts list.
    expect((await dash('GET', '/discounts')).json().items).toEqual([]);
  });

  it('gives a friend money off their first order and the referrer points', async () => {
    await dash('PATCH', '/settings', { loyalty: { enabled: true, referralReward: 250 } });
    const token = await member();
    const { referral } = (await pub('GET', '/account/loyalty', undefined, token)).json();
    expect(referral).toMatchObject({ code: expect.stringMatching(/^SANA/), reward: 250 });

    const friend = await order('0333 4445556', { discountCode: referral.code });
    expect(friend.statusCode, friend.body).toBe(201);
    expect(friend.json().order.discountTotal).toBe('250.00');
    expect((await pub('GET', '/account/loyalty', undefined, token)).json().balance).toBe(250);

    // Not again for the same friend, and not for the referrer themselves.
    expect(
      (await order('0333 4445556', { discountCode: referral.code })).json().error.details.reason,
    ).toBe('first_order_only');
    expect(
      (await order('0301 2223334', { discountCode: referral.code }, token)).json().error.details
        .reason,
    ).toBe('own_referral');

    const overview = (await dash('GET', '/loyalty')).json();
    expect(overview.stats).toMatchObject({ referralOrders: 1, members: 1 });
    expect(overview.topReferrers[0]).toMatchObject({ name: 'Sana Malik', friends: 1 });

    // Switched off: referral codes stop working.
    await dash('PATCH', '/settings', { loyalty: { enabled: false } });
    expect((await order('0344 9998887', { discountCode: referral.code })).statusCode).toBe(400);
  });

  it('takes the points back when the order is cancelled', async () => {
    await dash('PATCH', '/settings', { loyalty: { enabled: true } });
    const token = await member();
    const placed = await order('0301 2223334', {}, token);
    const id = (await dash('GET', `/orders?search=${placed.json().order.orderRef}`)).json().items[0]
      .id;
    expect((await pub('GET', '/account/loyalty', undefined, token)).json().balance).toBe(90);
    expect((await dash('POST', `/orders/${id}/decision`, { action: 'cancel' })).statusCode).toBe(
      200,
    );
    expect((await pub('GET', '/account/loyalty', undefined, token)).json().balance).toBe(0);

    const other = await login(ctx.app, { getorioTenantId: 'tenant-other', getorioUserId: 'u-o' });
    expect([403, 404]).toContain((await dash('GET', '/loyalty', undefined, other)).statusCode);
  });
});
