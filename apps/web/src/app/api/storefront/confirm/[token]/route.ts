import { serverEnv } from '@/lib/env';
import { jsonError, sameOrigin, storeHostOf } from '@/lib/customer-session';

/** Same-origin endpoint for the order confirmation link (fake order shield). */
async function forward(request: Request, token: string, init: RequestInit) {
  if (!/^[A-Za-z0-9_-]{20,48}$/.test(token)) return jsonError(404, 'not_found', 'Order not found');
  const forwardedFor = request.headers.get('x-forwarded-for') ?? '';
  try {
    const res = await fetch(`${serverEnv.apiUrl}/api/v1/public/confirm/${token}`, {
      ...init,
      headers: {
        'x-store-host': storeHostOf(request),
        ...(init.body ? { 'content-type': 'application/json' } : {}),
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
    return jsonError(503, 'service_unavailable', 'Please try again in a moment.');
  }
}

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  return forward(request, (await params).token, { method: 'GET' });
}

export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  if (!sameOrigin(request)) return jsonError(403, 'forbidden', 'Cross-site request blocked');
  const body = await request.text();
  if (body.length > 1024) return jsonError(413, 'bad_request', 'Request too large');
  return forward(request, (await params).token, { method: 'POST', body });
}
