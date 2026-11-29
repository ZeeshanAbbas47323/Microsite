import { pkPhoneSchema, plainText } from '@microstore/site-schema';
import { z } from 'zod';
import type { Session } from '../auth/sessions';
import type { CatalogService } from '../catalog/catalog-service';
import type { CustomerAccountService } from '../customers/customer-accounts';
import type { Db } from '../db';
import type { Prisma, ProductReview, ReviewStatus, Store } from '../generated/prisma/client';
import { AppError, conflict, notFound } from '../lib/errors';
import { newId } from '../lib/ids';
import { storeSettingsSchema } from '../stores/settings';
import type { SiteRevalidator, StoreService } from '../stores/store-service';

export const REVIEW_STATUSES = ['pending', 'published', 'hidden'] as const;
export const PUBLIC_REVIEW_SORTS = ['newest', 'highest', 'lowest'] as const;
export const REVIEW_LIMITS = { name: 60, title: 100, body: 2000, reply: 1000 } as const;

const optionalText = (max: number, multiline = false) =>
  z
    .union([z.literal(''), plainText(max, { multiline })])
    .optional()
    .transform((v) => (v ? v : undefined));

/** What a shopper sends from the product page. */
export const submitReviewSchema = z.strictObject({
  productId: z.string().min(1).max(64),
  rating: z.number().int().min(1, 'Choose 1 to 5 stars').max(5, 'Choose 1 to 5 stars'),
  title: optionalText(REVIEW_LIMITS.title),
  body: plainText(REVIEW_LIMITS.body, { multiline: true, min: 10 }).refine(
    (v) => v.trim().length >= 10,
    'Write at least a few words (10 characters)',
  ),
  name: plainText(REVIEW_LIMITS.name, { min: 2 }),
  phone: z.union([z.literal(''), pkPhoneSchema]).optional(),
  orderRef: z
    .union([
      z.literal(''),
      z
        .string()
        .trim()
        .toUpperCase()
        .regex(
          /^MS-[A-Z0-9]{4,12}$/,
          'Enter the order number from your confirmation, e.g. MS-AB12CD',
        ),
    ])
    .optional(),
  /** Honeypot: hidden from people, filled in by bots. */
  website: z.string().max(200).optional(),
});

const merchantListSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(REVIEW_STATUSES).optional(),
  rating: z.coerce.number().int().min(1).max(5).optional(),
  productId: z.string().max(64).optional(),
  search: z.string().trim().max(100).optional(),
  verified: z.enum(['true', 'false']).optional(),
});

const updateSchema = z
  .strictObject({
    status: z.enum(REVIEW_STATUSES).optional(),
    /** Empty string removes the reply. */
    reply: z
      .union([z.literal(''), plainText(REVIEW_LIMITS.reply, { multiline: true, min: 1 })])
      .optional(),
  })
  .refine((u) => u.status !== undefined || u.reply !== undefined, { error: 'Nothing to update' });

const bulkSchema = z.strictObject({
  ids: z.array(z.uuid()).min(1).max(100),
  status: z.enum(REVIEW_STATUSES),
});

export interface RatingSummary {
  average: number;
  count: number;
  /** Count of 5, 4, 3, 2 and 1 star reviews (index 0 = 5 stars). */
  distribution: [number, number, number, number, number];
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** What the storefront shows: no phone, no ids of customers or orders. */
function toPublic(r: ProductReview) {
  return {
    id: r.id,
    rating: r.rating,
    title: r.title,
    body: r.body,
    authorName: r.authorName,
    verified: r.verified,
    reply: r.reply,
    repliedAt: r.repliedAt?.toISOString() ?? null,
    createdAt: (r.publishedAt ?? r.createdAt).toISOString(),
  };
}
export type PublicReview = ReturnType<typeof toPublic>;

function toMerchant(r: ProductReview) {
  return {
    id: r.id,
    productId: r.getorioProductId,
    productName: r.productName,
    rating: r.rating,
    title: r.title,
    body: r.body,
    authorName: r.authorName,
    authorPhone: r.authorPhone,
    customerId: r.customerId,
    orderId: r.orderId,
    verified: r.verified,
    status: r.status,
    reply: r.reply,
    repliedAt: r.repliedAt?.toISOString() ?? null,
    publishedAt: r.publishedAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
  };
}

/**
 * Product reviews: shoppers write them on the product page, the merchant publishes, hides,
 * answers or deletes them in the dashboard. A review is "verified" only when an order of this
 * store proves the purchase (the signed-in customer's own order, or order number + phone).
 */
export class ReviewService {
  constructor(
    private readonly db: Db,
    private readonly stores: StoreService,
    private readonly catalog: CatalogService,
    private readonly accounts: CustomerAccountService,
    private readonly revalidator: SiteRevalidator,
  ) {}

