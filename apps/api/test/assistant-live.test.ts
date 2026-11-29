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

const ask = (messages: { role: 'user' | 'assistant'; content: string }[], path?: string) =>
  ctx.app.inject({
    method: 'POST',
    url: '/api/v1/public/assistant',
    headers: { 'x-store-host': host },
    payload: { messages, ...(path ? { path } : {}) },
  });

describe('shopping assistant', () => {
  it('answers from the store facts and suggests real products only', async () => {
    const store = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/public/store',
      headers: { 'x-store-host': host },
    });
    expect(store.json().store.settings.assistant).toBe(true);

    const delivery = await ask([{ role: 'user', content: 'Delivery charges kitne hain?' }]);
    expect(delivery.statusCode, delivery.body).toBe(200);
    expect(delivery.json().reply).toMatch(/deliver across Pakistan/i);
    expect(delivery.json().products).toEqual([]);

    const picks = await ask([{ role: 'user', content: 'Show me a tote bag' }]);
    const body = picks.json();
    expect(body.products.length).toBeGreaterThan(0);
    // Product cards come from the catalog, with real prices.
    expect(body.products[0]).toMatchObject({ id: expect.any(String), price: expect.any(String) });
    expect(body.suggestions.length).toBeGreaterThan(0);
  });

  it('validates the chat and can be switched off by the merchant', async () => {
    expect((await ask([])).statusCode).toBe(400);
    expect((await ask([{ role: 'assistant', content: 'Hi' }])).statusCode).toBe(400);
    expect((await ask([{ role: 'user', content: 'x'.repeat(700) }])).statusCode).toBe(400);

    await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/stores/${storeId}/settings`,
      headers: owner.headers,
      payload: { assistant: { enabled: false } },
    });
    expect((await ask([{ role: 'user', content: 'Hello' }])).statusCode).toBe(503);
  });
});

describe('live sales room', () => {
  it("shows today's orders, the newest first, only to the owner", async () => {
    const order = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/public/checkout',
      headers: { 'x-store-host': host, 'idempotency-key': `live-key-${Date.now()}-abcdef` },
      payload: {
        customer: { name: 'Ayesha Khan', phone: '0300-1234567' },
        shipping: { address: 'House 5, Street 2, DHA', city: 'Lahore' },
        items: [{ productId: 'p-1001', qty: 2 }],
      },
    });
    expect(order.statusCode, order.body).toBe(201);

    const live = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/stores/${storeId}/live`,
      headers: owner.headers,
    });
    expect(live.statusCode, live.body).toBe(200);
    const body = live.json();
    expect(body.today.orders).toBe(1);
    expect(Number(body.today.sales)).toBeGreaterThan(0);
    expect(body.recentOrders[0]).toMatchObject({ customer: 'Ayesha', city: 'Lahore', items: 2 });
    expect(JSON.stringify(body)).not.toMatch(/0300|\+92300|DHA/);
    expect(body.cities).toEqual([expect.objectContaining({ city: 'Lahore', orders: 1 })]);
    expect(body.topProducts[0]).toMatchObject({ qty: 2 });

    const other = await login(ctx.app, { getorioTenantId: 'tenant-other', getorioUserId: 'u-x' });
    const denied = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/stores/${storeId}/live`,
      headers: other.headers,
    });
    expect([403, 404]).toContain(denied.statusCode);
  });
});
