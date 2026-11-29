import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ssoUrl, storeOrigin } from './helpers';

/**
 * Product reviews end to end: a shopper writes a review on the product page, the merchant
 * publishes and answers it in Dashboard → Reviews, and it shows on the product with its stars.
 */
const run = Date.now().toString(36);
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

async function axe(page: Page, exclude?: string) {
  const builder = new AxeBuilder({ page }).withTags(WCAG);
  if (exclude) builder.exclude(exclude);
  return (await builder.analyze()).violations.map(
    (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
  );
}

test('shopper reviews a product, merchant publishes and replies', async ({ page, baseURL }) => {
  test.setTimeout(90_000);
  const subdomain = `reviews-${run}`;
  await page.goto(await ssoUrl(subdomain));
  await page.waitForURL(/\/dashboard/);
  const session = (await (await page.request.get('/api/dashboard/auth/session')).json()) as {
    csrfToken: string;
  };
  const headers = { 'x-csrf-token': session.csrfToken };
  const created = await page.request.post('/api/dashboard/stores', {
    headers,
    data: {
      business: {
        name: 'Review Shop',
        tagline: 'Shoes',
        description: 'Shoes',
        category: 'fashion',
      },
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
      layoutId: 'classic-01',
      subdomain,
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { store } = (await created.json()) as { store: { id: string } };
  expect(
    (await page.request.post(`/api/dashboard/stores/${store.id}/publish`, { headers })).ok(),
  ).toBe(true);

  // Shopper writes a review.
  const origin = storeOrigin(baseURL as string, subdomain);
  await page.goto(`${origin}/products/p-1004`);
  await expect(page.getByRole('heading', { name: 'Customer reviews' })).toBeVisible();
  await expect(page.getByText('No reviews yet')).toBeVisible();
  await page.getByRole('button', { name: 'Write a review' }).click();
  await page
    .locator('label')
    .filter({ has: page.getByRole('radio', { name: '4 stars' }) })
    .click();
  await expect(page.getByRole('radio', { name: '4 stars' })).toBeChecked();
  await page.getByLabel('Your name').fill('Hina R.');
  await page.getByLabel('Title').fill('Fits perfectly');
  await page
    .getByLabel('Your review')
    .fill('Soft leather and the size was just right. Lovely work.');
  expect(await axe(page)).toEqual([]);
  await page.getByRole('button', { name: 'Submit review' }).click();
  await expect(page.getByRole('status')).toContainText('once the store has checked it');

  // Merchant publishes and replies.
  await page.goto('/dashboard/reviews');
  await expect(page.getByRole('heading', { name: 'Reviews', level: 1 })).toBeVisible();
  await expect(page.getByText('Fits perfectly')).toBeVisible();
  await page.getByRole('button', { name: 'Reply' }).click();
  await page.getByLabel('Public reply').fill('Thank you Hina!');
  await page.getByRole('button', { name: 'Save reply' }).click();
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.getByText('Published', { exact: true }).last()).toBeVisible();
  await page.getByRole('tab', { name: /By product/ }).click();
  await expect(page.getByRole('button', { name: /Classic Khussa/ })).toBeVisible();
  expect(await axe(page)).toEqual([]);

  // Live on the product page, with stars under the title and in the reviews block.
  await expect(async () => {
    await page.goto(`${origin}/products/p-1004`);
    await expect(page.getByText('Fits perfectly')).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  await expect(page.getByRole('link', { name: /4\.0 · 1 review/ })).toBeVisible();
  await expect(page.getByText('Reply from Review Shop')).toBeVisible();
  await expect(page.getByText('Thank you Hina!')).toBeVisible();
  expect(await axe(page)).toEqual([]);
});
