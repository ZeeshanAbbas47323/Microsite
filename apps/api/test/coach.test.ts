import { afterAll, describe, expect, it } from 'vitest';
import { createTestApp, login, publishedStore, resetDb, testDb } from './helpers';

let ctx: Awaited<ReturnType<typeof createTestApp>> | undefined;
afterAll(async () => ctx?.app.close());

async function setup(options: Parameters<typeof createTestApp>[0] = {}) {
  await ctx?.app.close();
  await resetDb();
  ctx = await createTestApp(options);
  const s = await publishedStore(ctx);
  const app = ctx.app;
  const order = (n: number) =>
    app.inject({
      method: 'POST',
      url: '/api/v1/public/checkout',
      headers: { 'x-store-host': s.host, 'idempotency-key': `coach-${Date.now()}-${n}-abcdef` },
      payload: {
        customer: { name: 'Ayesha Khan', phone: `0300-123456${n}` },
        shipping: { address: 'House 5, Street 2, DHA', city: 'Lahore' },
        items: [{ productId: 'p-1001', qty: 1 }],
        source: 'instagram',
      },
    });
  const coach = (headers = s.auth.headers) =>
    app.inject({ method: 'GET', url: `/api/v1/stores/${s.store.id}/coach`, headers });
  return { s, app, order, coach };
}

describe('AI business coach', () => {
  it('turns the week into insights with actions and a cached AI note', async () => {
    const { s, app, order, coach } = await setup();
    for (const n of [1, 2]) expect((await order(n)).statusCode).toBe(201);
    // One risky order waiting for the merchant.
    await testDb().order.updateMany({
      where: { storeId: s.store.id, customerPhone: '+923001234562' },
      data: { status: 'on_hold' },
    });

    const res = await coach();
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json();
    expect(body.week).toMatchObject({ orders: 2, lastOrders: 0, change: null });
    const ids = body.insights.map((i: { id: string }) => i.id);
    expect(ids[0]).toBe('on-hold');
    expect(ids).toEqual(expect.arrayContaining(['sales-steady', 'source']));
    const source = body.insights.find((i: { id: string }) => i.id === 'source');
    expect(source.title).toContain('Instagram');
    expect(source.action.href).toBe('/dashboard/analytics');
    // The note is written from the facts (the stub echoes them) and kept for the day.
    expect(body.aiWritten).toBe(true);
    expect(body.summary).toContain('2 orders');
    await order(3);
    expect((await coach()).json().summary).toBe(body.summary);

    const other = await login(app, { getorioTenantId: 'tenant-other', getorioUserId: 'u-o' });
    expect([403, 404]).toContain((await coach(other.headers)).statusCode);
  });

  it('still coaches without an AI model, with a plain note', async () => {
    const { coach } = await setup({ commandLlm: null });
    const body = (await coach()).json();
    expect(body.aiWritten).toBe(false);
    expect(body.insights[0]).toMatchObject({ id: 'first-orders', tone: 'tip' });
    expect(body.summary).toContain('Get your first orders this week');
  });
});
