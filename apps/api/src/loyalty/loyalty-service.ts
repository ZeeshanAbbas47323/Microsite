import { randomInt } from 'node:crypto';
import { z } from 'zod';
import type { Db } from '../db';
import type { Customer, Prisma, Store } from '../generated/prisma/client';
import { AppError } from '../lib/errors';
import { newId } from '../lib/ids';
import { storeSettingsSchema } from '../stores/settings';
import type { StoreService } from '../stores/store-service';

const REWARD_DAYS = 90;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const randomCode = (n: number) =>
  Array.from({ length: n }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');

const redeemSchema = z.strictObject({ points: z.number().int().min(1).max(1_000_000) });

type Client = Db | Prisma.TransactionClient;

/**
 * Loyalty: customers with an account earn points on orders (1 point = Rs 1) and turn them into
 * one-time codes only they can use; their referral code gives a friend money off a first order
 * and earns them points. Everything rides on discount codes, so checkout pricing is unchanged.
 */
export class LoyaltyService {
  constructor(
    private readonly db: Db,
    private readonly stores: StoreService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private settings(store: Pick<Store, 'settings'>) {
    return storeSettingsSchema.parse(store.settings).loyalty;
  }

  /** After an order is placed: points for the buyer (account holders) and for their referrer. */
  async onOrderPlaced(store: Store, orderId: string) {
    const settings = this.settings(store);
    if (!settings.enabled) return;
    const order = await this.db.order.findUnique({
      where: { id: orderId },
      include: { customer: true, discount: true },
    });
    if (!order) return;
    const entries: {
      customerId: string;
      points: number;
      reason: 'order' | 'referral';
      note: string;
    }[] = [];
    if (order.customer?.passwordHash) {
      const spent = Number(order.subtotal.toFixed(2)) - Number(order.discountTotal.toFixed(2));
      const points = Math.floor(Math.max(0, spent) / 100) * settings.pointsPerHundred;
      if (points > 0)
        entries.push({
          customerId: order.customer.id,
          points,
          reason: 'order',
          note: order.orderRef,
        });
    }
    const referrer = order.discount?.kind === 'referral' ? order.discount.referrerCustomerId : null;
    if (referrer && settings.referralReward > 0)
      entries.push({
        customerId: referrer,
        points: settings.referralReward,
        reason: 'referral',
        note: `Friend ordered ${order.orderRef}`,
      });
    for (const e of entries)
      await this.add(this.db, store, e.customerId, e.points, e.reason, orderId, e.note);
  }

  /** A cancelled order takes back the points it gave. */
  async onOrderCancelled(storeId: string, orderId: string) {
    const given = await this.db.loyaltyEntry.findMany({
      where: { storeId, orderId, reason: { in: ['order', 'referral'] } },
    });
    const taken = await this.db.loyaltyEntry.count({
      where: { storeId, orderId, reason: 'reversal' },
    });
    if (!given.length || taken) return;
    for (const g of given)
      await this.add(
        this.db,
        { id: storeId, getorioTenantId: g.getorioTenantId },
        g.customerId,
        -g.points,
        'reversal',
        orderId,
        'Order cancelled',
      );
  }

  private async add(
    db: Client,
    store: Pick<Store, 'id' | 'getorioTenantId'>,
    customerId: string,
    points: number,
    reason: 'order' | 'referral' | 'redeem' | 'reversal' | 'adjust',
    orderId: string | null,
    note: string,
  ) {
    await db.loyaltyEntry.create({
      data: {
        id: newId(),
        storeId: store.id,
        getorioTenantId: store.getorioTenantId,
        customerId,
        points,
        reason,
        orderId,
        note: note.slice(0, 200),
      },
    });
    await db.customer.update({
      where: { id: customerId },
      data: { pointsBalance: { increment: points } },
    });
  }

  /** The customer's referral code (made on first use), kept in step with the store's reward. */
  private async referral(store: Store, customer: Customer) {
    const settings = this.settings(store);
    let code = customer.referralCode;
    if (!code) {
      const base = (customer.name.replace(/[^A-Za-z]/g, '').slice(0, 4) || 'FRND').toUpperCase();
      for (let i = 0; i < 5 && !code; i++) {
        const candidate = `${base}${randomCode(4)}`;
        const taken = await this.db.discount.findUnique({
          where: { storeId_code: { storeId: store.id, code: candidate } },
        });
        if (!taken) code = candidate;
      }
      if (!code) throw new AppError(503, 'service_unavailable', 'Please try again');
      await this.db.customer.update({ where: { id: customer.id }, data: { referralCode: code } });
    }
    const existing = await this.db.discount.findUnique({
      where: { storeId_code: { storeId: store.id, code } },
    });
    const value = settings.referralReward.toFixed(2);
    if (!existing)
      await this.db.discount.create({
        data: {
          id: newId(),
          storeId: store.id,
          getorioTenantId: store.getorioTenantId,
          code,
          description: `Referral from ${customer.name.split(/\s+/)[0] ?? 'a friend'}`,
          type: 'fixed',
          value,
          perCustomerLimit: 1,
          startsAt: this.now(),
          kind: 'referral',
          firstOrderOnly: true,
          referrerCustomerId: customer.id,
        },
      });
    else if (existing.value.toFixed(2) !== value)
      await this.db.discount.update({ where: { id: existing.id }, data: { value } });
    return code;
  }

  /** The "Rewards" part of a customer's account. */
  async account(store: Store, customer: Customer) {
    const settings = this.settings(store);
    if (!settings.enabled) return { enabled: false as const };
    const now = this.now();
    const [code, rewards, history] = await Promise.all([
      this.referral(store, customer),
      this.db.discount.findMany({
        where: {
          storeId: store.id,
          kind: 'reward',
          ownerCustomerId: customer.id,
          usedCount: 0,
          active: true,
          OR: [{ endsAt: null }, { endsAt: { gt: now } }],
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.db.loyaltyEntry.findMany({
        where: { storeId: store.id, customerId: customer.id },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
    ]);
    const fresh = await this.db.customer.findUniqueOrThrow({ where: { id: customer.id } });
    return {
      enabled: true as const,
      balance: fresh.pointsBalance,
      pointsPerHundred: settings.pointsPerHundred,
      minRedeem: settings.minRedeem,
      referral: { code, reward: settings.referralReward },
      rewards: rewards.map((r) => ({
        code: r.code,
        value: r.value.toFixed(2),
        endsAt: r.endsAt?.toISOString() ?? null,
      })),
      history: history.map((h) => ({
        points: h.points,
        reason: h.reason,
        note: h.note,
        createdAt: h.createdAt.toISOString(),
      })),
    };
  }

  /** Turns points into a one-time code only this customer can use. */
  async redeem(store: Store, customer: Customer, raw: unknown) {
    const settings = this.settings(store);
    if (!settings.enabled) throw new AppError(403, 'forbidden', 'Rewards are not available');
    const { points } = redeemSchema.parse(raw);
    if (points < settings.minRedeem)
      throw new AppError(400, 'validation_error', `Use at least ${settings.minRedeem} points`);
    const code = `PTS-${randomCode(6)}`;
    await this.db.$transaction(async (tx) => {
      const taken = await tx.customer.updateMany({
        where: { id: customer.id, pointsBalance: { gte: points } },
        data: { pointsBalance: { decrement: points } },
      });
      if (taken.count === 0) throw new AppError(400, 'validation_error', 'Not enough points');
      await tx.loyaltyEntry.create({
        data: {
          id: newId(),
          storeId: store.id,
          getorioTenantId: store.getorioTenantId,
          customerId: customer.id,
          points: -points,
          reason: 'redeem',
          note: code,
        },
      });
      await tx.discount.create({
        data: {
          id: newId(),
          storeId: store.id,
          getorioTenantId: store.getorioTenantId,
          code,
          description: `${points} points reward`,
          type: 'fixed',
          value: points.toFixed(2),
          usageLimit: 1,
          perCustomerLimit: 1,
          startsAt: this.now(),
          endsAt: new Date(this.now().getTime() + REWARD_DAYS * 86_400_000),
          kind: 'reward',
          ownerCustomerId: customer.id,
        },
      });
    });
    return { code, value: points.toFixed(2) };
  }

  // ---- Dashboard ---------------------------------------------------------------------------

  async overview(tenantId: string, storeId: string) {
    await this.stores.get(tenantId, storeId);
    const store = await this.db.store.findUniqueOrThrow({ where: { id: storeId } });
    const monthAgo = new Date(this.now().getTime() - 30 * 86_400_000);
    const base = { storeId, getorioTenantId: tenantId };
    const [members, outstanding, earned, redeemed, referralOrders, top, referrers, recent] =
      await Promise.all([
        this.db.customer.count({ where: { ...base, pointsBalance: { gt: 0 } } }),
        this.db.customer.aggregate({ where: base, _sum: { pointsBalance: true } }),
        this.db.loyaltyEntry.aggregate({
          where: { ...base, points: { gt: 0 }, createdAt: { gte: monthAgo } },
          _sum: { points: true },
        }),
        this.db.loyaltyEntry.aggregate({
          where: { ...base, reason: 'redeem', createdAt: { gte: monthAgo } },
          _sum: { points: true },
        }),
        this.db.order.aggregate({
          where: { ...base, status: { not: 'cancelled' }, discount: { kind: 'referral' } },
          _count: { _all: true },
          _sum: { total: true },
        }),
        this.db.customer.findMany({
          where: { ...base, pointsBalance: { gt: 0 } },
          orderBy: { pointsBalance: 'desc' },
          take: 5,
          select: { id: true, name: true, phone: true, pointsBalance: true },
        }),
        this.db.loyaltyEntry.groupBy({
          by: ['customerId'],
          where: { ...base, reason: 'referral' },
          _count: { _all: true },
          orderBy: { _count: { customerId: 'desc' } },
          take: 5,
        }),
        this.db.loyaltyEntry.findMany({
          where: base,
          orderBy: { createdAt: 'desc' },
          take: 15,
          include: { customer: { select: { name: true } } },
        }),
      ]);
    const names = new Map(
      (
        await this.db.customer.findMany({
          where: { id: { in: referrers.map((r) => r.customerId) } },
          select: { id: true, name: true },
        })
      ).map((c) => [c.id, c.name]),
    );
    return {
      settings: this.settings(store),
      stats: {
        members,
        outstanding: outstanding._sum.pointsBalance ?? 0,
        earned30: earned._sum.points ?? 0,
        redeemed30: Math.abs(redeemed._sum.points ?? 0),
        referralOrders: referralOrders._count._all,
        referralSales: (referralOrders._sum.total ?? 0).toFixed(2),
      },
      topCustomers: top.map((c) => ({
        id: c.id,
        name: c.name,
        phone: c.phone,
        points: c.pointsBalance,
      })),
      topReferrers: referrers.map((r) => ({
        id: r.customerId,
        name: names.get(r.customerId) ?? 'Customer',
        friends: r._count._all,
      })),
      recent: recent.map((e) => ({
        customer: e.customer.name,
        points: e.points,
        reason: e.reason,
        note: e.note,
        createdAt: e.createdAt.toISOString(),
      })),
    };
  }
}
