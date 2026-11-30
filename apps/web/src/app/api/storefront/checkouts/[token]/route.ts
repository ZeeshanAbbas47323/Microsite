import { serverEnv } from '@/lib/env';
import { jsonError, storeHostOf } from '@/lib/customer-session';

/** The saved cart behind a recovery link. */
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[A-Za-z0-9_-]{20,48}$/.test(token)) return jsonError(404, 'not_found', 'Cart not found');
  try {
    const res = await fetch(`${serverEnv.apiUrl}/api/v1/public/checkouts/${token}`, {
      headers: { 'x-store-host': storeHostOf(request) },
      cache: 'no-store',
      signal: AbortSignal.timeout(8_000),
    });
    return new Response(await res.text(), {
      status: res.status,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    });
  } catch {
    return jsonError(503, 'service_unavailable', 'Please try again in a moment.');
  }
}
