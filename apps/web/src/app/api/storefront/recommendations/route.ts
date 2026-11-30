import { serverEnv } from '@/lib/env';
import { jsonError, storeHostOf } from '@/lib/customer-session';

/** "Customers also bought" for the cart (client side). */
export async function GET(request: Request) {
  const ids = (new URL(request.url).searchParams.get('ids') ?? '').slice(0, 1400);
  if (!ids) return Response.json({ items: [] });
  try {
    const res = await fetch(
      `${serverEnv.apiUrl}/api/v1/public/recommendations?ids=${encodeURIComponent(ids)}&limit=4`,
      { headers: { 'x-store-host': storeHostOf(request) }, signal: AbortSignal.timeout(8_000) },
    );
    return new Response(await res.text(), {
      status: res.status,
      headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=60' },
    });
  } catch {
    return jsonError(503, 'service_unavailable', 'Not available');
  }
}
