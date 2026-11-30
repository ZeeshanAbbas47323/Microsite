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
let n = 0;
const order = (name: string, phone: string, city: string, extra: object = {}) =>
  ctx.app.inject({
    method: 'POST',
    url: '/api/v1/public/checkout',
    headers: { 'x-store-host': host, 'idempotency-key': `camp-${Date.now()}-${++n}-abcdef` },
    payload: {
      customer: { name, phone },
      shipping: { address: 'House 5, Street 2, Model Town', city },
      items: [{ productId: 'p-1001', qty: 1 }],
      ...extra,
    },
  });

describe('WhatsApp campaigns', () => {
  it('builds a group, personal WhatsApp links, and counts the orders that follow', async () => {
    for (const [name, phone, city] of [
      ['Ayesha Khan', '0300 1111111', 'Lahore'],
      ['Bilal Ahmed', '0300 2222222', 'Karachi'],
      ['Sana Malik', '0300 3333333', 'Lahore'],
    ] as const)
      expect((await order(name, phone, city)).statusCode).toBe(201);
    await order('Ayesha Khan', '0300 1111111', 'Lahore'); // Ayesha is a repeat buyer
    await testDb().blockedPhone.create({
      data: {
        id: '00000000-0000-7000-8000-000000000001',
        storeId,
        getorioTenantId: 'tenant-a',
        phone: '+923003333333',
      },
    });

    const overview = (await dash('GET', '/campaigns')).json();
    expect(overview.audiences).toMatchObject({ all: 3, repeat: 1, one_time: 2 });
    expect(overview.cities[0]).toEqual({ city: 'Lahore', customers: 2 });

    const draft = await dash('POST', '/campaigns/draft', { goal: 'sale', audience: 'city' });
    expect(draft.statusCode, draft.body).toBe(200);
    expect(draft.json()).toMatchObject({ aiWritten: true });
    expect(draft.json().message).toContain('{link}');

    // {link} must stay in the message, and a city group needs a city.
    expect(
      (
        await dash('POST', '/campaigns', {
          name: 'X',
          audience: 'all',
          message: 'Hello there everyone',
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await dash('POST', '/campaigns', {
          name: 'Lahore Eid',
          audience: 'city',
          message: draft.json().message,
        })
      ).statusCode,
    ).toBe(400);

    await dash('POST', '/discounts', { code: 'EID10', type: 'percentage', value: 10 });
    const created = await dash('POST', '/campaigns', {
      name: 'Lahore Eid',
      audience: 'city',
      city: 'Lahore',
      message: 'Salam {name}! {store} par Eid sale, code {code}: {link}',
      discountCode: 'eid10',
      productId: 'p-1001',
    });
    expect(created.statusCode, created.body).toBe(201);
    const campaign = created.json().campaign;
    expect(campaign).toMatchObject({
      slug: 'wa-lahore-eid',
      discountCode: 'EID10',
      sent: 0,
      orders: 0,
    });
    // Blocked numbers are left out.
    expect(campaign.recipients).toHaveLength(1);
    const ayesha = campaign.recipients[0];
    expect(ayesha).toMatchObject({ name: 'Ayesha Khan', phone: '+923001111111', sentAt: null });
    const text = decodeURIComponent(ayesha.whatsappUrl.split('?text=')[1]);
    expect(ayesha.whatsappUrl).toMatch(/^https:\/\/wa\.me\/923001111111\?text=/);
    expect(text).toContain('Salam Ayesha!');
    expect(text).toContain('code EID10');
    expect(text).toContain(
      '/products/p-1001?utm_source=whatsapp&utm_medium=broadcast&utm_campaign=wa-lahore-eid',
    );

    // A second campaign with the same name gets its own link.
    const again = await dash('POST', '/campaigns', {
      name: 'Lahore Eid',
      audience: 'all',
      message: 'Hi {name}: {link}',
    });
    expect(again.json().campaign.slug).toBe('wa-lahore-eid-2');

    expect(
      (await dash('POST', `/campaigns/${campaign.id}/recipients/${ayesha.id}/sent`)).statusCode,
    ).toBe(200);
    // Ayesha orders after the message; Bilal (not in it) orders through the campaign link.
    await order('Ayesha Khan', '0300 1111111', 'Lahore');
    await order('Bilal Ahmed', '0300 2222222', 'Karachi', { campaign: 'wa-lahore-eid' });

    const detail = (await dash('GET', `/campaigns/${campaign.id}`)).json().campaign;
    expect(detail).toMatchObject({ sent: 1, orders: 2 });
    expect(Number(detail.revenue)).toBeGreaterThan(0);
    expect(detail.recipients[0]).toMatchObject({ ordered: true });
    expect(detail.recipients[0].sentAt).not.toBeNull();
    const list = (await dash('GET', '/campaigns')).json().campaigns;
    expect(list.find((c: { id: string }) => c.id === campaign.id)).toMatchObject({
      recipients: 1,
      sent: 1,
      orders: 2,
    });

    const other = await login(ctx.app, { getorioTenantId: 'tenant-other', getorioUserId: 'u-o' });
    expect([403, 404]).toContain(
      (await dash('GET', `/campaigns/${campaign.id}`, undefined, other)).statusCode,
    );
    expect((await dash('DELETE', `/campaigns/${campaign.id}`)).statusCode).toBe(204);
    expect((await dash('GET', `/campaigns/${campaign.id}`)).statusCode).toBe(404);
  });

  it('refuses an empty group', async () => {
    const res = await dash('POST', '/campaigns', {
      name: 'Nobody',
      audience: 'repeat',
      message: 'Hi {name}: {link}',
    });
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain('No customers');
  });
});

describe('social commerce kit', () => {
  it('writes a caption with a tracked link, and reports which posts sold', async () => {
    const res = await dash('POST', '/social/caption', {
      productId: 'p-1001',
      platform: 'instagram',
    });
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json();
    expect(body.aiWritten).toBe(true);
    expect(body.caption).toContain('ab sirf Rs');
    // Hashtags are cleaned up: no '#', no spaces or punctuation.
    expect(body.hashtags).toEqual(['StubShop', 'Pakistan', 'badtag']);
    expect(body.link).toMatch(
      /\/products\/p-1001\?utm_source=instagram&utm_medium=social&utm_campaign=post-/,
    );
    const slug = new URL(body.link).searchParams.get('utm_campaign');

    await order('Ayesha Khan', '0300 1111111', 'Lahore', { source: 'instagram', campaign: slug });
    await order('Bilal Ahmed', '0300 2222222', 'Karachi', { campaign: 'Bio' });
    const social = (await dash('GET', '/social')).json();
    expect(social.links).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ campaign: slug, kind: 'post', orders: 1 }),
        expect.objectContaining({ campaign: 'bio', kind: 'bio', orders: 1 }),
      ]),
    );
    expect(social.bioUrl).toMatch(/\/links$/);
    expect(
      (await dash('POST', '/social/caption', { productId: 'nope', platform: 'tiktok' })).statusCode,
    ).toBe(404);
  });

  it('serves the link-in-bio picks the merchant chose', async () => {
    const bio = () =>
      ctx.app.inject({
        method: 'GET',
        url: '/api/v1/public/bio',
        headers: { 'x-store-host': host },
      });
    expect((await bio()).json().products.length).toBeGreaterThan(0);
    const saved = await dash('PATCH', '/settings', {
      bio: { headline: 'Handmade in Lahore', productIds: ['p-1002', 'p-1001', 'gone'] },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    const body = (await bio()).json();
    expect(body.headline).toBe('Handmade in Lahore');
    expect(body.products.map((p: { id: string }) => p.id)).toEqual(['p-1002', 'p-1001']);
  });
});
