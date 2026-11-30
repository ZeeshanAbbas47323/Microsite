import { fromMinorUnits, toMinorUnits } from '@microstore/getorio-client';
import { pkPhoneSchema, plainText } from '@microstore/site-schema';
import { z } from 'zod';
import type { Session } from '../auth/sessions';
import type { CatalogService } from '../catalog/catalog-service';
import type { Db } from '../db';
import type { Prisma, Store } from '../generated/prisma/client';
import { AppError, notFound } from '../lib/errors';
import { newId, randomToken } from '../lib/ids';
import { describeDiscount, discountStatus } from '../discounts/discount-service';
import type { StoreService } from '../stores/store-service';

/** A checkout counts as abandoned once nothing happened on it for this long. */
export const ABANDONED_AFTER_MINUTES = 30;
const TOKEN = /^[A-Za-z0-9_-]{20,48}$/;

const saveSchema = z.strictObject({
  token: z.string().regex(TOKEN).optional(),
  name: z.union([z.literal(''), plainText(120)]).optional(),
  phone: pkPhoneSchema,
  city: z.union([z.literal(''), plainText(80)]).optional(),
  items: z
    .array(
      z.strictObject({
        productId: z.string().min(1).max(64),
        variantId: z.string().min(1).max(64).nullable().optional(),
        qty: z.number().int().min(1).max(99),
      }),
    )
    .min(1)
    .max(50),
});

