import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppDeps } from '../app';
import { authOf, requireAuth } from '../auth/plugin';
import { ORDER_SORTS } from '../orders/merchant-orders';
import { createPreviewToken } from '../public/preview';

const storeParams = z.object({ id: z.uuid() });

/** Merchant products (FR-6.4), orders (FR-6.5) and draft preview links (FR-4.5). */
export async function merchantCommerceRoutes(app: FastifyInstance, deps: AppDeps) {
  app.addHook('preHandler', requireAuth);

  app.get('/stores/:id/products', async (request) => {
    const { id } = storeParams.parse(request.params);
    const q = z
      .object({
        page: z.coerce.number().int().min(1).default(1),
        pageSize: z.coerce.number().int().min(1).max(100).default(25),
        search: z.string().trim().max(100).optional(),
      })
      .parse(request.query);
    return deps.merchantProducts.list(authOf(request).getorioTenantId, id, q);
  });

  app.patch('/stores/:id/products/:pid', async (request) => {
    const { id, pid } = z
      .object({ id: z.uuid(), pid: z.string().min(1).max(64) })
      .parse(request.params);
    const flags = z
      .strictObject({ visible: z.boolean().optional(), featured: z.boolean().optional() })
      .refine((f) => f.visible !== undefined || f.featured !== undefined, {
        error: 'Nothing to update',
      })
      .parse(request.body);
    return { product: await deps.merchantProducts.setFlags(authOf(request), id, pid, flags) };
  });

  app.get('/stores/:id/orders', async (request) => {
    const { id } = storeParams.parse(request.params);
    const q = z
      .object({
        page: z.coerce.number().int().min(1).default(1),
        pageSize: z.coerce.number().int().min(1).max(100).default(25),
        status: z
          .enum(['pending_sync', 'synced', 'sync_failed', 'cancelled', 'on_hold'])
          .optional(),
        risk: z.enum(['high', 'medium', 'low']).optional(),
        search: z.string().max(100).optional(),
        sort: z.enum(ORDER_SORTS).optional(),
        dir: z.enum(['asc', 'desc']).optional(),
        from: z.iso.date().optional(),
        to: z.iso.date().optional(),
      })
      .parse(request.query);
    return deps.merchantOrders.list(authOf(request).getorioTenantId, id, q);
  });

  app.get('/stores/:id/orders/:oid', async (request) => {
    const { id, oid } = z.object({ id: z.uuid(), oid: z.uuid() }).parse(request.params);
    return { order: await deps.merchantOrders.get(authOf(request).getorioTenantId, id, oid) };
  });

  // Fake order shield
  app.post('/stores/:id/orders/:oid/confirm-link', async (request) => {
    const { id, oid } = z.object({ id: z.uuid(), oid: z.uuid() }).parse(request.params);
    return deps.shield.confirmLink(authOf(request).getorioTenantId, id, oid);
  });

  app.post('/stores/:id/orders/:oid/decision', async (request) => {
    const { id, oid } = z.object({ id: z.uuid(), oid: z.uuid() }).parse(request.params);
    await deps.shield.decide(authOf(request), id, oid, request.body);
    return { order: await deps.merchantOrders.get(authOf(request).getorioTenantId, id, oid) };
  });

  // Loyalty programme
  app.get('/stores/:id/loyalty', async (request) => {
    const { id } = storeParams.parse(request.params);
    return deps.loyalty.overview(authOf(request).getorioTenantId, id);
  });

  // Flash sales
  app.get('/stores/:id/sales', async (request) => {
    const { id } = storeParams.parse(request.params);
    return deps.sales.list(authOf(request).getorioTenantId, id);
  });
  app.post('/stores/:id/sales', async (request, reply) => {
    const { id } = storeParams.parse(request.params);
    return reply
      .status(201)
      .send({ sale: await deps.sales.create(authOf(request), id, request.body) });
  });
  app.patch('/stores/:id/sales/:sid', async (request) => {
    const { id, sid } = z.object({ id: z.uuid(), sid: z.uuid() }).parse(request.params);
    return { sale: await deps.sales.update(authOf(request), id, sid, request.body) };
  });
  app.delete('/stores/:id/sales/:sid', async (request, reply) => {
    const { id, sid } = z.object({ id: z.uuid(), sid: z.uuid() }).parse(request.params);
    await deps.sales.remove(authOf(request), id, sid);
    return reply.status(204).send();
  });

  // WhatsApp broadcast campaigns
  const campaignParams = z.object({ id: z.uuid(), cid: z.uuid() });
  app.get('/stores/:id/campaigns', async (request) => {
    const { id } = storeParams.parse(request.params);
    return deps.campaigns.overview(authOf(request).getorioTenantId, id);
  });
  app.post(
    '/stores/:id/campaigns/draft',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request) => {
      const { id } = storeParams.parse(request.params);
      return deps.campaigns.draft(authOf(request).getorioTenantId, id, request.body);
    },
  );
  app.post('/stores/:id/campaigns', async (request, reply) => {
    const { id } = storeParams.parse(request.params);
    return reply
      .status(201)
      .send(await deps.campaigns.create(authOf(request).getorioTenantId, id, request.body));
  });
  app.get('/stores/:id/campaigns/:cid', async (request) => {
    const { id, cid } = campaignParams.parse(request.params);
    return { campaign: await deps.campaigns.detail(authOf(request).getorioTenantId, id, cid) };
  });
  app.post('/stores/:id/campaigns/:cid/recipients/:rid/sent', async (request) => {
    const { id, cid, rid } = campaignParams.extend({ rid: z.uuid() }).parse(request.params);
    return deps.campaigns.markSent(authOf(request).getorioTenantId, id, cid, rid);
  });
  app.delete('/stores/:id/campaigns/:cid', async (request, reply) => {
    const { id, cid } = campaignParams.parse(request.params);
    await deps.campaigns.remove(authOf(request).getorioTenantId, id, cid);
    return reply.status(204).send();
  });

  // Social commerce kit
  app.post(
    '/stores/:id/social/caption',
    { config: { rateLimit: { max: 15, timeWindow: '1 minute' } } },
    async (request) => {
      const { id } = storeParams.parse(request.params);
      return deps.social.caption(authOf(request).getorioTenantId, id, request.body);
    },
  );
  app.get('/stores/:id/social', async (request) => {
    const { id } = storeParams.parse(request.params);
    return deps.social.performance(authOf(request).getorioTenantId, id);
  });

  // Abandoned cart recovery
  app.get('/stores/:id/abandoned-checkouts', async (request) => {
    const { id } = storeParams.parse(request.params);
    return deps.abandoned.list(authOf(request).getorioTenantId, id, request.query);
  });

  app.post('/stores/:id/abandoned-checkouts/:cid/reminder', async (request) => {
    const { id, cid } = z.object({ id: z.uuid(), cid: z.uuid() }).parse(request.params);
    return deps.abandoned.remind(authOf(request), id, cid, request.body);
  });

  app.get('/stores/:id/blocked-phones', async (request) => {
    const { id } = storeParams.parse(request.params);
    return deps.shield.blocked(authOf(request).getorioTenantId, id);
  });

  app.post('/stores/:id/blocked-phones', async (request, reply) => {
    const { id } = storeParams.parse(request.params);
    return reply
      .status(201)
      .send({ blocked: await deps.shield.block(authOf(request), id, request.body) });
  });

  app.delete('/stores/:id/blocked-phones/:bid', async (request, reply) => {
    const { id, bid } = z.object({ id: z.uuid(), bid: z.uuid() }).parse(request.params);
    await deps.shield.unblock(authOf(request), id, bid);
    return reply.status(204).send();
  });

  app.post('/stores/:id/orders/:oid/retry-sync', async (request) => {
    const { id, oid } = z.object({ id: z.uuid(), oid: z.uuid() }).parse(request.params);
    return { order: await deps.merchantOrders.retrySync(authOf(request).getorioTenantId, id, oid) };
  });

  // Live Sales Room: polled every few seconds by the dashboard.
  app.get('/stores/:id/live', async (request, reply) => {
    const { id } = storeParams.parse(request.params);
    reply.header('cache-control', 'no-store');
    return deps.live.snapshot(authOf(request).getorioTenantId, id);
  });

  app.post('/stores/:id/preview-token', async (request) => {
    const { id } = storeParams.parse(request.params);
    const store = await deps.stores.get(authOf(request).getorioTenantId, id);
    const preview = createPreviewToken(deps.previewSecret, store.id);
    return {
      ...preview,
      url: store.url ? `${store.url}/?preview=${encodeURIComponent(preview.token)}` : null,
    };
  });
}
