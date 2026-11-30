'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Badge } from '@/components/ui';
import { api } from './api';
import { Icon, PATHS } from './editor/icons';
import { useT } from './i18n';
import { useDashboard } from './session';

interface NavItem {
  href: string;
  label: string;
  icon: string;
}

interface NavGroup extends NavItem {
  /** Pages under this heading; the heading itself opens the first one. */
  children?: { href: string; label: string }[];
}

/** Shopify-style: a few headings, each opening its own pages underneath. */
const NAV: NavGroup[] = [
  { href: '/dashboard', label: 'Overview', icon: PATHS.home },
  { href: '/dashboard/live', label: 'Live', icon: PATHS.pulse },
  {
    href: '/dashboard/orders',
    label: 'Orders',
    icon: PATHS.orders,
    children: [
      { href: '/dashboard/orders', label: 'All orders' },
      { href: '/dashboard/abandoned', label: 'Abandoned carts' },
    ],
  },
  { href: '/dashboard/products', label: 'Products', icon: PATHS.products },
  {
    href: '/dashboard/customers',
    label: 'Customers',
    icon: PATHS.customers,
    children: [
      { href: '/dashboard/customers', label: 'All customers' },
      { href: '/dashboard/reviews', label: 'Reviews' },
      { href: '/dashboard/loyalty', label: 'Loyalty' },
    ],
  },
  { href: '/dashboard/analytics', label: 'Analytics', icon: PATHS.trendUp },
  {
    href: '/dashboard/discounts',
    label: 'Marketing',
    icon: PATHS.megaphone,
    children: [
      { href: '/dashboard/discounts', label: 'Discounts' },
      { href: '/dashboard/sales', label: 'Flash sales' },
      { href: '/dashboard/campaigns', label: 'WhatsApp campaigns' },
      { href: '/dashboard/social', label: 'Social kit' },
    ],
  },
  {
    href: '/dashboard/design',
    label: 'Online store',
    icon: PATHS.design,
    children: [
      { href: '/dashboard/design', label: 'Design' },
      { href: '/dashboard/domains', label: 'Domains' },
    ],
  },
];
/** Every page as one flat row (phones scroll it sideways). */
const FLAT: NavItem[] = NAV.flatMap((g) =>
  g.children ? g.children.map((c) => ({ ...c, icon: g.icon })) : [g],
);
const SETTINGS: NavItem = { href: '/dashboard/settings', label: 'Settings', icon: PATHS.settings };
const ADMIN: NavItem = { href: '/dashboard/admin', label: 'Admin', icon: PATHS.admin };

export function StatusBadge({ status }: { status: 'draft' | 'published' | 'suspended' }) {
  const t = useT();
  return status === 'published' ? (
    <Badge tone="green">{t('Live')}</Badge>
  ) : status === 'suspended' ? (
    <Badge tone="red">{t('Suspended')}</Badge>
  ) : (
    <Badge tone="amber">{t('Not published')}</Badge>
  );
}

