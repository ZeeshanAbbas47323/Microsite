import { pkPhoneSchema } from '@microstore/site-schema';
import { z } from 'zod';
import type { Session } from '../auth/sessions';
import type { Db } from '../db';
import type { Order, Store } from '../generated/prisma/client';
import { AppError, conflict, notFound } from '../lib/errors';
import { newId, randomToken } from '../lib/ids';
import type { StoreService } from '../stores/store-service';
import type { OrderSyncQueue } from './order-sync';
import type { LoyaltyService } from '../loyalty/loyalty-service';

const decisionSchema = z.strictObject({ action: z.enum(['confirm', 'cancel']) });
const blockSchema = z.strictObject({
  phone: pkPhoneSchema,
  reason: z.string().trim().max(200).optional(),
});

const money = (v: { toFixed(n: number): string }, currency: string) =>
  `${currency === 'PKR' ? 'Rs' : currency} ${Number(v.toFixed(2)).toLocaleString('en-PK', { maximumFractionDigits: 0 })}`;

/**
 * Fake order shield: confirmation links the merchant sends on WhatsApp, the customer's confirm /
 * refuse page, the merchant's own decision, and numbers the store will not take orders from.
 * A held order goes to Getorio only when confirmed.
 */
export class OrderShieldService {
  constructor(
    private readonly db: Db,
    private readonly stores: StoreService,
    private readonly queue: OrderSyncQueue,
    private readonly loyalty?: LoyaltyService,
  ) {}

  // ---- Dashboard ---------------------------------------------------------------------------

  /** The customer's confirm link and a ready WhatsApp message for it. */
  async confirmLink(tenantId: string, storeId: string, orderId: string) {
    const store = await this.stores.get(tenantId, storeId);
    let order = await this.find(tenantId, storeId, orderId);
    if (!store.url)
      throw new AppError(409, 'conflict', 'Publish your store to send confirmation links');
    if (!order.confirmToken)
      order = await this.db.order.update({
        where: { id: order.id },
        data: { confirmToken: randomToken(24) },
      });
    const url = `${store.url}/confirm/${order.confirmToken}`;
    const first = order.customerName.trim().split(/\s+/)[0] ?? '';
    const message = `Assalam-o-alaikum ${first}! ${store.name} se aapka order ${order.orderRef} (${money(order.total, order.currency)}, cash on delivery) confirm karne ke liye yeh link kholein: ${url}\n\nShukriya!`;
    if (order.confirmStatus === 'none')
      await this.db.order.update({ where: { id: order.id }, data: { confirmStatus: 'pending' } });
    const digits = order.customerPhone.replace(/\D/g, '');
    return {
      url,
      message,
      whatsappUrl: `https://wa.me/${digits}?text=${encodeURIComponent(message)}`,
    };
  }

  /** The merchant confirmed or cancelled the order themselves (e.g. after a phone call). */
  async decide(session: Session, storeId: string, orderId: string, raw: unknown) {
    const { action } = decisionSchema.parse(raw);
    const order = await this.find(session.getorioTenantId, storeId, orderId);
    if (action === 'confirm') await this.confirm(order);
    else await this.cancel(order, 'merchant');
    await this.audit(
      session,
      storeId,
      `order.${action === 'confirm' ? 'confirmed' : 'cancelled'}`,
      {
        orderRef: order.orderRef,
      },
    );
  }

