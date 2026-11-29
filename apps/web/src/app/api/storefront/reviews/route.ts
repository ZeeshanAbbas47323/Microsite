import { serverEnv } from '@/lib/env';
import { customerTokenOf, jsonError, sameOrigin, storeHostOf } from '@/lib/customer-session';

/**
 * Same-origin product reviews endpoint for storefronts: GET loads more published reviews, POST
 * sends a new one (with the signed-in customer's session from the httpOnly cookie, if any).
 */
async function forward(request: Request, path: string, init: RequestInit) {
  const forwardedFor = request.headers.get('x-forwarded-for') ?? '';
  const token = customerTokenOf(request);
  try {
    const res = await fetch(`${serverEnv.apiUrl}/api/v1/public${path}`, {
      ...init,
      headers: {
        'x-store-host': storeHostOf(request),
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...(token && init.method === 'POST' ? { 'x-customer-token': token } : {}),
        ...(forwardedFor ? { 'x-forwarded-for': forwardedFor } : {}),
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    return new Response(await res.text(), {
      status: res.status,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    });
  } catch {
    return jsonError(
      503,
      'service_unavailable',
      'Reviews are unavailable right now. Please try again.',
    );
  }
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const productId = params.get('productId') ?? '';
  if (!productId || productId.length > 64) return jsonError(400, 'bad_request', 'Missing product');
  const query = new URLSearchParams();
  for (const key of ['page', 'pageSize', 'sort']) {
    const value = params.get(key);
    if (value) query.set(key, value.slice(0, 20));
  }
  return forward(request, `/products/${encodeURIComponent(productId)}/reviews?${query}`, {
    method: 'GET',
  });
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return jsonError(403, 'forbidden', 'Cross-site request blocked');
  const body = await request.text();
  if (body.length > 8 * 1024) return jsonError(413, 'bad_request', 'Request too large');
  return forward(request, '/reviews', { method: 'POST', body });
}
