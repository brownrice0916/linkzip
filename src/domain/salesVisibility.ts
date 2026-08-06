import type { CustomLink, UserProfile } from '../store/useStore';

const hasProfileSalesProduct = (links: CustomLink[]): boolean => links.some((link) => (
  (link.type === 'sales' && (link.salesConfig?.products?.length || 0) > 0)
  || hasProfileSalesProduct(link.links || [])
));

export const hasSalesProducts = (profile: UserProfile, customLinks: CustomLink[]): boolean => (
  (profile.storefront?.products?.length || 0) > 0 || hasProfileSalesProduct(customLinks)
);
