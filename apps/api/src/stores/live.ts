import type { Redis } from 'ioredis';
import { migrateSiteConfig } from '@microstore/site-schema';
import { z } from 'zod';
import type { CatalogService } from '../catalog/catalog-service';
import type { Db } from '../db';
import { karachiDay } from './analytics';
import type { StoreService } from './store-service';

/** A browser counts as "on the store now" for this long after its last page view or ping. */
export const PRESENCE_SECONDS = 5 * 60;

export const presenceSchema = z.object({
  /** Random id kept in the visitor's session storage; nothing else about them is stored. */
  sid: z
    .string()
    .regex(/^[A-Za-z0-9_-]{8,64}$/)
    .optional(),
  path: z.string().max(200).optional(),
});

const key = (storeId: string) => `live:${storeId}`;
const pathKey = (storeId: string) => `live:${storeId}:paths`;

/**
 * "Live Sales Room": what is happening on a store right now — today's sales, the newest orders,
 * where they come from, and how many people are browsing (and which pages).
 */
export class LiveService {
  constructor(
    private readonly db: Db,
    private readonly stores: StoreService,
    private readonly catalog: CatalogService,
    private readonly redis: Redis | null,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Marks a visitor as present (called from the storefront beacon). */
  async touch(storeId: string, raw: unknown) {
    const parsed = presenceSchema.safeParse(raw);
    if (!this.redis || !parsed.success || !parsed.data.sid) return;
    const { sid, path } = parsed.data;
    const at = this.now().getTime();
    const cleanPath = (path ?? '/').split('?')[0]?.slice(0, 200) || '/';
    await this.redis
      .multi()
      .zadd(key(storeId), at, sid)
      .hset(pathKey(storeId), sid, cleanPath)
      .zremrangebyscore(key(storeId), 0, at - PRESENCE_SECONDS * 1000)
      .expire(key(storeId), PRESENCE_SECONDS * 2)
      .expire(pathKey(storeId), PRESENCE_SECONDS * 2)
      .exec()
      .catch(() => undefined);
  }

  private async presence(store: { id: string; getorioTenantId: string }) {
    if (!this.redis)
      return { now: 0, pages: [] as { label: string; path: string; count: number }[] };
    const since = this.now().getTime() - PRESENCE_SECONDS * 1000;
    const sids = await this.redis.zrangebyscore(key(store.id), since, '+inf').catch(() => []);
    if (!sids.length) return { now: 0, pages: [] };
    const paths = await this.redis.hmget(pathKey(store.id), ...sids).catch(() => []);
    const counts = new Map<string, number>();
    for (const p of paths) {
      const path = p ?? '/';
      counts.set(path, (counts.get(path) ?? 0) + 1);
    }
    const pages = await Promise.all(
      [...counts]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(async ([path, count]) => ({ path, count, label: await this.label(store, path) })),
    );
    return { now: sids.length, pages };
  }

  /** A page path in words: "Home", "Checkout", or the product's name. */
  private async label(store: { getorioTenantId: string }, path: string) {
    const fixed: Record<string, string> = {
      '/': 'Home',
      '/products': 'All products',
      '/cart': 'Cart',
      '/checkout': 'Checkout',
      '/about': 'About us',
      '/contact': 'Contact',
      '/track': 'Track order',
      '/account': 'Account',
    };
    if (fixed[path]) return fixed[path];
    if (path.startsWith('/order')) return 'Order confirmed';
    const product = /^\/products\/([^/]+)$/.exec(path)?.[1];
    if (product) {
      const found = await this.catalog
        .find(store.getorioTenantId, decodeURIComponent(product))
        .catch(() => null);
      return found?.name ?? 'A product';
    }
    return path;
  }

  async snapshot(tenantId: string, storeId: string) {
    const store = await this.stores.get(tenantId, storeId);
    const raw = await this.db.store.findUnique({
      where: { id: storeId },
      select: { publishedConfig: true, draftConfig: true },
    });
    let city = '';
    try {
      city = migrateSiteConfig(raw?.publishedConfig ?? raw?.draftConfig).business.contact.city;
    } catch {
      // an unreadable config only loses the arcs' starting point
    }
    const now = this.now();
    const day = karachiDay(now);
    const dayStart = new Date(`${day}T00:00:00+05:00`);
    const yesterdayStart = new Date(dayStart.getTime() - 86_400_000);
    const sameTimeYesterday = new Date(now.getTime() - 86_400_000);
    const monthStart = new Date(dayStart.getTime() - 29 * 86_400_000);
    const live = { storeId, status: { not: 'cancelled' as const } };

    const [today, yesterday, recent, cities, visits, todaysItems, presence] = await Promise.all([
      this.db.order.aggregate({
        where: { ...live, createdAt: { gte: dayStart } },
        _sum: { total: true },
        _count: { _all: true },
      }),
      this.db.order.aggregate({
        where: { ...live, createdAt: { gte: yesterdayStart, lt: sameTimeYesterday } },
        _sum: { total: true },
        _count: { _all: true },
      }),
      this.db.order.findMany({
        where: live,
        orderBy: { createdAt: 'desc' },
        take: 15,
        select: {
          id: true,
          orderRef: true,
          customerName: true,
          city: true,
          total: true,
          currency: true,
          createdAt: true,
          items: { select: { nameSnapshot: true, qty: true } },
        },
      }),
      this.db.order.groupBy({
        by: ['city'],
        where: { ...live, createdAt: { gte: monthStart } },
        _count: { _all: true },
        _sum: { total: true },
      }),
      this.db.storeDailyStat.findUnique({
        where: { storeId_day: { storeId, day: new Date(`${day}T00:00:00.000Z`) } },
        select: { visits: true },
      }),
      this.db.orderItem.findMany({
        where: { order: { ...live, createdAt: { gte: dayStart } } },
        select: { getorioProductId: true, nameSnapshot: true, qty: true, lineTotal: true },
      }),
      this.presence({ id: storeId, getorioTenantId: tenantId }),
    ]);

    const top = new Map<string, { name: string; qty: number; sales: number }>();
    for (const i of todaysItems) {
      const t = top.get(i.getorioProductId) ?? { name: i.nameSnapshot, qty: 0, sales: 0 };
      t.qty += i.qty;
      t.sales += Number(i.lineTotal);
      top.set(i.getorioProductId, t);
    }
    const sales = Number(today._sum.total ?? 0);
    const orders = today._count._all;
    return {
      store: { name: store.name, currency: store.currency, url: store.url, city },
      serverTime: now.toISOString(),
      today: {
        sales: sales.toFixed(2),
        orders,
        averageOrder: orders ? (sales / orders).toFixed(2) : '0.00',
        visits: visits?.visits ?? 0,
        conversion: visits?.visits ? Math.round((orders / visits.visits) * 1000) / 10 : 0,
      },
      yesterdaySoFar: {
        sales: Number(yesterday._sum.total ?? 0).toFixed(2),
        orders: yesterday._count._all,
      },
      visitorsNow: presence.now,
      pagesNow: presence.pages,
      recentOrders: recent.map((o) => ({
        id: o.id,
        orderRef: o.orderRef,
        // First name only: this screen may be on a big display.
        customer: o.customerName.trim().split(/\s+/)[0] ?? '',
        city: o.city,
        total: o.total.toFixed(2),
        currency: o.currency,
        items: o.items.reduce((n, i) => n + i.qty, 0),
        firstItem: o.items[0]?.nameSnapshot ?? null,
        createdAt: o.createdAt.toISOString(),
      })),
      cities: cities
        .map((c) => ({
          city: c.city,
          orders: c._count._all,
          sales: Number(c._sum.total ?? 0).toFixed(2),
        }))
        .sort((a, b) => b.orders - a.orders)
        .slice(0, 30),
      topProducts: [...top.values()]
        .sort((a, b) => b.qty - a.qty)
        .slice(0, 5)
        .map((t) => ({ ...t, sales: t.sales.toFixed(2) })),
    };
  }
}
