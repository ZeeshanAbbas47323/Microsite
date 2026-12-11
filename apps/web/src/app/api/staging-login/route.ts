import { stagingLogin } from '@/lib/dev-login';
import { dashboardHosts } from '@/lib/env';

const noStore = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex' };

/**
 * Staging sign-in link: `GET /api/staging-login?key=<STAGING_LOGIN_KEY>` on the dashboard host.
 * Optional `tenant`, `user`, `role` pick the account (default: the demo merchant); `go=1` signs in
 * straight away instead of answering with the link. See `stagingLogin` for the rules.
 */
export function GET(request: Request) {
  const url = new URL(request.url);
  const hostHeader = request.headers.get('host') ?? '';
  const host = hostHeader.toLowerCase().replace(/:\d+$/, '');
  if (!dashboardHosts.includes(host))
    return Response.json({ error: 'Not found' }, { status: 404, headers: noStore });

  const result = stagingLogin(url);
  if (result.status !== 200)
    return Response.json({ error: result.error }, { status: result.status, headers: noStore });

  const proto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() || 'http';
  const link = `${proto}://${hostHeader}/sso?token=${result.token}`;
  if (url.searchParams.get('go') === '1')
    return new Response(null, { status: 303, headers: { ...noStore, location: link } });
  return Response.json(
    { url: link, expiresInSeconds: 60, singleUse: true, account: result.claims },
    { headers: noStore },
  );
}
