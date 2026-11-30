import { createHash, randomInt } from 'node:crypto';
import { fromMinorUnits, toMinorUnits, type GetorioProduct } from '@microstore/getorio-client';
import { baseShippingFee, emailSchema, pkPhoneSchema, plainText } from '@microstore/site-schema';
import { z } from 'zod';
import type { CatalogService } from '../catalog/catalog-service';
import type { Db } from '../db';
import { Prisma, type Store } from '../generated/prisma/client';
import { AppError, conflict } from '../lib/errors';
import { newId, randomToken } from '../lib/ids';
import { assessRisk } from './risk';
import { markRecovered } from './abandoned';
import { campaignSlug, recordSourceOrder, trafficSource } from '../stores/analytics';
import type { LoyaltyService } from '../loyalty/loyalty-service';
import { runningSales, saleFor, salePrice } from '../sales/sale-service';
import { storeSettingsSchema } from '../stores/settings';
import { recordCustomerOrder, type CustomerAccountService } from '../customers/customer-accounts';
import {
  describeDiscount,
  evaluateDiscount,
  reserveDiscount,
  type AppliedDiscount,
} from '../discounts/discount-service';
import type { NotificationQueue } from '../notifications/queue';
import type { CaptchaVerifier } from './captcha';
import type { OrderSyncQueue } from './order-sync';

export const MAX_CART_LINES = 50;
export const MAX_LINE_QTY = 99;

// Letters (any script), spaces and a few name punctuation marks; must contain at least two letters.
const personName = plainText(120, { min: 2 }).refine(
  (v) => (v.match(/\p{L}/gu) ?? []).length >= 2,
  {
    error: 'Please enter your full name',
  },
);

export const checkoutBodySchema = z.strictObject({
  customer: z.strictObject({
    name: personName,
    phone: pkPhoneSchema,
    email: z.union([z.literal(''), emailSchema]).optional(),
  }),
  shipping: z.strictObject({
    address: plainText(250, { min: 5 }),
    city: plainText(80, { min: 2 }),
  }),
  notes: plainText(500, { multiline: true }).optional(),
  items: z
    .array(
      z.strictObject({
        productId: z.string().min(1).max(64),
        variantId: z.string().min(1).max(64).nullable().optional(),
        qty: z.number().int().min(1).max(MAX_LINE_QTY),
      }),
    )
    .min(1)
    .max(MAX_CART_LINES),
  paymentMethod: z.literal('cod').default('cod'),
  /** Discount code typed at checkout; checked and applied on the server. */
  discountCode: z.string().trim().max(32).optional(),
  /** Honeypot: hidden in the form, must stay empty (FR-5.9). */
  website: z.string().max(200).optional(),
  /** Cloudflare Turnstile token, required only when CAPTCHA is enabled. */
  captchaToken: z.string().max(2048).optional(),
  /** The saved checkout (abandoned cart recovery) this order completes. */
  checkoutToken: z.string().max(48).optional(),
  /** Traffic source of the shopper's session (analytics). */
  source: z.string().max(20).optional(),
  /** utm_campaign of the session: which WhatsApp campaign or social post brought the order. */
  campaign: z.string().max(60).optional(),
});
export type CheckoutBody = z.input<typeof checkoutBodySchema>;

/** "Apply" on the checkout page: prices the cart with a code without placing an order. */
export const quoteBodySchema = z.strictObject({
  items: checkoutBodySchema.shape.items,
  city: z.string().trim().max(80).default(''),
  phone: z.union([z.literal(''), pkPhoneSchema]).optional(),
  discountCode: z.string().trim().min(1).max(32),
});

export const idempotencyKeySchema = z.string().regex(/^[A-Za-z0-9_-]{16,128}$/, {
  error: 'Idempotency-Key header must be 16-128 URL-safe characters',
});

/** Payment methods (FR-5.3). Only COD in MVP; gateways plug in here later. */
export interface PaymentMethod {
  id: string;
  /** Whether the order needs an online payment before it is confirmed. */
  requiresOnlinePayment: boolean;
}
export const PAYMENT_METHODS: Record<string, PaymentMethod> = {
  cod: { id: 'cod', requiresOnlinePayment: false },
};

const REF_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function generateOrderRef(): string {
  let ref = 'MS-';
  for (let i = 0; i < 7; i++) ref += REF_ALPHABET[randomInt(REF_ALPHABET.length)];
  return ref;
}

interface PricedLine {
  product: GetorioProduct;
  variantId: string | null;
  name: string;
  sku: string;
  qty: number;
  unitMinor: number;
}

