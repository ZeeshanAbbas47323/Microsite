import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppDeps } from '../app';
import { authOf, requireAuth } from '../auth/plugin';

const storeParams = z.object({ id: z.uuid() });
const reviewParams = z.object({ id: z.uuid(), rid: z.uuid() });

/** Dashboard: product reviews (list, by product, publish / hide / reply / delete). */
export async function reviewRoutes(app: FastifyInstance, deps: AppDeps) {
  app.addHook('preHandler', requireAuth);

  app.get('/stores/:id/reviews', async (request) => {
    const { id } = storeParams.parse(request.params);
    return deps.reviews.list(authOf(request).getorioTenantId, id, request.query);
  });

  app.get('/stores/:id/reviews/products', async (request) => {
    const { id } = storeParams.parse(request.params);
    return deps.reviews.products(authOf(request).getorioTenantId, id);
  });

  app.post('/stores/:id/reviews/bulk', async (request) => {
    const { id } = storeParams.parse(request.params);
    return deps.reviews.bulk(authOf(request), id, request.body);
  });

  app.patch('/stores/:id/reviews/:rid', async (request) => {
    const { id, rid } = reviewParams.parse(request.params);
    return { review: await deps.reviews.update(authOf(request), id, rid, request.body) };
  });

  app.delete('/stores/:id/reviews/:rid', async (request, reply) => {
    const { id, rid } = reviewParams.parse(request.params);
    await deps.reviews.remove(authOf(request), id, rid);
    return reply.status(204).send();
  });
}