export function DashboardShell({ children }: { children: ReactNode }) {
  const { store, session, locale, setLocale } = useDashboard();
  const t = useT();
  const isAdmin = session.merchant.role === 'platform_admin';
  const pathname = usePathname();
  const router = useRouter();
  const onboarding = pathname.startsWith('/dashboard/onboarding');
  // Platform admins usually have no store of their own.
  const adminPage = pathname.startsWith('/dashboard/admin');
  // Sidebar groups opened by hand. Every hook stays above the early returns below (the design
  // editor renders without the shell), so the hook order never changes between pages.
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!store && !onboarding && !(adminPage && isAdmin))
      router.replace(isAdmin ? '/dashboard/admin' : '/dashboard/onboarding');
    // Having a store while on onboarding means it was just created: continue in the editor.
    if (store && onboarding) router.replace('/dashboard/design?welcome=1');
  }, [store, onboarding, adminPage, isAdmin, router]);

  async function logout() {
    await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
    router.replace('/?signed_out=1');
  }

  if (!store) {
    if (adminPage && isAdmin)
      return <div className="min-h-dvh bg-neutral-50 px-4 py-6 sm:px-8">{children}</div>;
    return onboarding ? <div className="min-h-dvh bg-neutral-50">{children}</div> : null;
  }

  // The theme editor is full-screen with its own top bar (and an Exit link back here).
  if (pathname.startsWith('/dashboard/design')) return <>{children}</>;

  const isActive = (href: string) =>
    href === '/dashboard' ? pathname === href : pathname.startsWith(href);

  const link = (item: NavItem) => {
    const active = isActive(item.href);
    return (
      <li key={item.href}>
        <Link
          href={item.href}
          {...(active ? { 'aria-current': 'page' as const } : {})}
          className={`flex h-9 items-center gap-2.5 whitespace-nowrap rounded-lg px-2.5 text-sm ${active ? 'bg-white font-semibold text-neutral-900 shadow-[0_1px_2px_rgba(0,0,0,0.06)] ring-1 ring-neutral-200/70' : 'font-medium text-neutral-700 hover:bg-neutral-200/60 hover:text-neutral-900'}`}
        >
          <span className={active ? 'text-neutral-900' : 'text-neutral-500'}>
            <Icon d={item.icon} className="h-[18px] w-[18px]" />
          </span>
          {t(item.label)}
        </Link>
      </li>
    );
  };

  const groupActive = (g: NavGroup) =>
    g.children ? g.children.some((c) => isActive(c.href)) : isActive(g.href);

  const group = (g: NavGroup) => {
    if (!g.children) return link(g);
    const active = groupActive(g);
    const open = active || expanded.has(g.label);
    const listId = `nav-${g.label.toLowerCase().replace(/\s+/g, '-')}`;
    return (
      <li key={g.label}>
        <div className="flex items-center">
          <Link
            href={g.href}
            className={`flex h-9 min-w-0 flex-1 items-center gap-2.5 whitespace-nowrap rounded-lg px-2.5 text-sm ${active ? 'font-semibold text-neutral-900' : 'font-medium text-neutral-700 hover:bg-neutral-200/60 hover:text-neutral-900'}`}
          >
            <span className={active ? 'text-neutral-900' : 'text-neutral-500'}>
              <Icon d={g.icon} className="h-[18px] w-[18px]" />
            </span>
            {t(g.label)}
          </Link>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={listId}
            aria-label={`${open ? t('Hide') : t('Show')} ${t(g.label)}`}
            disabled={active}
            onClick={() =>
              setExpanded((s) => {
                const next = new Set(s);
                if (next.has(g.label)) next.delete(g.label);
                else next.add(g.label);
                return next;
              })
            }
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-neutral-500 hover:bg-neutral-200/60 hover:text-neutral-900 disabled:pointer-events-none disabled:opacity-0"
          >
            <Icon
              d={PATHS.chevron}
              className={`h-4 w-4 transition-transform ${open ? 'rotate-90' : ''}`}
            />
          </button>
        </div>
        {open ? (
          <ul id={listId} className="mb-1 ms-[19px] space-y-0.5 border-s border-neutral-300 ps-2.5">
            {g.children.map((c) => {
              const on = isActive(c.href);
              return (
                <li key={c.href}>
                  <Link
                    href={c.href}
                    {...(on ? { 'aria-current': 'page' as const } : {})}
                    className={`flex h-8 items-center rounded-lg px-2.5 text-sm ${on ? 'bg-white font-semibold text-neutral-900 shadow-[0_1px_2px_rgba(0,0,0,0.06)] ring-1 ring-neutral-200/70' : 'text-neutral-700 hover:bg-neutral-200/60 hover:text-neutral-900'}`}
                  >
                    {t(c.label)}
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : null}
      </li>
    );
  };

  const initial = store.name.trim()[0]?.toUpperCase() ?? 'M';
  const live = Boolean(store.url) && store.status === 'published';

  return (
    <div className="min-h-dvh bg-[#f1f1f1] text-neutral-900">
      {/* Product header, shared look with Orio's other products */}
      <header className="sticky top-0 z-40 flex h-16 items-center gap-3 bg-[#1f1f1f] px-3 text-white sm:px-4">
        <Link
          href="/dashboard"
          aria-label="Orio Microsite home"
          className="flex shrink-0 items-center rounded-md focus-visible:outline-white"
        >
          <img
            src="/brand/orio-microsite-logo.svg"
            alt="Orio Microsite"
            width={103}
            height={44}
            className="h-11 w-auto"
          />
        </Link>

        <div className="ms-auto flex items-center gap-1.5">
          {live ? (
            <a
              href={store.url ?? undefined}
              target="_blank"
              rel="noopener noreferrer"
              className="flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium text-white/85 hover:bg-white/10 hover:text-white"
            >
              <Icon d={PATHS.external} className="h-4 w-4" />
              <span className="hidden sm:inline">{t('View store')}</span>
              <span className="sr-only sm:hidden">{t('View store')}</span>
            </a>
          ) : null}
          <Link
            href="/dashboard/settings"
            aria-label={t('Settings')}
            title={t('Settings')}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-white/85 hover:bg-white/10 hover:text-white"
          >
            <Icon d={PATHS.settings} className="h-[18px] w-[18px]" />
          </Link>
          <AccountMenu
            initial={initial}
            storeName={store.name}
            label={t('Account')}
            onSignOut={logout}
          >
            <LanguageSwitch locale={locale} onChange={setLocale} label={t('Language')} />
          </AccountMenu>
        </div>
      </header>

      <div className="md:grid md:grid-cols-[240px_1fr]">
        <aside className="border-b border-neutral-200 bg-[#ebebeb] md:sticky md:top-16 md:flex md:h-[calc(100dvh-4rem)] md:flex-col md:border-b-0 md:border-e">
          {/* Store */}
          <div className="flex items-center gap-2.5 px-3 pb-2 pt-3 md:px-4 md:pt-4">
            <span
              aria-hidden="true"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-600 text-sm font-semibold text-white"
            >
              {initial}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold leading-tight">{store.name}</p>
              <p className="text-xs text-neutral-500">Microstore</p>
            </div>
            <StatusBadge status={store.status} />
          </div>

          <nav
            aria-label={t('Dashboard')}
            className="overflow-x-auto px-2 pb-2 md:flex-1 md:overflow-y-auto md:pt-2"
          >
            {/* Phones: one sideways-scrolling row of every page. */}
            <ul className="flex gap-0.5 md:hidden">
              {FLAT.map(link)}
              {isAdmin ? link(ADMIN) : null}
              {link(SETTINGS)}
            </ul>
            {/* Larger screens: headings with their pages underneath. */}
            <ul className="hidden flex-col gap-0.5 md:flex">
              {NAV.map(group)}
              {isAdmin ? link(ADMIN) : null}
            </ul>

            {store.url && store.status === 'published' ? (
              <div className="mt-5 hidden md:block">
                <p className="px-2.5 pb-1 text-xs font-medium text-neutral-500">
                  {t('Sales channels')}
                </p>
                <a
                  href={store.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm font-medium text-neutral-700 hover:bg-neutral-200/60 hover:text-neutral-900"
                >
                  <span className="text-neutral-500">
                    <Icon d={PATHS.store} className="h-[18px] w-[18px]" />
                  </span>
                  <span className="flex-1">{t('Online store')}</span>
                  <span className="text-neutral-400 opacity-0 group-hover:opacity-100">
                    <Icon d={PATHS.external} className="h-4 w-4" />
                  </span>
                  <span className="sr-only">{t('(opens in a new tab)')}</span>
                </a>
              </div>
            ) : null}
          </nav>

          {/* Bottom: settings, language, sign out */}
          <div className="hidden space-y-0.5 border-t border-neutral-300/60 p-2 md:block">
            <ul>{link(SETTINGS)}</ul>
            <LanguageSwitch locale={locale} onChange={setLocale} label={t('Language')} />
            <button
              type="button"
              onClick={logout}
              className="flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-start text-sm font-medium text-neutral-700 hover:bg-neutral-200/60 hover:text-neutral-900"
            >
              <span className="text-neutral-500">
                <Icon d={PATHS.logout} className="h-[18px] w-[18px]" />
              </span>
              {t('Sign out')}
            </button>
          </div>
        </aside>
        <main className="min-w-0 px-4 py-6 sm:px-8">{children}</main>
      </div>
    </div>
  );
}

/** Avatar in the header: store name, language and sign out (the only place for them on phones). */
function AccountMenu({
  initial,
  storeName,
  label,
  onSignOut,
  children,
}: {
  initial: string;
  storeName: string;
  label: string;
  onSignOut: () => void;
  children: ReactNode;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={root} className="relative ms-1">
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-500 text-sm font-semibold text-white ring-2 ring-white/20 hover:ring-white/40"
      >
        {initial}
      </button>
      {open ? (
        <div className="absolute end-0 top-11 z-50 w-60 rounded-xl border border-neutral-200 bg-white p-1.5 text-neutral-900 shadow-xl">
          <div className="border-b border-neutral-100 px-2.5 pb-2 pt-1.5">
            <p className="truncate text-sm font-semibold">{storeName}</p>
            <p className="text-xs text-neutral-500">Orio Microsite</p>
          </div>
          <div className="py-1">{children}</div>
          <button
            type="button"
            onClick={onSignOut}
            className="flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-start text-sm font-medium text-neutral-700 hover:bg-neutral-100"
          >
            <span className="text-neutral-500">
              <Icon d={PATHS.logout} className="h-[18px] w-[18px]" />
            </span>
            {t('Sign out')}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function LanguageSwitch({
  locale,
  onChange,
  label,
}: {
  locale: 'en' | 'ur';
  onChange: (locale: 'en' | 'ur') => void;
  label: string;
}) {
  return (
    <div className="flex h-9 items-center gap-2.5 px-2.5">
      <span className="text-neutral-500">
        <Icon d={PATHS.language} className="h-[18px] w-[18px]" />
      </span>
      <div role="group" aria-label={label} className="flex rounded-md bg-neutral-300/50 p-0.5">
        {(
          [
            ['en', 'English'],
            ['ur', 'اردو'],
          ] as const
        ).map(([value, name]) => (
          <button
            key={value}
            type="button"
            lang={value}
            aria-pressed={locale === value}
            onClick={() => onChange(value)}
            className={`rounded px-2 py-0.5 text-xs ${locale === value ? 'bg-white font-semibold text-neutral-900 shadow-sm' : 'text-neutral-600 hover:text-neutral-900'}`}
          >
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}