export interface OrderSummary {
  orderRef: string;
  status: string;
  currency: string;
  subtotal: string;
  shippingFee: string;
  discountCode: string | null;
  discountTotal: string;
  total: string;
  paymentMethod: string;
  items: {
    productId: string;
    variantId: string | null;
    name: string;
    qty: number;
    unitPrice: string;
    lineTotal: string;
  }[];
  createdAt: string;
}

export class CheckoutService {
  constructor(
    private readonly db: Db,
    private readonly catalog: CatalogService,
    private readonly queue: OrderSyncQueue,
    private readonly extras: {
      notifications?: NotificationQueue;
      captcha?: CaptchaVerifier;
      accounts?: CustomerAccountService;
      loyalty?: LoyaltyService;
      onOrderPlaced?: () => void;
    } = {},
  ) {}

  /**
   * FR-5.5: re-validates and re-prices the cart from Getorio, stores the order as `pending_sync`
   * and enqueues the Getorio sync. The order is persisted before any external write (§9.3).
   */
  async placeOrder(
    store: Store,
    rawBody: unknown,
    idempotencyKey: string,
    remoteIp = '',
    customerToken?: string,
  ): Promise<{ order: OrderSummary; created: boolean }> {
    const body = checkoutBodySchema.parse(rawBody);
    if (body.website) throw new AppError(400, 'bad_request', 'Your order could not be placed');
    const requestHash = hashRequest(body);

    const existing = await this.findExisting(store.id, idempotencyKey);
    if (existing) {
      if (existing.requestHash !== requestHash)
        throw conflict('This checkout was already submitted with a different cart');
      return { order: toSummary(existing), created: false };
    }

    // Checked after the idempotent replay: a retried request cannot reuse a spent token.
    if (this.extras.captcha && !(await this.extras.captcha.verify(body.captchaToken, remoteIp))) {
      throw new AppError(400, 'captcha_failed', 'Please complete the security check and try again');
    }

    // Fake order shield: numbers the merchant blocked cannot order.
    const blocked = await this.db.blockedPhone.findUnique({
      where: { storeId_phone: { storeId: store.id, phone: body.customer.phone } },
      select: { id: true },
    });
    if (blocked)
      throw new AppError(
        403,
        'forbidden',
        'We could not place this order. Please contact the store on WhatsApp or phone.',
      );

    const { lines, unverified } = await this.priceLines(store, mergeLines(body.items));
    const subtotalMinor = lines.reduce((sum, l) => sum + l.unitMinor * l.qty, 0);
    const baseShippingMinor = shippingFor(store, subtotalMinor, body.shipping.city);
    const signedIn = (await this.extras.accounts?.resolve(store, customerToken)) ?? null;
    const applied: AppliedDiscount | null = body.discountCode
      ? await evaluateDiscount(this.db, store.id, body.discountCode, {
          subtotalMinor,
          shippingMinor: baseShippingMinor,
          phone: body.customer.phone,
        })
      : null;
    const shippingMinor = applied ? applied.shippingMinor : baseShippingMinor;
    const discountMinor = applied?.discountMinor ?? 0;
    const totalMinor = subtotalMinor - discountMinor + shippingMinor;

    const risk = await assessRisk(this.db, {
      storeId: store.id,
      phone: body.customer.phone,
      name: body.customer.name,
      address: body.shipping.address,
      totalMinor,
    });
    const hold =
      risk.level === 'high' && storeSettingsSchema.parse(store.settings).risk.holdHighRisk;

    const orderId = newId();
    try {
      await this.db.$transaction(async (tx) => {
        if (applied) await reserveDiscount(tx, applied.discount);
        const customerId = await recordCustomerOrder(
          tx,
          store,
          {
            name: body.customer.name,
            phone: body.customer.phone,
            email: body.customer.email || null,
            city: body.shipping.city,
            totalMinor,
          },
          signedIn,
          new Date(),
        );
        await tx.order.create({
          data: {
            id: orderId,
            storeId: store.id,
            getorioTenantId: store.getorioTenantId,
            orderRef: await this.uniqueRef(tx),
            idempotencyKey,
            requestHash,
            status: hold ? 'on_hold' : 'pending_sync',
            source: trafficSource(body.source),
            campaign: campaignSlug(body.campaign),
            riskScore: risk.score,
            riskLevel: risk.level,
            riskReasons: risk.reasons,
            confirmToken: risk.level === 'low' ? null : randomToken(24),
            confirmStatus: hold ? 'pending' : 'none',
            customerName: body.customer.name,
            customerPhone: body.customer.phone,
            customerEmail: body.customer.email || null,
            address: body.shipping.address,
            city: body.shipping.city,
            notes: body.notes || null,
            subtotal: fromMinorUnits(subtotalMinor),
            shippingFee: fromMinorUnits(shippingMinor),
            discountId: applied?.discount.id ?? null,
            discountCode: applied?.discount.code ?? null,
            discountTotal: fromMinorUnits(discountMinor),
            customerId,
            viaAccount: signedIn !== null,
            total: fromMinorUnits(totalMinor),
            currency: store.currency,
            paymentMethod: PAYMENT_METHODS[body.paymentMethod]?.id ?? 'cod',
            stockUnverified: unverified,
            items: {
              create: lines.map((l) => ({
                id: newId(),
                getorioTenantId: store.getorioTenantId,
                getorioProductId: l.product.id,
                variantId: l.variantId,
                sku: l.sku,
                nameSnapshot: l.name,
                unitPrice: fromMinorUnits(l.unitMinor),
                qty: l.qty,
                lineTotal: fromMinorUnits(l.unitMinor * l.qty),
              })),
            },
          },
        });
      });
    } catch (error) {
      // A concurrent submit with the same key won the race: answer like a retry.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const winner = await this.findExisting(store.id, idempotencyKey);
        if (winner && winner.requestHash === requestHash)
          return { order: toSummary(winner), created: false };
        if (winner) throw conflict('This checkout was already submitted with a different cart');
      }
      throw error;
    }

