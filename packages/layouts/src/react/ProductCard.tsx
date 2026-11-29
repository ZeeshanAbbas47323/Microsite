import { Stars } from './Stars';
import { formatMoney } from './theme';
import type { PublicProduct, RenderContext } from './types';
import { variantFor } from './variants';

export function ProductCard({
  ctx,
  product,
  priority = false,
  headingLevel = 3,
}: {
  ctx: RenderContext;
  product: PublicProduct;
  priority?: boolean;
  /** 2 when the list sits directly under the page title, 3 inside a titled section. */
  headingLevel?: 2 | 3;
}) {
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  const v = variantFor(ctx.config.layoutId);
  const image = product.images[0];
  const onSale =
    product.compareAtPrice !== null && Number(product.compareAtPrice) > Number(product.price);
  const percentOff = onSale
    ? Math.round((1 - Number(product.price) / Number(product.compareAtPrice)) * 100)
    : 0;
  return (
    <ctx.Link href={ctx.href(`/products/${encodeURIComponent(product.id)}`)} className={v.card}>
      <div className="relative overflow-hidden bg-[var(--ms-border)]">
        {image ? (
          <ctx.Image
            src={image.url}
            alt={image.alt || product.name}
            width={600}
            height={600}
            sizes="(min-width: 1024px) 25vw, (min-width: 640px) 33vw, 50vw"
            className={`${v.cardImage} transition duration-500 group-hover:scale-105`}
            priority={priority}
          />
        ) : (
          <div className={`${v.cardImage} aspect-square`} aria-hidden="true" />
        )}
        {!product.inStock ? (
          <span className="absolute start-2 top-2 rounded-full bg-black/75 px-2.5 py-1 text-xs font-semibold text-white">
            Out of stock
          </span>
        ) : onSale ? (
          <span className="absolute start-2 top-2 rounded-full bg-[var(--ms-secondary)] px-2.5 py-1 text-xs font-semibold text-[var(--ms-on-secondary)]">
            {percentOff >= 5 ? `-${percentOff}%` : 'Sale'}
          </span>
        ) : null}
      </div>
      <div className="flex flex-1 flex-col gap-1 p-3 sm:p-4">
        {product.category ? (
          <p className="text-xs uppercase tracking-wider text-[var(--ms-muted)]">
            {product.category.name}
          </p>
        ) : null}
        <Heading className="line-clamp-2 text-sm font-semibold sm:text-base">
          {product.name}
        </Heading>
        {product.rating?.count ? (
          <p className="flex items-center gap-1.5 text-xs text-[var(--ms-muted)]">
            <Stars value={product.rating.average} className="h-3.5 w-3.5" />
            <span>
              {product.rating.average.toFixed(1)} ({product.rating.count})
            </span>
          </p>
        ) : null}
        <p className="mt-auto flex items-baseline gap-2 text-sm">
          <span className="font-bold">{formatMoney(product.price, product.currency)}</span>
          {onSale ? (
            <s className="text-xs text-[var(--ms-muted)]">
              {formatMoney(product.compareAtPrice as string, product.currency)}
            </s>
          ) : null}
        </p>
      </div>
    </ctx.Link>
  );
}

export function ProductList({
  ctx,
  products,
  priorityCount = 0,
  headingLevel = 3,
}: {
  ctx: RenderContext;
  products: PublicProduct[];
  priorityCount?: number;
  headingLevel?: 2 | 3;
}) {
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4">
      {products.map((p, i) => (
        <li key={p.id} className="flex [&>a]:w-full">
          <ProductCard
            ctx={ctx}
            product={p}
            priority={i < priorityCount}
            headingLevel={headingLevel}
          />
        </li>
      ))}
    </ul>
  );
}
