import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ssoUrl, storeOrigin } from './helpers';

/** Flash sale: started from the dashboard, prices drop on the store with a countdown. */
const run = Date.now().toString(36);

async function axe(page: Page) {
  return (
    await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  ).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
}

test('a flash sale lowers prices and shows a countdown', async ({ page, baseURL }) => {
  const subdomain = `sale-${run}`;
  await page.goto(await ssoUrl(subdomain));
  await page.waitForURL(/\/dashboard/);
  const session = (await (await page.request.get('/api/dashboard/auth/session')).json()) as {
    csrfToken: string;
  };
  const headers = { 'x-csrf-token': session.csrfToken };
  const created = await page.request.post('/api/dashboard/stores', {
    headers,
    data: {
      business: { name: 'Sale Shop', tagline: 'Bags', description: 'Bags', category: 'fashion' },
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

  await page.goto('/dashboard/sales');
  await page.getByRole('button', { name: 'New flash sale' }).click();
  await page.getByLabel('Name customers see').fill('Eid Sale');
  await page.getByRole('button', { name: '30%' }).click();
  expect(await axe(page)).toEqual([]);
  await page.getByRole('button', { name: 'Start sale' }).click();
  const row = page.getByRole('listitem').filter({ hasText: 'Eid Sale' });
  await expect(row.getByText('Live', { exact: true })).toBeVisible();

  const origin = storeOrigin(baseURL as string, subdomain);
  await expect(async () => {
    await page.goto(`${origin}/products/p-1001`);
    await expect(page.getByText(/Eid Sale: 30% off everything/)).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  // Rs 4,500 → Rs 3,150, with the old price struck through and a ticking countdown.
  await expect(page.getByText('Rs 3,150').first()).toBeVisible();
  await expect(page.getByText(/ends in/).first()).toBeVisible();
  await expect(page.getByText(/\d{2}:\d{2}:\d{2}/).first()).toBeVisible();
  expect(await axe(page)).toEqual([]);
});
