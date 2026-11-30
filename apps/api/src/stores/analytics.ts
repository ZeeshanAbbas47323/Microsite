import { Prisma } from '../generated/prisma/client';
import type { Db } from '../db';
import type { StoreService } from './store-service';

/** Pakistan Standard Time has no daylight saving, so a fixed offset is exact. */
const PKT_OFFSET_MS = 5 * 60 * 60 * 1000;

/** Calendar day in Pakistan (YYYY-MM-DD) for an instant. */
export function karachiDay(at: Date): string {
  return new Date(at.getTime() + PKT_OFFSET_MS).toISOString().slice(0, 10);
}

/** Crawlers and link previews are not visits. */
const BOT_UA = /bot|crawl|spider|slurp|facebookexternalhit|whatsapp|preview|lighthouse/i;

export const ANALYTICS_RANGES = [7, 30, 90] as const;

/** Where a shopper's session came from. The storefront classifies; we only accept this list. */
export const TRAFFIC_SOURCES = [
  'instagram',
  'facebook',
  'tiktok',
  'whatsapp',
  'google',
  'youtube',
  'twitter',
  'email',
  'direct',
  'other',
] as const;
export type TrafficSource = (typeof TRAFFIC_SOURCES)[number];
export const FUNNEL_EVENTS = ['product', 'cart', 'checkout'] as const;
export type FunnelEvent = (typeof FUNNEL_EVENTS)[number];

export function trafficSource(value: unknown): TrafficSource | null {
  return typeof value === 'string' && (TRAFFIC_SOURCES as readonly string[]).includes(value)
    ? (value as TrafficSource)
    : null;
}

/** Counts an order (and its value) for the source its session came from. */
/** utm_campaign as a short lower-case slug (letters, digits, dashes), or null. */
export function campaignSlug(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  return slug || null;
}

export async function recordSourceOrder(
  db: Db,
  store: { id: string; getorioTenantId: string },
  source: TrafficSource,
  total: string,
  now = new Date(),
) {
  const day = karachiDay(now);
  await db.$executeRaw`
    INSERT INTO store_source_stats (store_id, getorio_tenant_id, day, source, visits, orders, revenue, updated_at)
    VALUES (${store.id}, ${store.getorioTenantId}, ${day}, ${source}, 0, 1, ${total}, NOW(3))
    ON DUPLICATE KEY UPDATE orders = orders + 1, revenue = revenue + VALUES(revenue), updated_at = NOW(3)`;
}

export interface AnalyticsDay {
  date: string;
  visits: number;
  pageViews: number;
  orders: number;
  revenue: string;
}

/**
 * Phase 3 analytics: visits, page views, orders and conversion per store and day. Visits are
 * counted from a storefront beacon (one per browser session); nothing about the visitor is kept.
 */
