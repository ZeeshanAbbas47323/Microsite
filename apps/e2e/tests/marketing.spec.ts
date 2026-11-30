import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ssoUrl, storeOrigin } from './helpers';

/** Marketing: a bio-link order, a WhatsApp campaign to that customer, and the social kit. */
const run = Date.now().toString(36);

async function axe(page: Page) {
  return (
    await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  ).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
}

test('link in bio, WhatsApp campaign and social kit', async ({ page, baseURL }) => {
  const subdomain = `mkt-${run}`;
  await page.goto(await ssoUrl(subdomain));
  await page.waitForURL(/\/dashboard/);
  const session = (await (await page.request.get('/api/dashboard/auth/session')).json()) as {
    csrfToken: string;
  };
  const headers = { 'x-csrf-token': session.csrfToken };
  const created = await page.request.post('/api/dashboard/stores', {
    headers,
    data: {
      business: { name: 'Mkt Shop', tagline: 'Bags', description: 'Bags', category: 'fashion' },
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

  // A shopper taps the Instagram bio link and orders.
  const origin = storeOrigin(baseURL as string, subdomain);
  await expect(async () => {
    await page.goto(`${origin}/links?utm_source=instagram&utm_medium=bio&utm_campaign=bio`);
    await expect(page.getByRole('heading', { name: 'Mkt Shop', level: 1 })).toBeVisible({
      timeout: 1000,
    });
  }).toPass({ timeout: 30_000 });
  await expect(page.getByRole('link', { name: 'Shop all products' })).toBeVisible();
  expect(await axe(page)).toEqual([]);
  await page.getByRole('link', { name: /Leather Tote Bag/ }).click();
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

  // WhatsApp campaign to that customer.
  await page.goto('/dashboard/campaigns');
  await page.getByRole('button', { name: 'New campaign' }).click();
  await page
    .getByRole('radio', { name: /Said yes to offers|All customers/ })
    .first()
    .click();
  await page.getByLabel('Message').fill('Salam {name}! {store} par naya maal aa gaya hai: {link}');
  await expect(page.getByText(/Salam Ayesha! Mkt Shop par naya maal/)).toBeVisible();
  await page.getByLabel(/Campaign name/).fill('New arrivals');
  expect(await axe(page)).toEqual([]);
  await page.getByRole('button', { name: 'Create list of 1' }).click();
  const campaign = page.getByRole('region', { name: 'Campaign New arrivals' });
  await expect(campaign.getByText('0 of 1')).toBeVisible();
  // WhatsApp opens in a new tab; keep the test offline and check where it was going.
  await page.context().route('https://wa.me/**', (route) => route.abort());
  const opened = page
    .context()
    .waitForEvent('request', (r) => r.url().startsWith('https://wa.me/'));
  await campaign.getByRole('button', { name: /Send on WhatsApp \(1 of 1\)/ }).click();
  expect(decodeURIComponent((await opened).url())).toContain('utm_campaign=wa-new-arrivals');
  await expect(campaign.getByText('1 of 1')).toBeVisible();
  expect(await axe(page)).toEqual([]);

  // Social kit: the bio-link order shows under What sold; a post and caption for a product.
  await page.goto('/dashboard/social');
  const sold = page.getByRole('region', { name: 'What sold' });
  await expect(sold.getByText('Link in bio')).toBeVisible();
  await expect(page.getByRole('img', { name: /Post image for/ })).toBeVisible();
  await page.getByRole('button', { name: 'Story' }).click();
  await expect(page.getByRole('img', { name: /Story image for/ })).toBeVisible();
  await page.getByRole('button', { name: 'Write caption' }).click();
  await expect(page.locator('code').filter({ hasText: 'utm_campaign=post-' })).toBeVisible({
    timeout: 40_000,
  });
  expect(await axe(page)).toEqual([]);
});