  async blocked(tenantId: string, storeId: string) {
    await this.stores.get(tenantId, storeId);
    const rows = await this.db.blockedPhone.findMany({
      where: { storeId, getorioTenantId: tenantId },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
    return {
      items: rows.map((r) => ({
        id: r.id,
        phone: r.phone,
        reason: r.reason,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  }

  async block(session: Session, storeId: string, raw: unknown) {
    await this.stores.get(session.getorioTenantId, storeId);
    const { phone, reason } = blockSchema.parse(raw);
    const existing = await this.db.blockedPhone.findUnique({
      where: { storeId_phone: { storeId, phone } },
    });
    if (existing) throw conflict('This number is already blocked');
    const row = await this.db.blockedPhone.create({
      data: {
        id: newId(),
        storeId,
        getorioTenantId: session.getorioTenantId,
        phone,
        reason: reason || null,
      },
    });
    await this.audit(session, storeId, 'phone.blocked', { phone: phone.slice(-4) });
    return {
      id: row.id,
      phone: row.phone,
      reason: row.reason,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async unblock(session: Session, storeId: string, blockId: string) {
    await this.stores.get(session.getorioTenantId, storeId);
    const row = await this.db.blockedPhone.findFirst({
      where: { id: blockId, storeId, getorioTenantId: session.getorioTenantId },
    });
    if (!row) throw notFound('Blocked number');
    await this.db.blockedPhone.delete({ where: { id: row.id } });
    await this.audit(session, storeId, 'phone.unblocked', { phone: row.phone.slice(-4) });
  }

  // ---- Storefront (confirm link) -----------------------------------------------------------

  async view(store: Store, token: string) {
    const order = await this.byToken(store, token);
    return {
      orderRef: order.orderRef,
      customerName: order.customerName.trim().split(/\s+/)[0] ?? '',
      city: order.city,
      total: order.total.toFixed(2),
      currency: order.currency,
      items: order.items.map((i) => ({ name: i.nameSnapshot, qty: i.qty })),
      state:
        order.status === 'cancelled'
          ? ('cancelled' as const)
          : order.confirmStatus === 'confirmed'
            ? ('confirmed' as const)
            : ('waiting' as const),
      createdAt: order.createdAt.toISOString(),
    };
  }

  async respond(store: Store, token: string, raw: unknown) {
    const { action } = decisionSchema.parse(raw);
    const order = await this.byToken(store, token);
    if (order.status === 'cancelled') throw conflict('This order was already cancelled');
    if (action === 'confirm') await this.confirm(order);
    else await this.cancel(order, 'customer');
    return this.view(store, token);
  }

  // ---- Helpers -----------------------------------------------------------------------------

  private async confirm(order: Order) {
    if (order.status === 'cancelled') throw conflict('This order was cancelled');
    const release = order.status === 'on_hold';
    await this.db.order.update({
      where: { id: order.id },
      data: {
        confirmStatus: 'confirmed',
        confirmedAt: new Date(),
        ...(release ? { status: 'pending_sync' } : {}),
      },
    });
    if (release) await this.queue.enqueue(order.id).catch(() => undefined);
  }

  private async cancel(order: Order, by: 'customer' | 'merchant') {
    if (order.status === 'synced' || order.status === 'sync_failed') {
      if (by === 'merchant')
        throw new AppError(409, 'conflict', 'This order is already in Getorio. Cancel it there.');
      // The customer refused after it was sent: record it so the merchant sees it.
      await this.db.order.update({ where: { id: order.id }, data: { confirmStatus: 'declined' } });
      return;
    }
    await this.db.order.update({
      where: { id: order.id },
      data: {
        status: 'cancelled',
        confirmStatus: by === 'customer' ? 'declined' : order.confirmStatus,
      },
    });
    await this.loyalty?.onOrderCancelled(order.storeId, order.id).catch(() => undefined);
  }

  private async byToken(store: Store, token: string) {
    if (!/^[A-Za-z0-9_-]{20,48}$/.test(token)) throw notFound('Order');
    const order = await this.db.order.findFirst({
      where: { confirmToken: token, storeId: store.id },
      include: { items: true },
    });
    if (!order) throw notFound('Order');
    return order;
  }

  private async find(tenantId: string, storeId: string, orderId: string) {
    const order = await this.db.order.findFirst({
      where: { id: orderId, storeId, getorioTenantId: tenantId },
    });
    if (!order) throw notFound('Order');
    return order;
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
