import { plainText } from '@microstore/site-schema';
import { z } from 'zod';
import type { Session } from '../auth/sessions';
import type { Db } from '../db';
import type { Sale } from '../generated/prisma/client';
import { AppError, notFound } from '../lib/errors';
import { newId } from '../lib/ids';
import type { SiteRevalidator, StoreService } from '../stores/store-service';

export const SALE_SCOPES = ['all', 'category', 'products'] as const;
const MAX_DAYS = 60;

const createSchema = z
  .strictObject({
    name: plainText(80, { min: 2 }),
    percentOff: z.number().int().min(1).max(90),
    scope: z.enum(SALE_SCOPES).default('all'),
    categoryId: z.string().min(1).max(64).optional(),
    productIds: z.array(z.string().min(1).max(64)).max(200).optional(),
    startsAt: z.iso.datetime({ offset: true }).optional(),
    endsAt: z.iso.datetime({ offset: true }),
    showBar: z.boolean().default(true),
  })
  .superRefine((s, ctx) => {
    if (s.scope === 'category' && !s.categoryId)
      ctx.addIssue({ code: 'custom', path: ['categoryId'], message: 'Choose a category' });
    if (s.scope === 'products' && !s.productIds?.length)
      ctx.addIssue({
        code: 'custom',
        path: ['productIds'],
        message: 'Choose at least one product',
      });
  });

const updateSchema = z.strictObject({ active: z.boolean() });

/** The parts of a product a sale looks at. */
export interface SaleTarget {
  id: string;
  category: { id: string } | null;
}

export type SaleStatus = 'scheduled' | 'live' | 'ended' | 'stopped';

export function saleStatus(s: Sale, now = new Date()): SaleStatus {
  if (!s.active) return 'stopped';
  if (s.endsAt <= now) return 'ended';
  if (s.startsAt > now) return 'scheduled';
  return 'live';
}

function applies(sale: Sale, product: SaleTarget) {
  if (sale.scope === 'all') return true;
  if (sale.scope === 'category') return product.category?.id === sale.categoryId;
  return Array.isArray(sale.productIds) && (sale.productIds as string[]).includes(product.id);
}

/** The best running sale for a product, if any. */
export function saleFor(sales: Sale[], product: SaleTarget): Sale | null {
  let best: Sale | null = null;
  for (const s of sales)
    if (applies(s, product) && (!best || s.percentOff > best.percentOff)) best = s;
  return best;
}

/** Sale price in whole rupees (shoppers see round prices), never below 1. */
export function salePrice(price: string, percentOff: number): string {
  const value = Math.max(1, Math.round((Number(price) * (100 - percentOff)) / 100));
  return value.toFixed(2);
}

interface PricedProduct {
  id: string;
  price: string;
  compareAtPrice: string | null;
  category: { id: string; name: string } | null;
  variants: { price: string }[];
}

/**
 * A public product with the running sale applied: the old price becomes the "was" price, and the
 * sale's name and end time travel along for the countdown.
 */
export function withSale<P extends PricedProduct>(
  product: P,
  sales: Sale[],
): P & { sale: { name: string; percentOff: number; endsAt: string } | null } {
  const sale = saleFor(sales, product);
  if (!sale) return { ...product, sale: null };
  const was = Math.max(Number(product.compareAtPrice ?? 0), Number(product.price));
  return {
    ...product,
    price: salePrice(product.price, sale.percentOff),
    compareAtPrice: was.toFixed(2),
    variants: product.variants.map((v) => ({ ...v, price: salePrice(v.price, sale.percentOff) })),
    sale: { name: sale.name, percentOff: sale.percentOff, endsAt: sale.endsAt.toISOString() },
  };
}

function toDto(s: Sale, now = new Date()) {
  return {
    id: s.id,
    name: s.name,
    percentOff: s.percentOff,
    scope: s.scope,
    categoryId: s.categoryId,
    productIds: Array.isArray(s.productIds) ? (s.productIds as string[]) : [],
    startsAt: s.startsAt.toISOString(),
    endsAt: s.endsAt.toISOString(),
    active: s.active,
    showBar: s.showBar,
    status: saleStatus(s, now),
    createdAt: s.createdAt.toISOString(),
  };
}