    // Analytics: orders and revenue per traffic source.
    const source = trafficSource(body.source);
    if (source)
      await recordSourceOrder(this.db, store, source, fromMinorUnits(totalMinor)).catch(
        () => undefined,
      );
    // Abandoned cart recovery: this order wins back the shopper's saved checkout.
    await markRecovered(this.db, store.id, {
      token: body.checkoutToken,
      phone: body.customer.phone,
      orderId,
    }).catch(() => undefined);
    // If enqueueing fails the order stays pending_sync and the sweeper picks it up. Held orders
    // go to Getorio only once the customer confirms.
    if (!hold) await this.queue.enqueue(orderId).catch(() => undefined);
    // Customer email / message is queued: best effort, never blocks or fails the order.
    await this.extras.notifications?.orderPlaced(orderId).catch(() => undefined);
    // Loyalty points for the buyer and their referrer: best effort, never fails the order.
    await this.extras.loyalty?.onOrderPlaced(store, orderId).catch(() => undefined);
    this.extras.onOrderPlaced?.();
    const order = await this.db.order.findUniqueOrThrow({
      where: { id: orderId },
      include: { items: true },
    });
    return { order: toSummary(order), created: true };
  }

  /** Prices the cart with a discount code for the checkout page (nothing is reserved). */
  async quote(store: Store, rawBody: unknown) {
    const body = quoteBodySchema.parse(rawBody);
    const { lines } = await this.priceLines(store, mergeLines(body.items));
    const subtotalMinor = lines.reduce((sum, l) => sum + l.unitMinor * l.qty, 0);
    const baseShippingMinor = shippingFor(store, subtotalMinor, body.city);
    const applied = await evaluateDiscount(this.db, store.id, body.discountCode, {
      subtotalMinor,
      shippingMinor: baseShippingMinor,
      phone: body.phone || null,
    });
    return {
      discount: {
        code: applied.discount.code,
        type: applied.discount.type,
        summary: describeDiscount(applied.discount),
        amount: fromMinorUnits(applied.discountMinor),
        freeShipping: applied.discount.type === 'free_shipping',
      },
      subtotal: fromMinorUnits(subtotalMinor),
      shippingFee: fromMinorUnits(applied.shippingMinor),
      total: fromMinorUnits(subtotalMinor - applied.discountMinor + applied.shippingMinor),
    };
  }

  private findExisting(storeId: string, idempotencyKey: string) {
    return this.db.order.findUnique({
      where: { storeId_idempotencyKey: { storeId, idempotencyKey } },
      include: { items: true },
    });
  }

  private async uniqueRef(tx: Prisma.TransactionClient) {
    for (let i = 0; i < 5; i++) {
      const ref = generateOrderRef();
      if (!(await tx.order.findUnique({ where: { orderRef: ref }, select: { id: true } })))
        return ref;
    }
    throw new Error('Could not allocate an order reference');
  }

  private async priceLines(
    store: Store,
    items: { productId: string; variantId: string | null; qty: number }[],
  ) {
    const problems: { productId: string; variantId: string | null; reason: string }[] = [];
    const lines: PricedLine[] = [];
    let unverified = false;
    // Flash sales lower the price here too, so checkout charges what the store shows.
    const sales = await runningSales(this.db, store.id);
    const price = (product: GetorioProduct, value: string) => {
      const sale = saleFor(sales, product);
      return toMinorUnits(sale ? salePrice(value, sale.percentOff) : value);
    };

    for (const item of items) {
      const res = await this.catalog.getForCheckout(store.getorioTenantId, item.productId);
      unverified ||= res.unverified;
      const product = res.product;
      if (!product || !product.active || !product.microstore.visible) {
        problems.push({ ...item, reason: 'unavailable' });
        continue;
      }
      if (product.currency !== store.currency) {
        problems.push({ ...item, reason: 'unavailable' });
        continue;
      }
      const activeVariants = product.variants.filter((v) => v.active);
      if (activeVariants.length > 0 || item.variantId) {
        const variant = activeVariants.find((v) => v.id === item.variantId);
        if (!variant) {
          problems.push({ ...item, reason: item.variantId ? 'unavailable' : 'variant_required' });
          continue;
        }
        if (variant.stockQty < item.qty) {
          problems.push({
            ...item,
            reason: variant.stockQty > 0 ? 'insufficient_stock' : 'out_of_stock',
          });
          continue;
        }
        lines.push({
          product,
          variantId: variant.id,
          name: `${product.name} - ${variant.name}`.slice(0, 200),
          sku: variant.sku,
          qty: item.qty,
          unitMinor: price(product, variant.price),
        });
        continue;
      }
      if (product.stockQty < item.qty) {
        problems.push({
          ...item,
          reason: product.stockQty > 0 ? 'insufficient_stock' : 'out_of_stock',
        });
        continue;
      }
      lines.push({
        product,
        variantId: null,
        name: product.name,
        sku: product.sku,
        qty: item.qty,
        unitMinor: price(product, product.price),
      });
    }

    if (problems.length) {
      throw new AppError(
        409,
        'out_of_stock',
        'Some items in your cart are no longer available',
        problems,
      );
    }
    return { lines, unverified };
  }
}

