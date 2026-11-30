import { moneySchema } from '@microstore/getorio-client';
import { cityShippingRatesSchema } from '@microstore/site-schema';
import { z } from 'zod';

/** Per-store settings kept in `stores.settings` (JSON). Values here are never filtered on in SQL. */
export const storeSettingsSchema = z.strictObject({
  shippingFlatFee: moneySchema,
  /** Orders at or above this subtotal ship free. Null disables free shipping. */
  freeShippingThreshold: moneySchema.nullable(),
  /** City-specific delivery fees; a matching city replaces the flat fee (Phase 3). */
  cityShippingRates: cityShippingRatesSchema.default([]),
  notifications: z.strictObject({
    /** Email the customer a confirmation when they gave an address. */
    customerEmail: z.boolean(),
    /** SMS/WhatsApp hook (adapter disabled by default, FR-5.8). */
    customerMessage: z.boolean(),
  }),
  whatsappButton: z.boolean(),
  rtl: z.boolean(),
  /** Product reviews (Phase 3). Stores saved before reviews existed get the defaults. */
  reviews: z
    .strictObject({
      /** Customers can read and write reviews. */
      enabled: z.boolean(),
      /** New reviews go live at once instead of waiting for the merchant. */
      autoPublish: z.boolean(),
      /** Only customers with an order for the product may review it. */
      buyersOnly: z.boolean(),
    })
    .default({ enabled: true, autoPublish: false, buyersOnly: false }),
  /** AI shopping assistant chat on the storefront. */
  assistant: z.strictObject({ enabled: z.boolean() }).default({ enabled: true }),
  /** Fake order shield: high-risk cash orders wait for the customer's confirmation. */
  risk: z.strictObject({ holdHighRisk: z.boolean() }).default({ holdHighRisk: true }),
  /** Loyalty points and referrals (off until the merchant switches it on). 1 point = Rs 1. */
  loyalty: z
    .strictObject({
      enabled: z.boolean(),
      /** Points earned per Rs 100 spent (after discounts, before delivery). */
      pointsPerHundred: z.number().int().min(1).max(50),
      /** Smallest number of points a customer can turn into a code. */
      minRedeem: z.number().int().min(10).max(100_000),
      /** Rs off a friend's first order, and points for the customer who referred them. */
      referralReward: z.number().int().min(0).max(100_000),
    })
    .default({ enabled: false, pointsPerHundred: 2, minRedeem: 100, referralReward: 200 }),
  /** Link-in-bio page (/links): a line under the store name and the products it shows. */
  bio: z
    .strictObject({
      headline: z.string().trim().max(120),
      productIds: z.array(z.string().min(1).max(64)).max(8),
    })
    .default({ headline: '', productIds: [] }),
});
export type StoreSettings = z.infer<typeof storeSettingsSchema>;

export const DEFAULT_STORE_SETTINGS: StoreSettings = {
  shippingFlatFee: '0.00',
  freeShippingThreshold: null,
  cityShippingRates: [],
  notifications: { customerEmail: true, customerMessage: false },
  whatsappButton: true,
  rtl: false,
  reviews: { enabled: true, autoPublish: false, buyersOnly: false },
  assistant: { enabled: true },
  risk: { holdHighRisk: true },
  loyalty: { enabled: false, pointsPerHundred: 2, minRedeem: 100, referralReward: 200 },
  bio: { headline: '', productIds: [] },
};

/** Partial update accepted by `PATCH /stores/:id/settings`. */
export const storeSettingsPatchSchema = z.strictObject({
  shippingFlatFee: moneySchema.optional(),
  freeShippingThreshold: moneySchema.nullable().optional(),
  cityShippingRates: cityShippingRatesSchema.optional(),
  notifications: storeSettingsSchema.shape.notifications.partial().optional(),
  whatsappButton: z.boolean().optional(),
  rtl: z.boolean().optional(),
  reviews: storeSettingsSchema.shape.reviews.unwrap().partial().optional(),
  assistant: storeSettingsSchema.shape.assistant.unwrap().partial().optional(),
  risk: storeSettingsSchema.shape.risk.unwrap().partial().optional(),
  loyalty: storeSettingsSchema.shape.loyalty.unwrap().partial().optional(),
  bio: storeSettingsSchema.shape.bio.unwrap().partial().optional(),
  /** Changing it keeps the old subdomain redirecting for 30 days (FR-6.6). */
  subdomain: z.string().optional(),
});
export type StoreSettingsPatch = z.infer<typeof storeSettingsPatchSchema>;

export function mergeSettings(current: StoreSettings, patch: StoreSettingsPatch): StoreSettings {
  const {
    subdomain: _subdomain,
    notifications,
    reviews,
    assistant,
    risk,
    loyalty,
    bio,
    ...rest
  } = patch;
  return storeSettingsSchema.parse({
    ...current,
    ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)),
    notifications: { ...current.notifications, ...notifications },
    reviews: { ...current.reviews, ...reviews },
    assistant: { ...current.assistant, ...assistant },
    risk: { ...current.risk, ...risk },
    loyalty: { ...current.loyalty, ...loyalty },
    bio: { ...current.bio, ...bio },
  });
}