const listSchema = z.object({
  view: z.enum(['abandoned', 'recovered', 'all']).default('abandoned'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

const remindSchema = z.strictObject({ discountCode: z.string().trim().max(32).optional() });

interface SavedLine {
  productId: string;
  variantId: string | null;
  qty: number;
  name: string;
  variantName: string | null;
  price: string;
  image: string | null;
}

type Client = Db | Prisma.TransactionClient;

/**
 * Marks the shopper's open checkout as won back once they order: by the checkout's token, or by
 * the same phone within two weeks.
 */
export async function markRecovered(
  db: Client,
  storeId: string,
  { token, phone, orderId }: { token?: string; phone: string; orderId: string },
  now = new Date(),
) {
  await db.abandonedCheckout.updateMany({
    where: {
      storeId,
      status: { in: ['open', 'reminded'] },
      OR: [
        ...(token ? [{ token }] : []),
        { customerPhone: phone, updatedAt: { gte: new Date(now.getTime() - 14 * 86_400_000) } },
      ],
    },
    data: { status: 'recovered', recoveredOrderId: orderId, recoveredAt: now },
  });
}

/**
 * Abandoned cart recovery: the checkout page saves the cart once the shopper has typed a phone;
 * the merchant sends a WhatsApp reminder with a link that puts the cart back.
 */
export class AbandonedCheckoutService {
  constructor(
    private readonly db: Db,
    private readonly stores: StoreService,
    private readonly catalog: CatalogService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  // ---- Storefront --------------------------------------------------------------------------

  async save(store: Store, raw: unknown) {
    const input = saveSchema.parse(raw);
    const lines: SavedLine[] = [];
    let subtotalMinor = 0;
    for (const item of input.items) {
      const product = await this.catalog.find(store.getorioTenantId, item.productId);
      if (!product) continue;
      const variant = item.variantId ? product.variants.find((v) => v.id === item.variantId) : null;
      const price = variant?.price ?? product.price;
      subtotalMinor += toMinorUnits(price) * item.qty;
      lines.push({
        productId: product.id,
        variantId: variant?.id ?? null,
        qty: item.qty,
        name: product.name,
        variantName: variant?.name ?? null,
        price,
        image: product.images[0]?.url ?? null,
      });
    }
    if (!lines.length) throw new AppError(400, 'bad_request', 'Nothing to save');
    const data = {
      customerName: input.name || null,
      customerPhone: input.phone,
      city: input.city || null,
      items: lines as unknown as Prisma.InputJsonValue,
      subtotal: fromMinorUnits(subtotalMinor),
      currency: store.currency,
    };

    // The same cart keeps one record: by its token, or else by phone for two days.
    const existing = await this.db.abandonedCheckout.findFirst({
      where: {
        storeId: store.id,
        status: { in: ['open', 'reminded'] },
        OR: [
          ...(input.token ? [{ token: input.token }] : []),
          {
            customerPhone: input.phone,
            updatedAt: { gte: new Date(this.now().getTime() - 2 * 86_400_000) },
          },
        ],
      },
      select: { id: true, token: true },
    });
    if (existing) {
      await this.db.abandonedCheckout.update({ where: { id: existing.id }, data });
      return { token: existing.token };
    }
    const token = randomToken(24);
    await this.db.abandonedCheckout.create({
      data: {
        id: newId(),
        storeId: store.id,
        getorioTenantId: store.getorioTenantId,
        token,
        ...data,
      },
    });
    return { token };
  }

  /** What the recovery link puts back into the cart. */
  async restore(store: Store, token: string) {
    if (!TOKEN.test(token)) throw notFound('Cart');
    const row = await this.db.abandonedCheckout.findFirst({ where: { token, storeId: store.id } });
    if (!row) throw notFound('Cart');
    return {
      items: (row.items as unknown as SavedLine[]).map((l) => ({ ...l, currency: row.currency })),
      customer: { name: row.customerName ?? '', city: row.city ?? '' },
      recovered: row.status === 'recovered',
    };
  }

  // ---- Dashboard ---------------------------------------------------------------------------

  async list(tenantId: string, storeId: string, raw: unknown) {
    await this.stores.get(tenantId, storeId);
    const q = listSchema.parse(raw);
    const now = this.now();
    const quietSince = new Date(now.getTime() - ABANDONED_AFTER_MINUTES * 60_000);
    const monthAgo = new Date(now.getTime() - 30 * 86_400_000);
    const base = { storeId, getorioTenantId: tenantId };
    // Open carts count once quiet for a while; reminded ones always (the reminder itself
    // touches the row).
    const abandoned: Prisma.AbandonedCheckoutWhereInput = {
      ...base,
      OR: [{ status: 'open', updatedAt: { lt: quietSince } }, { status: 'reminded' }],
    };
    const where =
      q.view === 'abandoned'
        ? abandoned
        : q.view === 'recovered'
          ? { ...base, status: 'recovered' as const }
          : {
              ...base,
              OR: [
                { status: { in: ['recovered', 'reminded'] } },
                { status: 'open', updatedAt: { lt: quietSince } },
              ] as Prisma.AbandonedCheckoutWhereInput[],
            };

    const [rows, total, open, recovered, reminded] = await Promise.all([
      this.db.abandonedCheckout.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      this.db.abandonedCheckout.count({ where }),
      this.db.abandonedCheckout.aggregate({
        where: { AND: [abandoned, { createdAt: { gte: monthAgo } }] },
        _count: { _all: true },
        _sum: { subtotal: true },
      }),
      this.db.abandonedCheckout.aggregate({
        where: { ...base, status: 'recovered', recoveredAt: { gte: monthAgo } },
        _count: { _all: true },
        _sum: { subtotal: true },
      }),
      this.db.abandonedCheckout.count({
        where: { ...base, remindedAt: { gte: monthAgo } },
      }),
    ]);
    const lost = open._count._all;
    const won = recovered._count._all;
    return {
      items: rows.map((r) => ({
        id: r.id,
        customerName: r.customerName,
        customerPhone: r.customerPhone,
        city: r.city,
        items: (r.items as unknown as SavedLine[]).map((l) => ({
          name: l.name,
          variantName: l.variantName,
          qty: l.qty,
          image: l.image,
        })),
        subtotal: r.subtotal.toFixed(2),
        currency: r.currency,
        status: r.status,
        reminderCount: r.reminderCount,
        remindedAt: r.remindedAt?.toISOString() ?? null,
        recoveredOrderId: r.recoveredOrderId,
        recoveredAt: r.recoveredAt?.toISOString() ?? null,
        updatedAt: r.updatedAt.toISOString(),
      })),
      total,
      page: q.page,
      pageSize: q.pageSize,
      stats: {
        abandoned: lost,
        abandonedValue: (open._sum.subtotal ?? 0).toFixed(2),
        recovered: won,
        recoveredValue: (recovered._sum.subtotal ?? 0).toFixed(2),
        reminded,
        recoveryRate: lost + won ? Math.round((won / (lost + won)) * 100) : 0,
      },
    };
  }

  async remind(session: Session, storeId: string, checkoutId: string, raw: unknown) {
    const store = await this.stores.get(session.getorioTenantId, storeId);
    if (!store.url) throw new AppError(409, 'conflict', 'Publish your store to send reminders');
    const { discountCode } = remindSchema.parse(raw ?? {});
    const row = await this.db.abandonedCheckout.findFirst({
      where: { id: checkoutId, storeId, getorioTenantId: session.getorioTenantId },
    });
    if (!row) throw notFound('Checkout');
    if (row.status === 'recovered')
      throw new AppError(409, 'conflict', 'This customer already ordered');

    let offer = '';
    let code = '';
    if (discountCode) {
      const discount = await this.db.discount.findUnique({
        where: { storeId_code: { storeId, code: discountCode.toUpperCase() } },
      });
      if (!discount || discountStatus(discount, this.now()) !== 'active')
        throw new AppError(400, 'validation_error', 'Choose an active discount code', [
          { path: 'discountCode', message: 'This code is not active' },
        ]);
      code = discount.code;
      offer = ` Aap ke liye code ${code}: ${describeDiscount(discount)}.`;
    }
    const url = `${store.url}/recover/${row.token}${code ? `?code=${encodeURIComponent(code)}` : ''}`;
    const lines = row.items as unknown as SavedLine[];
    const first = (row.customerName ?? '').trim().split(/\s+/)[0] ?? '';
    const what =
      lines.length === 1
        ? (lines[0]?.name ?? 'your items')
        : `${lines[0]?.name ?? 'your items'} aur ${lines.length - 1} aur cheezein`;
    const message = `Assalam-o-alaikum${first ? ` ${first}` : ''}! ${store.name} par aap ka cart (${what}) abhi bhi aap ka intezar kar raha hai.${offer} Cash on delivery, order complete karne ke liye: ${url}`;
    await this.db.abandonedCheckout.update({
      where: { id: row.id },
      data: { status: 'reminded', reminderCount: { increment: 1 }, remindedAt: this.now() },
    });
    const digits = row.customerPhone.replace(/\D/g, '');
    return {
      url,
      message,
      whatsappUrl: `https://wa.me/${digits}?text=${encodeURIComponent(message)}`,
    };
  }
}
