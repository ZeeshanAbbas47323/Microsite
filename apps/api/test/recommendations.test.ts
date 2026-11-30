import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, publishedStore, resetDb } from './helpers';

let ctx: Awaited<ReturnType<typeof createTestApp>>;
let host: string;

beforeEach(async () => {
  await resetDb();
  ctx = await createTestApp();
  host = (await publishedStore(ctx)).host;
});
afterAll(async () => ctx?.app.close());

const recs = async (ids: string) =>
  (
    await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/public/recommendations?ids=${ids}`,
      headers: { 'x-store-host': host },
    })
  ).json().items as { id: string; price: string }[];

describe('frequently bought together', () => {
  it('falls back to the same category before anyone has ordered', async () => {
    const items = await recs('p-1001');
    expect(items.length).toBeGreaterThan(0);
    expect(items.map((i) => i.id)).not.toContain('p-1001');
    // p-1002 shares the "bags" category with the tote.
    expect(items[0]?.id).toBe('p-1002');
  });

  it('learns from orders: what was bought with it comes first', async () => {
    const order = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/public/checkout',
      headers: { 'x-store-host': host, 'idempotency-key': `recs-${Date.now()}-abcdef` },
      payload: {
        customer: { name: 'Ayesha Khan', phone: '0300-1234567' },
        shipping: { address: 'House 5, Street 2, DHA', city: 'Karachi' },
        items: [
          { productId: 'p-1001', qty: 1 },
          { productId: 'p-1003', qty: 1 },
        ],
      },
    });
    expect(order.statusCode, order.body).toBe(201);
    const items = await recs('p-1001');
    expect(items[0]?.id).toBe('p-1003');
    // Several ids (the cart): none of them is suggested back.
    expect((await recs('p-1001,p-1003')).map((i) => i.id)).not.toEqual(
      expect.arrayContaining(['p-1001', 'p-1003']),
    );
  });
});
