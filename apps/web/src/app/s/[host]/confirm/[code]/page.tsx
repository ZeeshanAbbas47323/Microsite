import { ConfirmPage, systemMetadata } from '@/storefront/pages';

// Each link is personal: render on request and never cache.
export const dynamic = 'force-dynamic';
export const generateMetadata = systemMetadata('Confirm your order');
export default ConfirmPage;
