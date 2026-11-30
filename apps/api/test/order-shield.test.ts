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
const checkout = (customer: { name: string; phone: string }, address = 'House 5, Street 2, DHA') =>
  ctx.app.inject({
    method: 'POST',
    url: '/api/v1/public/checkout',
    headers: { 'x-store-host': host, 'idempotency-key': `shield-${Date.now()}-${++seq}-abcdef` },
    payload: {
      customer,
      shipping: { address, city: 'Karachi' },
      items: [{ productId: 'p-1001', qty: 1 }],
    },
  });
const dash = (method: 'GET' | 'POST' | 'DELETE', path: string, payload?: object, auth = owner) =>
  ctx.app.inject({
    method,
    url: `/api/v1/stores/${storeId}${path}`,
    headers: auth.headers,
    ...(payload ? { payload } : {}),
  });
const orderByRef = async (ref: string) =>
  (await dash('GET', `/orders?search=${ref}`)).json().items[0] as {
    id: string;
    status: string;
    risk: { score: number; level: string; reasons: string[] };
    confirmStatus: string;
  };

describe('fake order shield', () => {
  it('lets a normal order through and syncs it', async () => {
    const res = await checkout({ name: 'Ayesha Khan', phone: '0300-1234567' });
    expect(res.statusCode, res.body).toBe(201);
    await ctx.queue.runPending();
    const order = await orderByRef(res.json().order.orderRef);
    expect(order.risk.level).toBe('low');
    expect(order.status).toBe('synced');
  });

  it('holds a suspicious order until the customer confirms on the link', async () => {
    const res = await checkout({ name: 'dasdas', phone: '0311-7654321' }, 'near masjid road');
    expect(res.statusCode).toBe(201);
    // The shopper is never told their order looked risky.
    expect(res.json().order.status).toBe('received');
    await ctx.queue.runPending();
    const held = await orderByRef(res.json().order.orderRef);
    expect(held).toMatchObject({ status: 'on_hold', confirmStatus: 'pending' });
    expect(held.risk.level).toBe('high');
    expect(held.risk.reasons.join(' ')).toMatch(/made up/);
    expect((await dash('GET', '/orders?risk=high')).json()).toMatchObject({
      total: 1,
      highRisk: 1,
    });

    const link = (await dash('POST', `/orders/${held.id}/confirm-link`)).json();
    expect(link.whatsappUrl).toMatch(/^https:\/\/wa\.me\/923117654321\?text=/);
    const token = link.url.split('/confirm/')[1];
    const pub = (method: 'GET' | 'POST', payload?: object) =>
      ctx.app.inject({
        method,
        url: `/api/v1/public/confirm/${token}`,
        headers: { 'x-store-host': host },
        ...(payload ? { payload } : {}),
      });
    expect((await pub('GET')).json()).toMatchObject({ state: 'waiting', items: [{ qty: 1 }] });
    expect((await pub('POST', { action: 'confirm' })).json().state).toBe('confirmed');
    await ctx.queue.runPending();
    expect((await orderByRef(res.json().order.orderRef)).status).toBe('synced');
  });

  it('cancels when the customer refuses, and remembers it next time', async () => {
    const first = await checkout({ name: 'test', phone: '0322-1112223' }, 'near masjid road');
    const held = await orderByRef(first.json().order.orderRef);
    const { url } = (await dash('POST', `/orders/${held.id}/confirm-link`)).json();
    const token = url.split('/confirm/')[1];
    const refused = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/public/confirm/${token}`,
      headers: { 'x-store-host': host },
      payload: { action: 'cancel' },
    });
    expect(refused.json().state).toBe('cancelled');
    expect((await orderByRef(first.json().order.orderRef)).status).toBe('cancelled');

    // Same number again, now with a normal name and address: the history still counts.
    const again = await checkout({ name: 'Bilal Ahmed', phone: '0322-1112223' });
    const second = await orderByRef(again.json().order.orderRef);
    expect(second.risk.reasons.join(' ')).toMatch(/cancelled or refused/);
    expect(second.risk.score).toBeGreaterThanOrEqual(30);
  });

  it('blocks numbers the merchant blocked, and lets the merchant decide', async () => {
    const blocked = await dash('POST', '/blocked-phones', {
      phone: '0333 9998887',
      reason: 'Fake orders',
    });
    expect(blocked.statusCode).toBe(201);
    expect((await dash('POST', '/blocked-phones', { phone: '03339998887' })).statusCode).toBe(409);
    expect((await checkout({ name: 'Ali Raza', phone: '0333-9998887' })).statusCode).toBe(403);

    const list = (await dash('GET', '/blocked-phones')).json().items;
    expect(list).toEqual([
      expect.objectContaining({ phone: '+923339998887', reason: 'Fake orders' }),
    ]);
    expect((await dash('DELETE', `/blocked-phones/${list[0].id}`)).statusCode).toBe(204);
    expect((await checkout({ name: 'Ali Raza', phone: '0333-9998887' })).statusCode).toBe(201);

    const risky = await checkout({ name: 'aaaa', phone: '0344-5556667' }, 'near masjid road');
    const held = await orderByRef(risky.json().order.orderRef);
    const decided = await dash('POST', `/orders/${held.id}/decision`, { action: 'confirm' });
    expect(decided.json().order).toMatchObject({
      status: 'pending_sync',
      confirmStatus: 'confirmed',
    });
    await ctx.queue.runPending();
    // Already in Getorio: cancelling has to happen there.
    expect(
      (await dash('POST', `/orders/${held.id}/decision`, { action: 'cancel' })).statusCode,
    ).toBe(409);

    const other = await login(ctx.app, { getorioTenantId: 'tenant-other', getorioUserId: 'u-o' });
    expect([403, 404]).toContain(
      (await dash('GET', '/blocked-phones', undefined, other)).statusCode,
    );
  });

  it('can be told not to hold risky orders', async () => {
    await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/stores/${storeId}/settings`,
      headers: owner.headers,
      payload: { risk: { holdHighRisk: false } },
    });
    const res = await checkout({ name: 'dasdas', phone: '0311-7654321' }, 'near masjid road');
    await ctx.queue.runPending();
    const order = await orderByRef(res.json().order.orderRef);
    expect(order.risk.level).toBe('high');
    expect(order.status).toBe('synced');
  });
});
