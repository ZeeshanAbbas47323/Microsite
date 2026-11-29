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

let keySeq = 0;
const pub = (method: 'GET' | 'POST', path: string, payload?: object, token?: string) =>
  ctx.app.inject({
    method,
    url: `/api/v1/public${path}`,
    headers: {
      'x-store-host': host,
      ...(token ? { 'x-customer-token': token } : {}),
      ...(path === '/checkout'
        ? { 'idempotency-key': `rev-key-${Date.now()}-${++keySeq}-abc` }
        : {}),
    },
    ...(payload ? { payload } : {}),
  });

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

const review = (overrides: Record<string, unknown> = {}) => ({
  productId: 'p-1001',
  rating: 5,
  title: 'Lovely',
  body: 'Really happy with this, great quality.',
  name: 'Ayesha K.',
  ...overrides,
});

async function placeOrder(productId = 'p-1001', phone = '0300-1234567') {
  const res = await pub('POST', '/checkout', {
    customer: { name: 'Ayesha Khan', phone },
    shipping: { address: 'House 5, Street 2, DHA', city: 'Karachi' },
    items: [{ productId, qty: 1 }],
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json().order.orderRef as string;
}

describe('product reviews', () => {
  it('waits for the merchant, then shows on the product with its rating', async () => {
    const sent = await pub('POST', '/reviews', review());
    expect(sent.statusCode, sent.body).toBe(201);
    expect(sent.json()).toEqual({ status: 'pending', verified: false });

    // Not public yet.
    let list = await pub('GET', '/products/p-1001/reviews');
    expect(list.json()).toMatchObject({ enabled: true, total: 0, items: [] });

    const pending = await dash('GET', '/reviews?status=pending');
    expect(pending.json().counts).toMatchObject({ pending: 1, all: 1 });
    const [item] = pending.json().items;
    expect(item).toMatchObject({ productName: expect.any(String), rating: 5, status: 'pending' });

    const before = ctx.revalidated.length;
    const published = await dash('PATCH', `/reviews/${item.id}`, {
      status: 'published',
      reply: 'Thank you Ayesha!',
    });
    expect(published.statusCode, published.body).toBe(200);
    expect(ctx.revalidated.length).toBeGreaterThan(before);

    list = await pub('GET', '/products/p-1001/reviews');
    const body = list.json();
    expect(body.summary).toEqual({ average: 5, count: 1, distribution: [1, 0, 0, 0, 0] });
    expect(body.items[0]).toMatchObject({ authorName: 'Ayesha K.', reply: 'Thank you Ayesha!' });
    // Nothing private leaks to the storefront.
    expect(JSON.stringify(body)).not.toMatch(/authorPhone|customerId|orderId|status/);

    // Product cards and the product page carry the rating.
    const products = (await pub('GET', '/products?pageSize=48')).json();
    expect(products.items.find((p: { id: string }) => p.id === 'p-1001').rating).toEqual({
      average: 5,
      count: 1,
    });
    expect((await pub('GET', '/products/p-1001')).json().product.rating).toEqual({
      average: 5,
      count: 1,
    });
  });

  it('marks buyers as verified with order number and phone, and blocks guesses', async () => {
    const ref = await placeOrder();
    const wrong = await pub('POST', '/reviews', review({ orderRef: ref, phone: '0311-0000000' }));
    expect(wrong.statusCode).toBe(400);
    const otherProduct = await pub(
      'POST',
      '/reviews',
      review({ productId: 'p-1002', orderRef: ref, phone: '0300-1234567' }),
    );
    expect(otherProduct.statusCode).toBe(400);

    const ok = await pub('POST', '/reviews', review({ orderRef: ref, phone: '0300 1234567' }));
    expect(ok.json()).toEqual({ status: 'pending', verified: true });

    // One review per product per buyer.
    const again = await pub('POST', '/reviews', review({ phone: '03001234567' }));
    expect(again.statusCode).toBe(409);
  });

  it('follows the store settings: auto publish, buyers only, switched off', async () => {
    await dash('PATCH', '/settings', { reviews: { autoPublish: true, buyersOnly: true } });
    const guest = await pub('POST', '/reviews', review());
    expect(guest.statusCode).toBe(403);

    const ref = await placeOrder();
    const buyer = await pub('POST', '/reviews', review({ orderRef: ref, phone: '03001234567' }));
    expect(buyer.json()).toEqual({ status: 'published', verified: true });
    expect((await pub('GET', '/products/p-1001/reviews')).json().total).toBe(1);

    await dash('PATCH', '/settings', { reviews: { enabled: false } });
    expect((await pub('POST', '/reviews', review({ name: 'Other' }))).statusCode).toBe(403);
    expect((await pub('GET', '/products/p-1001/reviews')).json()).toMatchObject({
      enabled: false,
      items: [],
    });
    expect((await pub('GET', '/store')).json().store.settings.reviews).toEqual({
      enabled: false,
      buyersOnly: true,
    });
  });

  it('rejects bad input, unknown products and markup; ignores bots quietly', async () => {
    expect((await pub('POST', '/reviews', review({ rating: 6 }))).statusCode).toBe(400);
    expect((await pub('POST', '/reviews', review({ body: 'ok' }))).statusCode).toBe(400);
    expect((await pub('POST', '/reviews', review({ productId: 'nope' }))).statusCode).toBe(404);
    expect((await pub('POST', '/reviews', review({ extra: 1 }))).statusCode).toBe(400);

    const bot = await pub('POST', '/reviews', review({ website: 'http://spam.test' }));
    expect(bot.statusCode).toBe(201);
    expect((await dash('GET', '/reviews')).json().total).toBe(0);

    await pub('POST', '/reviews', review({ body: 'Nice <script>alert(1)</script> bag indeed' }));
    const stored = (await dash('GET', '/reviews')).json().items[0];
    expect(stored?.body ?? '').not.toContain('<script>');
  });

  it('lets the merchant filter, see products, bulk publish, hide and delete', async () => {
    await pub('POST', '/reviews', review({ rating: 4, name: 'Ali', phone: '03011111111' }));
    await pub('POST', '/reviews', review({ rating: 2, name: 'Sara', phone: '03022222222' }));
    await pub('POST', '/reviews', review({ productId: 'p-1002', rating: 5, name: 'Omar' }));

    const all = (await dash('GET', '/reviews')).json();
    expect(all.counts).toMatchObject({ all: 3, pending: 3 });
    expect((await dash('GET', '/reviews?rating=2')).json().total).toBe(1);
    expect((await dash('GET', '/reviews?search=Omar')).json().total).toBe(1);
    expect((await dash('GET', '/reviews?productId=p-1002')).json().total).toBe(1);

    const ids = all.items.map((r: { id: string }) => r.id);
    const bulk = await dash('POST', '/reviews/bulk', { ids, status: 'published' });
    expect(bulk.json()).toEqual({ updated: 3 });

    const products = (await dash('GET', '/reviews/products')).json().items;
    expect(products).toHaveLength(2);
    expect(products.find((p: { productId: string }) => p.productId === 'p-1001')).toMatchObject({
      reviews: 2,
      published: 2,
      pending: 0,
      average: 3,
    });

    const sara = all.items.find((r: { authorName: string }) => r.authorName === 'Sara');
    await dash('PATCH', `/reviews/${sara.id}`, { status: 'hidden' });
    expect((await pub('GET', '/products/p-1001/reviews')).json().summary.count).toBe(1);
    expect((await dash('DELETE', `/reviews/${sara.id}`)).statusCode).toBe(204);
    expect((await dash('GET', '/reviews')).json().total).toBe(2);
  });

  it('keeps every store to its own reviews', async () => {
    await pub('POST', '/reviews', review());
    const [item] = (await dash('GET', '/reviews')).json().items;
    const other = await login(ctx.app, {
      getorioTenantId: 'tenant-other',
      getorioUserId: 'u-other',
    });
    const res = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/stores/${storeId}/reviews/${item.id}`,
      headers: other.headers,
      payload: { status: 'published' },
    });
    expect([403, 404]).toContain(res.statusCode);
  });
});
