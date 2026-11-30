import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { ssoUrl, storeOrigin } from './helpers';

/**
 * Abandoned cart recovery: typing a phone at checkout saves the cart; the reminder link brings
 * the cart (and a discount code) back; ordering marks it recovered.
 */
const run = Date.now().toString(36);

test('a saved cart comes back from the reminder link and is recovered', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(90_000);
  const subdomain = `cart-${run}`;
  await page.goto(await ssoUrl(subdomain));
  await page.waitForURL(/\/dashboard/);
  const session = (await (await page.request.get('/api/dashboard/auth/session')).json()) as {
    csrfToken: string;
  };
  const headers = { 'x-csrf-token': session.csrfToken };
  const created = await page.request.post('/api/dashboard/stores', {
    headers,
    data: {
      business: { name: 'Cart Shop', tagline: 'Bags', description: 'Bags', category: 'fashion' },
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
  expect(
    (
      await page.request.post(`/api/dashboard/stores/${store.id}/discounts`, {
        headers,
        data: { code: 'BACK10', type: 'percentage', value: 10 },
      })
    ).status(),
  ).toBe(201);

  // The shopper adds a bag, starts checkout and types a phone.
  const origin = storeOrigin(baseURL as string, subdomain);
  await page.goto(`${origin}/products/p-1001`);
  await page.getByRole('button', { name: /Add to cart/ }).click();
  await page.goto(`${origin}/checkout`);
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/api/storefront/checkouts') && r.request().method() === 'POST',
  );
  await page.getByLabel(/Full name/).fill('Sana Malik');
  await page.getByLabel(/Mobile number/).fill('0301 2223334');
  const { token } = (await (await saved).json()) as { token: string };
  expect(token).toMatch(/^[A-Za-z0-9_-]{20,48}$/);

  // Later, from another browser: the reminder link restores the cart with the code applied.
  await page.evaluate(() => localStorage.clear());
  await page.goto(`${origin}/recover/${token}?code=BACK10`);
  await expect(page).toHaveURL(/\/checkout$/, { timeout: 15_000 });
  await expect(page.getByText('Leather Tote Bag').first()).toBeVisible();
  await expect(page.getByText('BACK10').first()).toBeVisible({ timeout: 10_000 });
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze()
    ).violations,
  ).toEqual([]);

  await page.getByLabel(/Full name/).fill('Sana Malik');
  await page.getByLabel(/Mobile number/).fill('0301 2223334');
  await page.getByLabel(/Full address/).fill('House 12, Street 4, Model Town');
  await page.getByLabel(/^City/).fill('Lahore');
  await page.getByRole('button', { name: /Place order/ }).click();
  await expect(page).toHaveURL(/\/order\//, { timeout: 20_000 });

  const recovered = (await (
    await page.request.get(`/api/dashboard/stores/${store.id}/abandoned-checkouts?view=recovered`)
  ).json()) as { total: number; stats: { recovered: number } };
  expect(recovered.total).toBe(1);
  expect(recovered.stats.recovered).toBe(1);

  await page.goto('/dashboard/abandoned');
  await expect(page.getByRole('heading', { name: 'Abandoned carts' })).toBeVisible();
  await page.getByRole('button', { name: 'Recovered' }).click();
  await expect(page.getByText('Sana Malik')).toBeVisible();
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
});
