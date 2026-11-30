import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ssoUrl, storeOrigin } from './helpers';

/** Loyalty: points on a member's order, a code from points, and a friend's referral discount. */
const run = Date.now().toString(36);

async function axe(page: Page) {
  return (
    await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  ).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
}

test('members earn points, make a code, and refer a friend', async ({ page, browser, baseURL }) => {
  test.setTimeout(90_000);
  const subdomain = `loyal-${run}`;
  await page.goto(await ssoUrl(subdomain));
  await page.waitForURL(/\/dashboard/);
  const session = (await (await page.request.get('/api/dashboard/auth/session')).json()) as {
    csrfToken: string;
  };
  const headers = { 'x-csrf-token': session.csrfToken };
  const created = await page.request.post('/api/dashboard/stores', {
    headers,
    data: {
      business: { name: 'Loyal Shop', tagline: 'Bags', description: 'Bags', category: 'fashion' },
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

  // The merchant switches the programme on.
  await page.goto('/dashboard/loyalty');
  await page.getByRole('switch', { name: 'Run a rewards programme' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  expect(await axe(page)).toEqual([]);

  // A member orders (signed in) and finds points in Rewards.
  const origin = storeOrigin(baseURL as string, subdomain);
  await page.goto(`${origin}/`);
  const reg = await page.request.post(`${origin}/api/storefront/account/register`, {
    headers: { origin },
    data: { name: 'Sana Malik', phone: '0301 2223334', password: 'secret-pass-1' },
  });
  expect(reg.status(), await reg.text()).toBe(201);
  const order = await page.request.post(`${origin}/api/storefront/checkout`, {
    headers: { 'idempotency-key': `loyal-${run}-order-abcdef`, origin },
    data: {
      customer: { name: 'Sana Malik', phone: '0301 2223334' },
      shipping: { address: 'House 12, Street 4, Model Town', city: 'Lahore' },
      items: [{ productId: 'p-1001', qty: 1 }],
    },
  });
  expect(order.status(), await order.text()).toBe(201);

  await page.goto(`${origin}/account`);
  await page.getByRole('button', { name: 'Rewards' }).click();
  await expect(page.getByText('90', { exact: true })).toBeVisible();
  const code = (await page.locator('p.font-mono').first().textContent())?.trim() ?? '';
  expect(code).toMatch(/^SANA/);
  expect(await axe(page)).toEqual([]);

  // A friend follows the referral link and gets money off their first order.
  const friend = await browser.newContext();
  const fp = await friend.newPage();
  await fp.goto(`${origin}/?ref=${code}`);
  await fp.goto(`${origin}/products/p-1003`);
  await fp.getByRole('button', { name: /Add to cart/ }).click();
  await fp.goto(`${origin}/checkout`);
  await fp.getByLabel(/Full name/).fill('Hina Raza');
  await fp.getByLabel(/Mobile number/).fill('0333 4445556');
  await expect(fp.getByText(code).first()).toBeVisible({ timeout: 10_000 });
  await friend.close();
});
