import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ssoUrl, storeOrigin } from './helpers';

/**
 * Fake order shield end to end: a suspicious cash order is held, the merchant sees why, the
 * customer confirms on the link, and the order goes to Getorio.
 */
const run = Date.now().toString(36);

async function axe(page: Page) {
  return (
    await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  ).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
}

test('a risky order is held until the customer confirms it', async ({ page, baseURL }) => {
  const subdomain = `shield-${run}`;
  await page.goto(await ssoUrl(subdomain));
  await page.waitForURL(/\/dashboard/);
  const session = (await (await page.request.get('/api/dashboard/auth/session')).json()) as {
    csrfToken: string;
  };
  const headers = { 'x-csrf-token': session.csrfToken };
  const created = await page.request.post('/api/dashboard/stores', {
    headers,
    data: {
      business: { name: 'Shield Shop', tagline: 'Bags', description: 'Bags', category: 'fashion' },
      branding: {
        logoUrl: '',
        primaryColor: '#1a73e8',
        secondaryColor: '#fbbc04',
        fontFamily: 'Poppins',
      },
      contact: {
        phone: '0300 1234567',
        whatsapp: '',
        email: '',
        address: '',
        city: 'Lahore',
        social: { facebook: '', instagram: '', tiktok: '' },
      },
      pages: { about: true, contact: true, custom: null },
      layoutId: 'bold-01',
      subdomain,
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { store } = (await created.json()) as { store: { id: string } };
  expect(
    (await page.request.post(`/api/dashboard/stores/${store.id}/publish`, { headers })).ok(),
  ).toBe(true);

  const origin = storeOrigin(baseURL as string, subdomain);
  const order = await page.request.post(`${origin}/api/storefront/checkout`, {
    headers: { 'idempotency-key': `shield-${run}-order-abcdef`, origin },
    data: {
      customer: { name: 'asdasd', phone: '0312 5550001' },
      shipping: { address: 'near the mosque', city: 'Karachi' },
      items: [{ productId: 'p-1001', qty: 1 }],
    },
  });
  expect(order.status(), await order.text()).toBe(201);
  const ref = ((await order.json()) as { order: { orderRef: string } }).order.orderRef;

  await page.goto('/dashboard/orders');
  await page.getByRole('button', { name: /High risk/ }).click();
  await expect(page.getByText(ref)).toBeVisible();
  await page.getByRole('button', { name: ref }).click();
  await expect(page.getByText('Fake order shield')).toBeVisible();
  await expect(page.getByText(/Name looks made up/)).toBeVisible();
  await expect(page.getByText(/On hold until confirmed/)).toBeVisible();
  expect(await axe(page)).toEqual([]);

  // The link the merchant would send on WhatsApp.
  const orders = (await (
    await page.request.get(`/api/dashboard/stores/${store.id}/orders?search=${ref}`)
  ).json()) as { items: { id: string }[] };
  const link = (await (
    await page.request.post(
      `/api/dashboard/stores/${store.id}/orders/${orders.items[0]?.id}/confirm-link`,
      {
        headers,
      },
    )
  ).json()) as { url: string; whatsappUrl: string };
  expect(link.whatsappUrl).toContain('wa.me/923125550001');

  await page.goto(link.url.replace(/^https?:\/\/[^/]+/, origin));
  await expect(page.getByRole('heading', { name: /Assalam-o-alaikum asdasd/ })).toBeVisible();
  expect(await axe(page)).toEqual([]);
  await page.getByRole('button', { name: 'Yes, confirm my order' }).click();
  await expect(page.getByText('Shukriya! Order confirmed.')).toBeVisible();

  await expect(async () => {
    const after = (await (
      await page.request.get(`/api/dashboard/stores/${store.id}/orders?search=${ref}`)
    ).json()) as { items: { status: string; confirmStatus: string }[] };
    expect(after.items[0]).toMatchObject({ status: 'synced', confirmStatus: 'confirmed' });
  }).toPass({ timeout: 20_000 });
});
