import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ssoUrl, storeOrigin } from './helpers';

/** Analytics: an Instagram visit walks the funnel to an order; the coach and the reports show it. */
const run = Date.now().toString(36);

async function axe(page: Page) {
  return (
    await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  ).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
}

test('analytics follows a shopper from Instagram, and the coach sums up the week', async ({
  page,
  baseURL,
}) => {
  const subdomain = `stats-${run}`;
  await page.goto(await ssoUrl(subdomain));
  await page.waitForURL(/\/dashboard/);
  const session = (await (await page.request.get('/api/dashboard/auth/session')).json()) as {
    csrfToken: string;
  };
  const headers = { 'x-csrf-token': session.csrfToken };
  const created = await page.request.post('/api/dashboard/stores', {
    headers,
    data: {
      business: { name: 'Stats Shop', tagline: 'Bags', description: 'Bags', category: 'fashion' },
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

  // A shopper arrives from an Instagram link, opens a product, adds it and orders.
  const origin = storeOrigin(baseURL as string, subdomain);
  await expect(async () => {
    await page.goto(`${origin}/?utm_source=instagram&utm_medium=social`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  await page.goto(`${origin}/products/p-1001`);
  await page.getByRole('button', { name: 'Add to cart' }).click();
  await expect(page.getByText('Added to cart.')).toBeVisible();
  await page.goto(`${origin}/cart`);
  await page.getByRole('link', { name: 'Checkout' }).click();
  await page.getByLabel('Full name').fill('Ayesha Khan');
  await page.getByLabel('Mobile number').fill('0333 7654321');
  await page.getByLabel('City').fill('Karachi');
  await page.getByLabel('Full address').fill('House 5, Street 2, DHA');
  await page.getByRole('button', { name: 'Place order' }).click();
  await expect(
    page.getByRole('heading', { name: 'Thank you! Your order is placed.' }),
  ).toBeVisible();

  await page.goto('/dashboard/analytics');
  await expect(page.getByRole('heading', { name: 'Analytics', level: 1 })).toBeVisible();
  await expect(page.getByRole('row', { name: /Instagram/ })).toBeVisible();
  await expect(page.getByText('Placed an order')).toBeVisible();
  await page.getByRole('button', { name: 'TikTok' }).click();
  await expect(page.locator('code').filter({ hasText: 'utm_source=tiktok' })).toBeVisible();
  expect(await axe(page)).toEqual([]);

  await page.goto('/dashboard');
  const coach = page.getByRole('region', { name: 'Business coach' });
  await expect(coach.getByText(/Instagram brings you the most sales/)).toBeVisible();
  await expect(coach.getByRole('link', { name: /Open analytics/ })).toBeVisible();
  expect(await axe(page)).toEqual([]);
});
