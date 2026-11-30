import type { Db } from '../db';
import type { Store } from '../generated/prisma/client';
import { toPublicProduct, type CatalogService } from './catalog-service';

const LOOKBACK_DAYS = 180;

/**
 * "Frequently bought together": products that shared an order with the given ones in this store
 * (last six months), then in-stock products from the same categories, then featured ones.
 */
export class RecommendationService {
  constructor(
    private readonly db: Db,
    private readonly catalog: CatalogService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async together(store: Store, ids: string[], limit = 4) {
    const wanted = [...new Set(ids)].slice(0, 20);
    if (!wanted.length) return [];
    const { items: catalog } = await this.catalog.list(store.getorioTenantId, {
      page: 1,
      pageSize: 1000,
      sort: 'featured',
    });
    const byId = new Map(catalog.map((p) => [p.id, p]));
    const exclude = new Set(wanted);
    const inStock = (p: (typeof catalog)[number]) => {
      const variants = p.variants.filter((v) => v.active);
      return variants.length ? variants.some((v) => v.stockQty > 0) : p.stockQty > 0;
    };

    // Orders that contained any of the wanted products...
    const since = new Date(this.now().getTime() - LOOKBACK_DAYS * 86_400_000);
    const withThem = await this.db.orderItem.findMany({
      where: {
        getorioProductId: { in: wanted },
        order: { storeId: store.id, status: { not: 'cancelled' }, createdAt: { gte: since } },
      },
      select: { orderId: true },
      take: 2000,
    });
    // ...and what else was in them, most often first.
    const picks: string[] = [];
    if (withThem.length) {
      const pairs = await this.db.orderItem.groupBy({
        by: ['getorioProductId'],
        where: {
          orderId: { in: [...new Set(withThem.map((i) => i.orderId))] },
          getorioProductId: { notIn: wanted },
        },
        _count: { _all: true },
        orderBy: { _count: { getorioProductId: 'desc' } },
        take: 20,
      });
      for (const p of pairs) {
        const product = byId.get(p.getorioProductId);
        if (product && inStock(product)) picks.push(product.id);
      }
    }

    // Fill up with the same categories, then featured products.
    const categories = new Set(
      wanted.map((id) => byId.get(id)?.category?.id).filter((c): c is string => Boolean(c)),
    );
    for (const p of catalog) {
      if (picks.length >= limit) break;
      if (
        !exclude.has(p.id) &&
        !picks.includes(p.id) &&
        p.category &&
        categories.has(p.category.id) &&
        inStock(p)
      )
        picks.push(p.id);
    }
    for (const p of catalog) {
      if (picks.length >= limit) break;
      if (!exclude.has(p.id) && !picks.includes(p.id) && p.microstore.featured && inStock(p))
        picks.push(p.id);
    }

    return picks
      .slice(0, limit)
      .map((id) => byId.get(id))
      .filter((p): p is NonNullable<typeof p> => Boolean(p))
      .map(toPublicProduct);
  }
}
