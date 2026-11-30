import { LinksPage, systemMetadata } from '@/storefront/pages';

export const revalidate = 60;
// Empty list: every store is rendered on first request, then cached (ISR) until revalidated.
export const generateStaticParams = () => [];
export const generateMetadata = systemMetadata('Links');
export default LinksPage;
