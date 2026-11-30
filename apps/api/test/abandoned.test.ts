import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, login, publishedStore, resetDb, testDb, type Login } from './helpers';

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

const pub = (method: 'GET' | 'POST', path: string, payload?: object, headers = {}) =>
  ctx.app.inject({
    method,
    url: `/api/v1/public${path}`,
    headers: { 'x-store-host': host, ...headers },
    ...(payload ? { payload } : {}),
  });
const dash = (method: 'GET' | 'POST', path: string, payload?: object, auth = owner) =>
  ctx.app.inject({
    method,
    url: `/api/v1/stores/${storeId}${path}`,
    headers: auth.headers,
    ...(payload ? { payload } : {}),
  });
/** Pretends the shopper left the checkout an hour ago. */
const age = () =>
  testDb().$executeRawUnsafe(
    'UPDATE abandoned_checkouts SET updated_at = DATE_SUB(NOW(3), INTERVAL 1 HOUR)',
  );

const cart = (overrides: Record<string, unknown> = {}) => ({
  name: 'Sana Malik',
  phone: '0301 2223334',
  city: 'Lahore',
  items: [{ productId: 'p-1001', qty: 2 }],
  ...overrides,
});

describe('abandoned cart recovery', () => {
  it('saves the cart once, lists it after a while, and restores it from the link', async () => {
    const first = await pub('POST', '/checkouts', cart());
    expect(first.statusCode, first.body).toBe(200);
    const { token } = first.json();
    // Same shopper changes the cart: still one record.
    const again = await pub(
      'POST',
      '/checkouts',
      cart({ token, items: [{ productId: 'p-1001', qty: 3 }] }),
    );
    expect(again.json().token).toBe(token);

    // Too fresh to count as abandoned.
    expect((await dash('GET', '/abandoned-checkouts')).json().total).toBe(0);
    await age();
    const list = (await dash('GET', '/abandoned-checkouts')).json();
    expect(list.total).toBe(1);
    expect(list.items[0]).toMatchObject({
      customerName: 'Sana Malik',
      status: 'open',
      items: [{ qty: 3 }],
    });
    expect(Number(list.stats.abandonedValue)).toBeGreaterThan(0);

    const restored = (await pub('GET', `/checkouts/${token}`)).json();
    expect(restored.items[0]).toMatchObject({
      productId: 'p-1001',
      qty: 3,
      price: expect.any(String),
    });
    expect(JSON.stringify(restored)).not.toContain('2223334');
  });

  it('sends a WhatsApp reminder with an optional active discount code', async () => {
    await pub('POST', '/checkouts', cart());
    await age();
    const [row] = (await dash('GET', '/abandoned-checkouts')).json().items;
    await dash('POST', '/discounts', { code: 'COMEBACK10', type: 'percentage', value: 10 });

    const bad = await dash('POST', `/abandoned-checkouts/${row.id}/reminder`, {
      discountCode: 'NOPE',
    });
    expect(bad.statusCode).toBe(400);
    const res = await dash('POST', `/abandoned-checkouts/${row.id}/reminder`, {
      discountCode: 'comeback10',
    });
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json();
    expect(body.whatsappUrl).toMatch(/^https:\/\/wa\.me\/923012223334\?text=/);
    expect(body.url).toMatch(/\/recover\/[A-Za-z0-9_-]+\?code=COMEBACK10$/);
    expect(body.message).toContain('COMEBACK10');
    expect((await dash('GET', '/abandoned-checkouts')).json().items[0]).toMatchObject({
      status: 'reminded',
      reminderCount: 1,
    });
  });

  it('counts the cart as recovered when the shopper orders', async () => {
    const { token } = (await pub('POST', '/checkouts', cart())).json();
    await age();
    const order = await pub(
      'POST',
      '/checkout',
      {
        customer: { name: 'Sana Malik', phone: '0301 2223334' },
        shipping: { address: 'House 12, Street 4, Model Town', city: 'Lahore' },
        items: [{ productId: 'p-1001', qty: 2 }],
        checkoutToken: token,
      },
      { 'idempotency-key': `aband-${Date.now()}-abcdef` },
    );
    expect(order.statusCode, order.body).toBe(201);
    const list = (await dash('GET', '/abandoned-checkouts')).json();
    expect(list.total).toBe(0);
    expect(list.stats).toMatchObject({ recovered: 1, abandoned: 0, recoveryRate: 100 });
    expect((await dash('GET', '/abandoned-checkouts?view=recovered')).json().items[0].status).toBe(
      'recovered',
    );

    const other = await login(ctx.app, { getorioTenantId: 'tenant-other', getorioUserId: 'u-o' });
    expect([403, 404]).toContain(
      (await dash('GET', '/abandoned-checkouts', undefined, other)).statusCode,
    );
  });

  it('rejects carts without a valid phone or products', async () => {
    expect((await pub('POST', '/checkouts', cart({ phone: '123' }))).statusCode).toBe(400);
    expect(
      (await pub('POST', '/checkouts', cart({ items: [{ productId: 'nope', qty: 1 }] })))
        .statusCode,
    ).toBe(400);
    expect((await pub('GET', '/checkouts/not-a-real-token-value-xx')).statusCode).toBe(404);
  });
});
