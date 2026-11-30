import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ssoUrl, storeOrigin } from './helpers';

/** Upsell: frequently bought together on the product page, free-delivery bar and ideas in the cart. */
const run = Date.now().toString(36);

async function axe(page: Page) {
  return (
    await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  ).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
}

test('bought-together bundle, free-delivery bar and cart ideas', async ({ page, baseURL }) => {
  const subdomain = `upsell-${run}`;
  await page.goto(await ssoUrl(subdomain));
  await page.waitForURL(/\/dashboard/);
  const session = (await (await page.request.get('/api/dashboard/auth/session')).json()) as {
    csrfToken: string;
  };
  const headers = { 'x-csrf-token': session.csrfToken };
  const created = await page.request.post('/api/dashboard/stores', {
    headers,
    data: {
      business: { name: 'Upsell Shop', tagline: 'Bags', description: 'Bags', category: 'fashion' },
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
    (
      await page.request.patch(`/api/dashboard/stores/${store.id}/settings`, {
        headers,
        data: { shippingFlatFee: '250', freeShippingThreshold: '10000' },
      })
    ).ok(),
  ).toBe(true);
  expect(
    (await page.request.post(`/api/dashboard/stores/${store.id}/publish`, { headers })).ok(),
  ).toBe(true);

  const origin = storeOrigin(baseURL as string, subdomain);
  await page.goto(`${origin}/products/p-1001`);
  const bundle = page.getByRole('region', { name: 'Frequently bought together' });
  await expect(bundle).toBeVisible();
  await expect(bundle.getByText('This item: Leather Tote Bag')).toBeVisible();
  expect(await axe(page)).toEqual([]);
  await bundle.getByRole('button', { name: /Add \d to cart/ }).click();
  await expect(bundle.getByRole('button', { name: 'Added ✓' })).toBeVisible();

  await page.goto(`${origin}/cart`);
  await expect(page.getByText(/more for free delivery|You get free delivery/)).toBeVisible();
  await expect(page.getByRole('progressbar', { name: 'Progress to free delivery' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Customers also bought' })).toBeVisible();
  expect(await axe(page)).toEqual([]);
});
