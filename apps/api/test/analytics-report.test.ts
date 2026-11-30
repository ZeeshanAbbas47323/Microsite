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

const BROWSER = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604.1';
const beacon = (payload: object, ua = BROWSER) =>
  ctx.app.inject({
    method: 'POST',
    url: '/api/v1/public/visits',
    headers: { 'x-store-host': host, 'user-agent': ua },
    payload,
  });
const report = async (auth = owner) =>
  ctx.app.inject({
    method: 'GET',
    url: `/api/v1/stores/${storeId}/analytics/report?days=7`,
    headers: auth.headers,
  });

describe('analytics report', () => {
  it('follows a shopper from an Instagram visit to an order', async () => {
    expect(
      (await beacon({ newVisit: true, source: 'instagram', sid: 'abcdefgh1234' })).statusCode,
    ).toBe(204);
    for (const event of ['product', 'cart', 'checkout']) await beacon({ event });
    // Bots and made-up sources do not count.
    await beacon({ newVisit: true, source: 'instagram' }, 'Googlebot/2.1');
    await beacon({ newVisit: true, source: 'myspace' });

    const order = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/public/checkout',
      headers: { 'x-store-host': host, 'idempotency-key': `report-${Date.now()}-abcdef` },
      payload: {
        customer: { name: 'Ayesha Khan', phone: '0300-1234567' },
        shipping: { address: 'House 5, Street 2, DHA', city: 'Karachi' },
        items: [{ productId: 'p-1001', qty: 1 }],
        source: 'instagram',
      },
    });
    expect(order.statusCode, order.body).toBe(201);

    const res = await report();
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json();
    expect(body.funnel).toEqual({
      visits: 2,
      productViews: 1,
      cartAdds: 1,
      checkouts: 1,
      orders: 1,
    });
    expect(body.sources).toEqual([
      expect.objectContaining({
        source: 'instagram',
        visits: 1,
        orders: 1,
        revenue: expect.any(String),
      }),
    ]);
    expect(Number(body.sources[0].revenue)).toBeGreaterThan(0);
    expect(body.customers).toMatchObject({ newOrders: 1, returningOrders: 0 });
    expect(body.weekdays.reduce((n: number, d: { orders: number }) => n + d.orders, 0)).toBe(1);
    expect(body.hours).toHaveLength(24);
    expect(body.cities[0]).toMatchObject({ city: 'Karachi', orders: 1 });
    expect(body.topProducts[0]).toMatchObject({ productId: 'p-1001', qty: 1 });
  });

  it('counts a second order from the same phone as returning, and stays private', async () => {
    for (const n of [1, 2])
      await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/public/checkout',
        headers: { 'x-store-host': host, 'idempotency-key': `report-${Date.now()}-${n}-abcdef` },
        payload: {
          customer: { name: 'Ayesha Khan', phone: '0300-1234567' },
          shipping: { address: 'House 5, Street 2, DHA', city: 'Karachi' },
          items: [{ productId: 'p-1001', qty: 1 }],
        },
      });
    expect((await report()).json().customers).toMatchObject({ newOrders: 1, returningOrders: 1 });
    const other = await login(ctx.app, { getorioTenantId: 'tenant-other', getorioUserId: 'u-o' });
    expect([403, 404]).toContain((await report(other)).statusCode);
  });
});
