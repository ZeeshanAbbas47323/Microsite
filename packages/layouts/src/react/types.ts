import type { ComponentType, ReactNode } from 'react';
import type { Page, Section, SiteConfig } from '@microstore/site-schema';

/** Product as returned by the public API (`GET /public/products`). */
export interface PublicProduct {
  id: string;
  sku: string;
  name: string;
  description: string;
  price: string;
  compareAtPrice: string | null;
  currency: string;
  images: { url: string; alt: string }[];
  category: { id: string; name: string } | null;
  featured: boolean;
  inStock: boolean;
  variants: {
    id: string;
    name: string;
    options: Record<string, string>;
    price: string;
    inStock: boolean;
  }[];
  /** Published reviews: average stars and how many. Null or missing when there are none. */
  rating?: { average: number; count: number } | null;
  /** Running flash sale on this product (its price is already lowered). */
  sale?: { name: string; percentOff: number; endsAt: string } | null;
}

/** A product category with one of its product photos, for "Shop by category" tiles. */
export interface CategoryTile {
  id: string;
  name: string;
  imageUrl: string | null;
}

export interface StoreInfo {
  name: string;
  hostname: string;
  currency: string;
  settings: {
    whatsappButton: boolean;
    rtl: boolean;
    shippingFlatFee: string;
    freeShippingThreshold: string | null;
    /** Missing from stores cached before Phase 3. */
    cityShippingRates?: { city: string; fee: string }[];
    /** Product reviews; missing from stores cached before reviews existed. */
    reviews?: { enabled: boolean; buyersOnly: boolean };
    /** AI shopping assistant available on this store. */
    assistant?: boolean;
    /** Loyalty points and referrals. */
    loyalty?: { enabled: boolean; pointsPerHundred: number; referralReward: number };
  };
}

export interface LinkProps {
  href: string;
  className?: string;
  children: ReactNode;
  'aria-current'?: 'page';
  'aria-label'?: string;
}

export interface ImageProps {
  src: string;
  alt: string;
  width: number;
  height: number;
  sizes?: string;
  priority?: boolean;
  className?: string;
  /** Editor markers (`data-ms-image`), passed through to the <img>. */
  [data: `data-${string}`]: string | undefined;
}

/**
 * Everything a layout needs to render. Layouts only read the config and this context; they never
 * hold merchant data and do not depend on a framework (the app injects Link and Image).
 */
export interface RenderContext {
  config: SiteConfig;
  store: StoreInfo;
  /** Builds an internal URL (keeps the preview token when previewing). */
  href: (path: string) => string;
  Link: ComponentType<LinkProps>;
  Image: ComponentType<ImageProps>;
  /** Products already loaded for each productGrid section, by section id. */
  sectionProducts: Record<string, PublicProduct[]>;
  /** Category tiles for each categoryGrid section, by section id. */
  sectionCategories?: Record<string, CategoryTile[]>;
  /** Current path, for aria-current in the navbar. */
  currentPath: string;
  /** Interactive cart link (client component) rendered in the navbar. */
  cartSlot?: ReactNode;
  /**
   * Draft preview inside the theme editor: sections carry `data-ms-section` so the editor can
   * highlight and select them.
   */
  editable?: boolean;
}

export type { Page, Section, SiteConfig };