  // ---- Storefront --------------------------------------------------------------------------

  async submit(store: Store, raw: unknown, customerToken: string | undefined) {
    const settings = storeSettingsSchema.parse(store.settings).reviews;
    if (!settings.enabled)
      throw new AppError(403, 'forbidden', 'This store is not taking reviews right now');
    const input = submitReviewSchema.parse(raw);
    // Bots fill every field; people never see this one. Pretend it worked.
    if (input.website) return { status: 'pending' as const };

    const product = await this.catalog.find(store.getorioTenantId, input.productId);
    if (!product) throw notFound('Product');

    const customer = await this.accounts.resolve(store, customerToken);
    const phone = input.phone || customer?.phone || null;
    const order = await this.proofOfPurchase(store.id, input.productId, {
      customerId: customer?.id ?? null,
      orderRef: input.orderRef || null,
      phone: input.phone || null,
    });
    if (settings.buyersOnly && !order)
      throw new AppError(
        403,
        'forbidden',
        'Only customers who bought this product can review it. Enter your order number and phone.',
      );

    // One review per product per customer (account or phone).
    const who: Prisma.ProductReviewWhereInput[] = [];
    if (customer) who.push({ customerId: customer.id });
    if (phone) who.push({ authorPhone: phone });
    if (order) who.push({ orderId: order.id });
    if (who.length) {
      const existing = await this.db.productReview.findFirst({
        where: { storeId: store.id, getorioProductId: input.productId, OR: who },
        select: { id: true },
      });
      if (existing) throw conflict('You have already reviewed this product');
    }

    const now = new Date();
    const status: ReviewStatus = settings.autoPublish ? 'published' : 'pending';
    await this.db.productReview.create({
      data: {
        id: newId(),
        storeId: store.id,
        getorioTenantId: store.getorioTenantId,
        getorioProductId: input.productId,
        productName: product.name.slice(0, 200),
        rating: input.rating,
        title: input.title ?? null,
        body: input.body.trim(),
        authorName: input.name.trim(),
        authorPhone: phone,
        customerId: customer?.id ?? null,
        orderId: order?.id ?? null,
        verified: Boolean(order),
        status,
        publishedAt: status === 'published' ? now : null,
      },
    });
    if (status === 'published') await this.refresh(store.id);
    return { status, verified: Boolean(order) };
  }