function shippingFor(store: Store, subtotalMinor: number, city: string) {
  const settings = storeSettingsSchema.parse(store.settings);
  const threshold =
    settings.freeShippingThreshold === null ? null : toMinorUnits(settings.freeShippingThreshold);
  return threshold !== null && subtotalMinor >= threshold
    ? 0
    : toMinorUnits(baseShippingFee(settings, city));
}

/** Same product+variant lines are merged so quantities are checked against stock together. */
function mergeLines(items: CheckoutBodyItem[]) {
  const merged = new Map<string, { productId: string; variantId: string | null; qty: number }>();
  for (const item of items) {
    const variantId = item.variantId ?? null;
    const k = `${item.productId}\u0000${variantId ?? ''}`;
    const prev = merged.get(k);
    if (prev) prev.qty += item.qty;
    else merged.set(k, { productId: item.productId, variantId, qty: item.qty });
  }
  for (const line of merged.values()) {
    if (line.qty > MAX_LINE_QTY) {
      throw new AppError(400, 'validation_error', `At most ${MAX_LINE_QTY} of one item per order`);
    }
  }
  return [...merged.values()];
}
type CheckoutBodyItem = z.output<typeof checkoutBodySchema>['items'][number];

function hashRequest(body: z.output<typeof checkoutBodySchema>) {
  const normalized = {
    customer: body.customer,
    shipping: body.shipping,
    notes: body.notes ?? '',
    items: mergeLines(body.items).sort((a, b) =>
      `${a.productId}:${a.variantId}`.localeCompare(`${b.productId}:${b.variantId}`),
    ),
    paymentMethod: body.paymentMethod,
    discountCode: body.discountCode?.toUpperCase() ?? '',
  };
  return createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
}

type OrderWithItems = Prisma.OrderGetPayload<{ include: { items: true } }>;

export function toSummary(order: OrderWithItems): OrderSummary {
  return {
    orderRef: order.orderRef,
    status: order.status === 'cancelled' ? 'cancelled' : 'received',
    currency: order.currency,
    subtotal: order.subtotal.toFixed(2),
    shippingFee: order.shippingFee.toFixed(2),
    discountCode: order.discountCode,
    discountTotal: order.discountTotal.toFixed(2),
    total: order.total.toFixed(2),
    paymentMethod: order.paymentMethod,
    items: order.items.map((i) => ({
      productId: i.getorioProductId,
      variantId: i.variantId,
      name: i.nameSnapshot,
      qty: i.qty,
      unitPrice: i.unitPrice.toFixed(2),
      lineTotal: i.lineTotal.toFixed(2),
    })),
    createdAt: order.createdAt.toISOString(),
  };
}
