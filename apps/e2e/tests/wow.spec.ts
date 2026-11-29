import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ssoUrl, storeOrigin } from './helpers';

/**
 * Demo features: the Live Sales Room celebrates a new order, the storefront AI assistant answers
 * with real products, and the design editor takes a spoken command.
 */
const run = Date.now().toString(36);
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

async function axe(page: Page) {
  return (await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map(
    (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
  );
}

async function newStore(page: Page, subdomain: string) {
  await page.goto(await ssoUrl(subdomain));
  await page.waitForURL(/\/dashboard/);
  const session = (await (await page.request.get('/api/dashboard/auth/session')).json()) as {
    csrfToken: string;
  };
  const headers = { 'x-csrf-token': session.csrfToken };
  const created = await page.request.post('/api/dashboard/stores', {
    headers,
    data: {
      business: { name: 'Wow Shop', tagline: 'Bags', description: 'Bags', category: 'fashion' },
      branding: {
        logoUrl: '',
        primaryColor: '#1a73e8',
        secondaryColor: '#fbbc04',
        fontFamily: 'Poppins',
      },
      contact: {
        phone: '0300 1234567',
        whatsapp: '0300 1234567',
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
  return store.id;
}

test('live sales room celebrates a new order', async ({ page, baseURL }) => {
  const subdomain = `live-${run}`;
  await newStore(page, subdomain);
  await page.goto('/dashboard/live');
  await expect(page.getByText('LIVE', { exact: true })).toBeVisible();
  await expect(page.getByText('Waiting for the first order')).toBeVisible();
  expect(await axe(page)).toEqual([]);

  const origin = storeOrigin(baseURL as string, subdomain);
  const order = await page.request.post(`${origin}/api/storefront/checkout`, {
    headers: { 'idempotency-key': `wow-${run}-order-abcdef`, origin },
    data: {
      customer: { name: 'Hina Raza', phone: '0300 7654321' },
      shipping: { address: 'House 1, Street 2, Gulberg', city: 'Lahore' },
      items: [{ productId: 'p-1001', qty: 1 }],
    },
  });
  expect(order.status(), await order.text()).toBe(201);

  await expect(page.getByText('New order from Lahore')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Hina · Lahore')).toBeVisible();
  await expect(page.getByText('Lahore · 1')).toBeVisible();
});

test('storefront assistant answers with products', async ({ page, baseURL }) => {
  test.setTimeout(90_000);
  const subdomain = `ai-${run}`;
  await newStore(page, subdomain);
  await page.goto(`${storeOrigin(baseURL as string, subdomain)}/`);
  await page.getByRole('button', { name: 'Ask us: AI shopping assistant' }).click();
  const chat = page.getByRole('dialog', { name: /Wow Shop assistant/ });
  await expect(chat).toBeVisible();
  expect(await axe(page)).toEqual([]);
  await chat.getByLabel('Your question').fill('Show me a bag under Rs 5000');
  await chat.getByRole('button', { name: 'Send' }).click();
  // A reply (from the real model or the stub) and a product card with a real price.
  await expect(chat.getByRole('list', { name: 'Suggested products' })).toBeVisible({
    timeout: 60_000,
  });
  await expect(chat.getByText(/Rs\s?[\d,]+/).first()).toBeVisible();
});

test('design editor takes a spoken command', async ({ page }) => {
  // A stand-in for the browser's speech recognition: "hears" one sentence.
  await page.addInitScript(() => {
    class FakeRecognition {
      lang = '';
      interimResults = false;
      continuous = false;
      maxAlternatives = 1;
      onresult: ((e: unknown) => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      start() {
        setTimeout(() => {
          const result = Object.assign([{ transcript: 'navbar ka rang dark blue kar do' }], {
            isFinal: true,
          });
          this.onresult?.({ resultIndex: 0, results: [result] });
          this.onend?.();
        }, 300);
      }
      stop() {}
      abort() {}
    }
    const w = window as unknown as { SpeechRecognition: unknown; webkitSpeechRecognition: unknown };
    w.SpeechRecognition = FakeRecognition;
    w.webkitSpeechRecognition = FakeRecognition;
  });
  await newStore(page, `voice-${run}`);
  await page.goto('/dashboard/design');
  await expect(page.getByRole('tab', { name: 'Sections' })).toBeVisible();
  await page.getByRole('button', { name: 'Speak a change' }).first().click();
  await expect(page.getByLabel('Describe a design change')).toHaveValue(
    'navbar ka rang dark blue kar do',
  );
});