  /** Published reviews of one product with its rating summary. */
  async publicList(
    store: Store,
    productId: string,
    q: { page: number; pageSize: number; sort: (typeof PUBLIC_REVIEW_SORTS)[number] },
  ) {
    const settings = storeSettingsSchema.parse(store.settings).reviews;
    if (!settings.enabled)
      return {
        enabled: false,
        buyersOnly: false,
        summary: null,
        items: [],
        total: 0,
        page: q.page,
        pageSize: q.pageSize,
      };
    const where = { storeId: store.id, getorioProductId: productId, status: 'published' as const };
    const orderBy: Prisma.ProductReviewOrderByWithRelationInput[] =
      q.sort === 'highest'
        ? [{ rating: 'desc' }, { createdAt: 'desc' }]
        : q.sort === 'lowest'
          ? [{ rating: 'asc' }, { createdAt: 'desc' }]
          : [{ publishedAt: 'desc' }, { createdAt: 'desc' }];
    const [summary, items] = await Promise.all([
      this.summary(store.id, productId),
      this.db.productReview.findMany({
        where,
        orderBy,
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return {
      enabled: true,
      buyersOnly: settings.buyersOnly,
      summary,
      items: items.map(toPublic),
      total: summary.count,
      page: q.page,
      pageSize: q.pageSize,
    };
  }

  async summary(storeId: string, productId: string): Promise<RatingSummary> {
    const groups = await this.db.productReview.groupBy({
      by: ['rating'],
      where: { storeId, getorioProductId: productId, status: 'published' },
      _count: { _all: true },
    });
    const distribution: RatingSummary['distribution'] = [0, 0, 0, 0, 0];
    let count = 0;
    let total = 0;
    for (const g of groups) {
      const n = g._count._all;
      const slot = 5 - g.rating;
      if (slot >= 0 && slot <= 4) distribution[slot] = (distribution[slot] ?? 0) + n;
      count += n;
      total += g.rating * n;
    }
    return { average: count ? round1(total / count) : 0, count, distribution };
  }

  /** Average and count of published reviews for many products at once (product cards). */
  async ratings(store: Store, productIds: string[]) {
    const result = new Map<string, { average: number; count: number }>();
    if (!productIds.length || !storeSettingsSchema.parse(store.settings).reviews.enabled)
      return result;
    const groups = await this.db.productReview.groupBy({
      by: ['getorioProductId'],
      where: { storeId: store.id, status: 'published', getorioProductId: { in: productIds } },
      _count: { _all: true },
      _avg: { rating: true },
    });
    for (const g of groups)
      result.set(g.getorioProductId, {
        average: round1(g._avg.rating ?? 0),
        count: g._count._all,
      });
    return result;
  }

  // ---- Dashboard ---------------------------------------------------------------------------

  async list(tenantId: string, storeId: string, raw: unknown) {
    await this.stores.get(tenantId, storeId);
    const q = merchantListSchema.parse(raw);
    const base: Prisma.ProductReviewWhereInput = { storeId, getorioTenantId: tenantId };
    const where: Prisma.ProductReviewWhereInput = {
      ...base,
      ...(q.status ? { status: q.status } : {}),
      ...(q.rating ? { rating: q.rating } : {}),
      ...(q.productId ? { getorioProductId: q.productId } : {}),
      ...(q.verified ? { verified: q.verified === 'true' } : {}),
      ...(q.search
        ? {
            OR: [
              { body: { contains: q.search } },
              { title: { contains: q.search } },
              { authorName: { contains: q.search } },
              { productName: { contains: q.search } },
            ],
          }
        : {}),
    };
    const [items, total, byStatus, overall] = await Promise.all([
      this.db.productReview.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      this.db.productReview.count({ where }),
      this.db.productReview.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
      this.db.productReview.aggregate({
        where: { ...base, status: 'published' },
        _avg: { rating: true },
        _count: { _all: true },
      }),
    ]);
    const counts = { pending: 0, published: 0, hidden: 0 };
    for (const g of byStatus) counts[g.status] = g._count._all;
    const verified = await this.db.productReview.count({ where: { ...base, verified: true } });
    const all = counts.pending + counts.published + counts.hidden;
    return {
      items: items.map(toMerchant),
      total,
      page: q.page,
      pageSize: q.pageSize,
      counts: { ...counts, all },
      stats: {
        average: round1(overall._avg.rating ?? 0),
        published: overall._count._all,
        verifiedShare: all ? Math.round((verified / all) * 100) : 0,
      },
    };
  }

  /** One row per reviewed product: average (published), counts, newest review. */
  async products(tenantId: string, storeId: string) {
    await this.stores.get(tenantId, storeId);
    const base = { storeId, getorioTenantId: tenantId };
    const [all, published, pending, names] = await Promise.all([
      this.db.productReview.groupBy({
        by: ['getorioProductId'],
        where: base,
        _count: { _all: true },
        _max: { createdAt: true },
      }),
      this.db.productReview.groupBy({
        by: ['getorioProductId'],
        where: { ...base, status: 'published' },
        _count: { _all: true },
        _avg: { rating: true },
      }),
      this.db.productReview.groupBy({
        by: ['getorioProductId'],
        where: { ...base, status: 'pending' },
        _count: { _all: true },
      }),
      this.db.productReview.findMany({
        where: base,
        distinct: ['getorioProductId'],
        orderBy: { createdAt: 'desc' },
        select: { getorioProductId: true, productName: true },
      }),
    ]);
    const pub = new Map(published.map((g) => [g.getorioProductId, g]));
    const pend = new Map(pending.map((g) => [g.getorioProductId, g._count._all]));
    const name = new Map(names.map((n) => [n.getorioProductId, n.productName]));
    // Current names and photos from the catalog; snapshots cover products that went away.
    const catalog = await this.catalog
      .list(tenantId, { page: 1, pageSize: 1000, sort: 'featured' })
      .catch(() => null);
    const image = new Map(
      (catalog?.items ?? []).map((p) => [p.id, { url: p.images[0]?.url ?? null, name: p.name }]),
    );
    return {
      items: all
        .map((g) => {
          const p = pub.get(g.getorioProductId);
          return {
            productId: g.getorioProductId,
            productName:
              image.get(g.getorioProductId)?.name ?? name.get(g.getorioProductId) ?? 'Product',
            imageUrl: image.get(g.getorioProductId)?.url ?? null,
            reviews: g._count._all,
            published: p?._count._all ?? 0,
            pending: pend.get(g.getorioProductId) ?? 0,
            average: round1(p?._avg.rating ?? 0),
            lastReviewAt: g._max.createdAt?.toISOString() ?? null,
          };
        })
        .sort((a, b) => b.pending - a.pending || b.reviews - a.reviews),
    };
  }

  async update(session: Session, storeId: string, reviewId: string, raw: unknown) {
    const current = await this.find(session.getorioTenantId, storeId, reviewId);
    const input = updateSchema.parse(raw);
    const now = new Date();
    const review = await this.db.productReview.update({
      where: { id: current.id },
      data: {
        ...(input.status
          ? {
              status: input.status,
              ...(input.status === 'published' && !current.publishedAt ? { publishedAt: now } : {}),
            }
          : {}),
        ...(input.reply !== undefined
          ? { reply: input.reply || null, repliedAt: input.reply ? now : null }
          : {}),
      },
    });
    await this.audit(session, storeId, 'review.updated', {
      reviewId,
      ...(input.status ? { status: input.status } : {}),
      ...(input.reply !== undefined ? { reply: Boolean(input.reply) } : {}),
    });
    if (current.status === 'published' || review.status === 'published')
      await this.refresh(storeId);
    return toMerchant(review);
  }

  async bulk(session: Session, storeId: string, raw: unknown) {
    await this.stores.get(session.getorioTenantId, storeId);
    const { ids, status } = bulkSchema.parse(raw);
    const now = new Date();
    const where = { id: { in: ids }, storeId, getorioTenantId: session.getorioTenantId };
    const result = await this.db.$transaction(async (tx) => {
      if (status === 'published')
        await tx.productReview.updateMany({
          where: { ...where, publishedAt: null },
          data: { publishedAt: now },
        });
      return tx.productReview.updateMany({ where, data: { status } });
    });
    await this.audit(session, storeId, 'review.bulk_updated', { count: result.count, status });
    await this.refresh(storeId);
    return { updated: result.count };
  }

  async remove(session: Session, storeId: string, reviewId: string) {
    const current = await this.find(session.getorioTenantId, storeId, reviewId);
    await this.db.productReview.delete({ where: { id: current.id } });
    await this.audit(session, storeId, 'review.deleted', {
      reviewId,
      productId: current.getorioProductId,
      rating: current.rating,
    });
    if (current.status === 'published') await this.refresh(storeId);
  }

  // ---- Helpers -----------------------------------------------------------------------------

  /** The order that shows this person bought the product, or null. */
  private async proofOfPurchase(
    storeId: string,
    productId: string,
    who: { customerId: string | null; orderRef: string | null; phone: string | null },
  ) {
    const hasProduct = { items: { some: { getorioProductId: productId } } };
    if (who.customerId) {
      const order = await this.db.order.findFirst({
        where: { storeId, customerId: who.customerId, status: { not: 'cancelled' }, ...hasProduct },
        select: { id: true },
      });
      if (order) return order;
    }
    if (who.orderRef) {
      const order = await this.db.order.findFirst({
        where: { storeId, orderRef: who.orderRef, ...hasProduct },
        select: { id: true, customerPhone: true, status: true },
      });
      // Same answer for a wrong number, a wrong phone or another product: nothing to probe.
      if (!order || !who.phone || order.customerPhone !== who.phone || order.status === 'cancelled')
        throw new AppError(
          400,
          'validation_error',
          'We could not find this product in an order with that number and phone',
          [{ path: 'orderRef', message: 'Check the order number and phone' }],
        );
      return { id: order.id };
    }
    return null;
  }

  private async find(tenantId: string, storeId: string, reviewId: string) {
    await this.stores.get(tenantId, storeId);
    const review = await this.db.productReview.findFirst({
      where: { id: reviewId, storeId, getorioTenantId: tenantId },
    });
    if (!review) throw notFound('Review');
    return review;
  }

  private async refresh(storeId: string) {
    const domains = await this.db.domain.findMany({
      where: { storeId },
      select: { hostname: true },
    });
    if (domains.length)
      await this.revalidator.revalidateStore(
        storeId,
        domains.map((d) => d.hostname),
      );
  }

  private async audit(session: Session, storeId: string, action: string, metadata: object) {
    await this.db.auditLog.create({
      data: {
        id: newId(),
        storeId,
        getorioTenantId: session.getorioTenantId,
        actor: `merchant:${session.merchantId}`,
        action,
        metadata: JSON.parse(JSON.stringify(metadata)),
      },
    });
  }
}
