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

const hours = (n: number) => new Date(Date.now() + n * 3_600_000).toISOString();
const dash = (
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  payload?: object,
  auth = owner,
) =>
  ctx.app.inject({
    method,
    url: `/api/v1/stores/${storeId}${path}`,
    headers: auth.headers,
    ...(payload ? { payload } : {}),
  });
const pub = (path: string) =>
  ctx.app.inject({
    method: 'GET',
    url: `/api/v1/public${path}`,
    headers: { 'x-store-host': host },
  });
const product = async (id: string) => (await pub(`/products/${id}`)).json().product;

describe('flash sales', () => {
  it('lowers prices everywhere, shows the countdown, and charges the sale price', async () => {
    const before = await product('p-1001');
    const created = await dash('POST', '/sales', {
      name: 'Eid Sale',
      percentOff: 20,
      endsAt: hours(24),
    });
    expect(created.statusCode, created.body).toBe(201);
    expect(created.json().sale).toMatchObject({ status: 'live', scope: 'all' });

    const after = await product('p-1001');
    expect(Number(after.price)).toBe(Math.round(Number(before.price) * 0.8));
    expect(Number(after.compareAtPrice)).toBeGreaterThanOrEqual(Number(before.price));
    expect(after.sale).toMatchObject({ name: 'Eid Sale', percentOff: 20 });
    const list = (await pub('/products?pageSize=48')).json().items;
    expect(list.every((p: { sale: unknown }) => p.sale)).toBe(true);
    expect((await pub('/store')).json().sale).toMatchObject({ name: 'Eid Sale', percentOff: 20 });

    const order = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/public/checkout',
      headers: { 'x-store-host': host, 'idempotency-key': `sale-${Date.now()}-abcdef` },
      payload: {
        customer: { name: 'Ayesha Khan', phone: '0300-1234567' },
        shipping: { address: 'House 5, Street 2, DHA', city: 'Karachi' },
        items: [{ productId: 'p-1001', qty: 1 }],
      },
    });
    expect(order.statusCode, order.body).toBe(201);
    expect(order.json().order.items[0].unitPrice).toBe(after.price);
  });

  it('can target one category or chosen products, and the best sale wins', async () => {
    const tote = await product('p-1001');
    const other = (await pub('/products?pageSize=48'))
      .json()
      .items.find(
        (p: { id: string; category: { id: string } | null }) =>
          p.id !== 'p-1001' && p.category?.id !== tote.category?.id,
      );
    await dash('POST', '/sales', {
      name: 'Bag week',
      percentOff: 10,
      scope: 'category',
      categoryId: tote.category.id,
      endsAt: hours(5),
    });
    await dash('POST', '/sales', {
      name: 'Tote deal',
      percentOff: 30,
      scope: 'products',
      productIds: ['p-1001'],
      endsAt: hours(5),
    });
    expect((await product('p-1001')).sale).toMatchObject({ name: 'Tote deal', percentOff: 30 });
    expect((await product(other.id)).sale).toBeNull();

    const bad = await dash('POST', '/sales', {
      name: 'Oops',
      percentOff: 10,
      scope: 'category',
      endsAt: hours(1),
    });
    expect(bad.statusCode).toBe(400);
  });

  it('waits for its start, can be stopped, and stays in its own store', async () => {
    const later = await dash('POST', '/sales', {
      name: 'Night sale',
      percentOff: 15,
      startsAt: hours(2),
      endsAt: hours(6),
    });
    expect(later.json().sale.status).toBe('scheduled');
    expect((await product('p-1001')).sale).toBeNull();

    const now = (
      await dash('POST', '/sales', { name: 'Now', percentOff: 15, endsAt: hours(1) })
    ).json().sale;
    expect((await product('p-1001')).sale).not.toBeNull();
    const stopped = await dash('PATCH', `/sales/${now.id}`, { active: false });
    expect(stopped.json().sale.status).toBe('stopped');
    expect((await product('p-1001')).sale).toBeNull();
    expect(ctx.revalidated.length).toBeGreaterThan(0);

    expect(
      (await dash('POST', '/sales', { name: 'Past', percentOff: 10, endsAt: hours(-1) }))
        .statusCode,
    ).toBe(400);
    expect(
      (await dash('POST', '/sales', { name: 'Long', percentOff: 10, endsAt: hours(24 * 70) }))
        .statusCode,
    ).toBe(400);
    expect(
      (await dash('POST', '/sales', { name: 'Huge', percentOff: 95, endsAt: hours(2) })).statusCode,
    ).toBe(400);

    const other = await login(ctx.app, { getorioTenantId: 'tenant-other', getorioUserId: 'u-o' });
    expect([403, 404]).toContain(
      (await dash('PATCH', `/sales/${now.id}`, { active: true }, other)).statusCode,
    );
    expect((await dash('DELETE', `/sales/${now.id}`)).statusCode).toBe(204);
    expect((await dash('GET', '/sales')).json().items).toHaveLength(1);
  });
});