export class AnalyticsService {
  constructor(
    private readonly db: Db,
    private readonly stores: StoreService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Returns false when the hit was ignored (bot). */
  async recordPageView(
    store: { id: string; getorioTenantId: string },
    { newVisit, userAgent }: { newVisit: boolean; userAgent: string | undefined },
  ): Promise<boolean> {
    if (!userAgent || BOT_UA.test(userAgent)) return false;
    const day = karachiDay(this.now());
    const visits = newVisit ? 1 : 0;
    // Single statement so concurrent hits never race on the first row of the day.
    await this.db.$executeRaw`
      INSERT INTO store_daily_stats (store_id, getorio_tenant_id, day, visits, page_views, updated_at)
      VALUES (${store.id}, ${store.getorioTenantId}, ${day}, ${visits}, 1, NOW(3))
      ON DUPLICATE KEY UPDATE
        visits = visits + VALUES(visits),
        page_views = page_views + 1,
        updated_at = NOW(3)`;
    return true;
  }

  /** One funnel step reached by a browser session (sent once per session by the storefront). */
  async recordEvent(store: { id: string; getorioTenantId: string }, event: FunnelEvent) {
    const day = karachiDay(this.now());
    const column = {
      product: 'product_sessions',
      cart: 'cart_sessions',
      checkout: 'checkout_sessions',
    }[event];
    // Column names come from the fixed map above, never from the request.
    await this.db.$executeRawUnsafe(
      `INSERT INTO store_daily_stats (store_id, getorio_tenant_id, day, visits, page_views, ${column}, updated_at)
       VALUES (?, ?, ?, 0, 0, 1, NOW(3))
       ON DUPLICATE KEY UPDATE ${column} = ${column} + 1, updated_at = NOW(3)`,
      store.id,
      store.getorioTenantId,
      day,
    );
  }

  /** A new visit, counted for the source it came from. */
  async recordSourceVisit(store: { id: string; getorioTenantId: string }, source: TrafficSource) {
    const day = karachiDay(this.now());
    await this.db.$executeRaw`
      INSERT INTO store_source_stats (store_id, getorio_tenant_id, day, source, visits, orders, revenue, updated_at)
      VALUES (${store.id}, ${store.getorioTenantId}, ${day}, ${source}, 1, 0, 0, NOW(3))
      ON DUPLICATE KEY UPDATE visits = visits + 1, updated_at = NOW(3)`;
  }

  async summary(tenantId: string, storeId: string, days: number) {
    await this.stores.get(tenantId, storeId); // ownership check
    const today = karachiDay(this.now());
    const first = new Date(`${today}T00:00:00.000Z`);
    first.setUTCDate(first.getUTCDate() - (days - 1));
    const previousFirst = new Date(first);
    previousFirst.setUTCDate(previousFirst.getUTCDate() - days);

    const [current, previous, topProducts, statuses] = await Promise.all([
      this.window(tenantId, storeId, first, days),
      this.window(tenantId, storeId, previousFirst, days),
      this.topProducts(tenantId, storeId, first),
      this.db.order.groupBy({
        by: ['status'],
        where: {
          storeId,
          getorioTenantId: tenantId,
          createdAt: { gte: new Date(first.getTime() - PKT_OFFSET_MS) },
        },
        _count: { _all: true },
      }),
    ]);

    return {
      from: first.toISOString().slice(0, 10),
      to: today,
      totals: current.totals,
      /** The same number of days just before, for "vs previous period". */
      previous: previous.totals,
      days: current.days,
      topProducts,
      ordersByStatus: Object.fromEntries(statuses.map((s) => [s.status, s._count._all])),
    };
  }

  /** Daily series and totals for `days` Pakistan days starting at `first`. */
  private async window(tenantId: string, storeId: string, first: Date, days: number) {
    const end = new Date(first);
    end.setUTCDate(end.getUTCDate() + days);
    // Midnight in Pakistan, as UTC, for the orders query.
    const since = new Date(first.getTime() - PKT_OFFSET_MS);
    const until = new Date(end.getTime() - PKT_OFFSET_MS);

    const [stats, orders] = await Promise.all([
      this.db.storeDailyStat.findMany({
        where: { storeId, getorioTenantId: tenantId, day: { gte: first, lt: end } },
      }),
      this.db.$queryRaw<{ day: string; orders: bigint; revenue: Prisma.Decimal | null }[]>`
        SELECT DATE_FORMAT(DATE_ADD(created_at, INTERVAL 5 HOUR), '%Y-%m-%d') AS day,
               COUNT(*) AS orders, SUM(total) AS revenue
        FROM orders
        WHERE store_id = ${storeId} AND getorio_tenant_id = ${tenantId}
          AND created_at >= ${since} AND created_at < ${until} AND status <> 'cancelled'
        GROUP BY day`,
    ]);

    const byDay = new Map<string, AnalyticsDay>();
    for (let i = 0; i < days; i++) {
      const d = new Date(first);
      d.setUTCDate(d.getUTCDate() + i);
      const date = d.toISOString().slice(0, 10);
      byDay.set(date, { date, visits: 0, pageViews: 0, orders: 0, revenue: '0.00' });
    }
    for (const s of stats) {
      const row = byDay.get(s.day.toISOString().slice(0, 10));
      if (row) Object.assign(row, { visits: s.visits, pageViews: s.pageViews });
    }
    for (const o of orders) {
      const row = byDay.get(o.day);
      if (row)
        Object.assign(row, {
          orders: Number(o.orders),
          revenue: new Prisma.Decimal(o.revenue ?? 0).toFixed(2),
        });
    }

    const series = [...byDay.values()];
    const visits = series.reduce((n, d) => n + d.visits, 0);
    const orderCount = series.reduce((n, d) => n + d.orders, 0);
    const revenue = series
      .reduce((sum, d) => sum.plus(d.revenue), new Prisma.Decimal(0))
      .toFixed(2);
    return {
      days: series,
      totals: {
        visits,
        pageViews: series.reduce((n, d) => n + d.pageViews, 0),
        orders: orderCount,
        revenue,
        /** Orders per visit, 0–1; null without visits. */
        // Capped: orders from before visits were counted (or from shared carts) can outnumber visits.
        conversionRate:
          visits > 0 ? Math.min(1, Math.round((orderCount / visits) * 10_000) / 10_000) : null,
      },
    };
  }

  /** Best sellers since `first` (cancelled orders excluded), by sales. */
  /**
   * Analytics page: the shopping funnel, traffic sources, when orders come in, best sellers,
   * cities and new vs returning customers — for `days` Pakistan days and the same span before.
   */
  async report(tenantId: string, storeId: string, days: number) {
    await this.stores.get(tenantId, storeId);
    const today = karachiDay(this.now());
    const first = new Date(`${today}T00:00:00.000Z`);
    first.setUTCDate(first.getUTCDate() - (days - 1));
    const end = new Date(`${today}T00:00:00.000Z`);
    end.setUTCDate(end.getUTCDate() + 1);
    const previousFirst = new Date(first);
    previousFirst.setUTCDate(previousFirst.getUTCDate() - days);
    const since = new Date(first.getTime() - PKT_OFFSET_MS);
    const until = new Date(end.getTime() - PKT_OFFSET_MS);
    const base = { storeId, getorioTenantId: tenantId };
    const live = { ...base, status: { not: 'cancelled' as const } };

    const funnel = async (from: Date, to: Date) => {
      const [stats, orders] = await Promise.all([
        this.db.storeDailyStat.aggregate({
          where: { ...base, day: { gte: from, lt: to } },
          _sum: { visits: true, productSessions: true, cartSessions: true, checkoutSessions: true },
        }),
        this.db.order.count({
          where: {
            ...live,
            createdAt: {
              gte: new Date(from.getTime() - PKT_OFFSET_MS),
              lt: new Date(to.getTime() - PKT_OFFSET_MS),
            },
          },
        }),
      ]);
      return {
        visits: stats._sum.visits ?? 0,
        productViews: stats._sum.productSessions ?? 0,
        cartAdds: stats._sum.cartSessions ?? 0,
        checkouts: stats._sum.checkoutSessions ?? 0,
        orders,
      };
    };

    const [current, previous, sources, times, topProducts, cities, rangeOrders] = await Promise.all(
      [
        funnel(first, end),
        funnel(previousFirst, first),
        this.db.storeSourceStat.groupBy({
          by: ['source'],
          where: { ...base, day: { gte: first, lt: end } },
          _sum: { visits: true, orders: true, revenue: true },
        }),
        this.db.$queryRaw<
          { weekday: number; hour: number; orders: bigint; revenue: Prisma.Decimal | null }[]
        >`
        SELECT DAYOFWEEK(DATE_ADD(created_at, INTERVAL 5 HOUR)) AS weekday,
               HOUR(DATE_ADD(created_at, INTERVAL 5 HOUR)) AS hour,
               COUNT(*) AS orders, SUM(total) AS revenue
        FROM orders
        WHERE store_id = ${storeId} AND getorio_tenant_id = ${tenantId}
          AND created_at >= ${since} AND created_at < ${until} AND status <> 'cancelled'
        GROUP BY weekday, hour`,
        this.topProducts(tenantId, storeId, first),
        this.db.order.groupBy({
          by: ['city'],
          where: { ...live, createdAt: { gte: since, lt: until } },
          _count: { _all: true },
          _sum: { total: true },
          orderBy: { _count: { city: 'desc' } },
          take: 8,
        }),
        this.db.order.findMany({
          where: { ...live, createdAt: { gte: since, lt: until } },
          select: { customerPhone: true, createdAt: true, total: true },
          take: 5000,
        }),
      ],
    );

    // New vs returning: an order is "new" when it is the phone's first order in this store.
    const phones = [...new Set(rangeOrders.map((o) => o.customerPhone))];
    const firsts = phones.length
      ? await this.db.order.groupBy({
          by: ['customerPhone'],
          where: { ...live, customerPhone: { in: phones } },
          _min: { createdAt: true },
        })
      : [];
    const firstAt = new Map(firsts.map((f) => [f.customerPhone, f._min.createdAt?.getTime()]));
    const split = { newOrders: 0, newRevenue: 0, returningOrders: 0, returningRevenue: 0 };
    for (const o of rangeOrders) {
      const isNew = firstAt.get(o.customerPhone) === o.createdAt.getTime();
      const value = Number(o.total.toFixed(2));
      if (isNew) {
        split.newOrders++;
        split.newRevenue += value;
      } else {
        split.returningOrders++;
        split.returningRevenue += value;
      }
    }

    const weekdays = Array.from({ length: 7 }, (_, i) => ({ weekday: i, orders: 0, revenue: 0 }));
    const hours = Array.from({ length: 24 }, (_, h) => ({ hour: h, orders: 0 }));
    for (const t of times) {
      const n = Number(t.orders);
      // MySQL DAYOFWEEK: 1 = Sunday … 7 = Saturday → 0 = Monday … 6 = Sunday.
      const w = weekdays[(Number(t.weekday) + 5) % 7];
      if (w) {
        w.orders += n;
        w.revenue += Number(new Prisma.Decimal(t.revenue ?? 0).toFixed(2));
      }
      const h = hours[Number(t.hour)];
      if (h) h.orders += n;
    }

    return {
      from: first.toISOString().slice(0, 10),
      to: today,
      funnel: current,
      previousFunnel: previous,
      sources: sources
        .map((r) => ({
          source: r.source,
          visits: r._sum.visits ?? 0,
          orders: r._sum.orders ?? 0,
          revenue: (r._sum.revenue ?? new Prisma.Decimal(0)).toFixed(2),
        }))
        .sort((a, b) => b.visits - a.visits || b.orders - a.orders),
      weekdays: weekdays.map((w) => ({ ...w, revenue: w.revenue.toFixed(2) })),
      hours,
      topProducts,
      cities: cities.map((c) => ({
        city: c.city,
        orders: c._count._all,
        revenue: (c._sum.total ?? new Prisma.Decimal(0)).toFixed(2),
      })),
      customers: {
        newOrders: split.newOrders,
        newRevenue: split.newRevenue.toFixed(2),
        returningOrders: split.returningOrders,
        returningRevenue: split.returningRevenue.toFixed(2),
      },
    };
  }

  private async topProducts(tenantId: string, storeId: string, first: Date) {
    const rows = await this.db.$queryRaw<
      { productId: string; name: string; qty: Prisma.Decimal | bigint; revenue: Prisma.Decimal }[]
    >`
      SELECT i.getorio_product_id AS productId, MAX(i.name_snapshot) AS name,
             SUM(i.qty) AS qty, SUM(i.line_total) AS revenue
      FROM order_items i JOIN orders o ON o.id = i.order_id
      WHERE o.store_id = ${storeId} AND o.getorio_tenant_id = ${tenantId}
        AND o.created_at >= ${new Date(first.getTime() - PKT_OFFSET_MS)} AND o.status <> 'cancelled'
      GROUP BY i.getorio_product_id
      ORDER BY revenue DESC
      LIMIT 5`;
    return rows.map((r) => ({
      productId: r.productId,
      // Variant names are stored as "Product - Size 9"; show the product.
      name: r.name.split(' - ')[0] ?? r.name,
      qty: Number(r.qty),
      revenue: new Prisma.Decimal(r.revenue).toFixed(2),
    }));
  }

  /** Latest orders and design events, newest first (customer first names only). */
  async activity(tenantId: string, storeId: string) {
    await this.stores.get(tenantId, storeId);
    const [orders, versions] = await Promise.all([
      this.db.order.findMany({
        where: { storeId, getorioTenantId: tenantId },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: {
          orderRef: true,
          customerName: true,
          total: true,
          currency: true,
          status: true,
          createdAt: true,
        },
      }),
      this.db.siteVersion.findMany({
        where: { storeId, getorioTenantId: tenantId },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: { kind: true, source: true, createdAt: true },
      }),
    ]);
    const events = [
      ...orders.map((o) => ({
        type: 'order' as const,
        at: o.createdAt.toISOString(),
        orderRef: o.orderRef,
        customer: o.customerName.split(/\s+/)[0] ?? '',
        total: o.total.toFixed(2),
        currency: o.currency,
        status: o.status,
      })),
      ...versions.map((v) => ({
        type: 'design' as const,
        at: v.createdAt.toISOString(),
        kind: v.kind,
        source: v.source,
      })),
    ];
    return { events: events.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 15) };
  }
}