/** Sales running now in a store (used where no SaleService is at hand, e.g. checkout). */
export function runningSales(db: Db, storeId: string, now = new Date()) {
  return db.sale.findMany({
    where: { storeId, active: true, startsAt: { lte: now }, endsAt: { gt: now } },
    orderBy: { percentOff: 'desc' },
    take: 20,
  });
}

/** Flash sales: a percentage off for a set time, shown with a countdown, applied at checkout. */
export class SaleService {
  constructor(
    private readonly db: Db,
    private readonly stores: StoreService,
    private readonly revalidator: SiteRevalidator,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Sales running right now (storefront prices, checkout). */
  async running(storeId: string): Promise<Sale[]> {
    return runningSales(this.db, storeId, this.now());
  }

  /** What the storefront's countdown bar shows: the biggest running sale that wants a bar. */
  async banner(storeId: string) {
    const sale = (await this.running(storeId)).find((s) => s.showBar);
    return sale
      ? {
          name: sale.name,
          percentOff: sale.percentOff,
          scope: sale.scope,
          endsAt: sale.endsAt.toISOString(),
        }
      : null;
  }

  async list(tenantId: string, storeId: string) {
    await this.stores.get(tenantId, storeId);
    const rows = await this.db.sale.findMany({
      where: { storeId, getorioTenantId: tenantId },
      orderBy: [{ startsAt: 'desc' }],
      take: 200,
    });
    const now = this.now();
    return { items: rows.map((r) => toDto(r, now)) };
  }

  async create(session: Session, storeId: string, raw: unknown) {
    const store = await this.stores.get(session.getorioTenantId, storeId);
    const input = createSchema.parse(raw);
    const now = this.now();
    const startsAt = input.startsAt ? new Date(input.startsAt) : now;
    const endsAt = new Date(input.endsAt);
    if (endsAt <= startsAt || endsAt <= now)
      throw new AppError(400, 'validation_error', 'The sale must end after it starts', [
        { path: 'endsAt', message: 'Choose an end time in the future, after the start' },
      ]);
    if (endsAt.getTime() - startsAt.getTime() > MAX_DAYS * 86_400_000)
      throw new AppError(400, 'validation_error', `A sale can run for ${MAX_DAYS} days at most`, [
        { path: 'endsAt', message: `At most ${MAX_DAYS} days` },
      ]);
    const sale = await this.db.sale.create({
      data: {
        id: newId(),
        storeId,
        getorioTenantId: session.getorioTenantId,
        name: input.name.trim(),
        percentOff: input.percentOff,
        scope: input.scope,
        categoryId: input.scope === 'category' ? (input.categoryId ?? null) : null,
        productIds: input.scope === 'products' ? [...new Set(input.productIds)] : undefined,
        startsAt,
        endsAt,
        showBar: input.showBar,
      },
    });
    await this.audit(session, storeId, 'sale.created', {
      name: sale.name,
      percentOff: sale.percentOff,
    });
    if (store.hostname) await this.revalidator.revalidateStore(storeId, [store.hostname]);
    return toDto(sale, now);
  }

  async update(session: Session, storeId: string, saleId: string, raw: unknown) {
    const store = await this.stores.get(session.getorioTenantId, storeId);
    const { active } = updateSchema.parse(raw);
    const current = await this.find(session.getorioTenantId, storeId, saleId);
    const sale = await this.db.sale.update({ where: { id: current.id }, data: { active } });
    await this.audit(session, storeId, active ? 'sale.resumed' : 'sale.stopped', {
      name: sale.name,
    });
    if (store.hostname) await this.revalidator.revalidateStore(storeId, [store.hostname]);
    return toDto(sale, this.now());
  }

  async remove(session: Session, storeId: string, saleId: string) {
    const store = await this.stores.get(session.getorioTenantId, storeId);
    const current = await this.find(session.getorioTenantId, storeId, saleId);
    await this.db.sale.delete({ where: { id: current.id } });
    await this.audit(session, storeId, 'sale.deleted', { name: current.name });
    if (store.hostname) await this.revalidator.revalidateStore(storeId, [store.hostname]);
  }

  private async find(tenantId: string, storeId: string, saleId: string) {
    const sale = await this.db.sale.findFirst({
      where: { id: saleId, storeId, getorioTenantId: tenantId },
    });
    if (!sale) throw notFound('Sale');
    return sale;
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
