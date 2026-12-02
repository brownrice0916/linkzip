import type { CustomLink } from '../store/useStore';

export interface LinkDestination {
  href: string;
  isInternal: boolean;
}

/**
 * Special LinkZip behavior must come from the block identity selected by the
 * user. URL paths, titles, and icons are content and must never silently turn a
 * normal link into another block type.
 */
export const isNoticeBlock = (link: CustomLink): boolean => (
  link.type === 'notice' || link.blockKind === 'notice'
);

export const isGuestbookBlock = (link: CustomLink): boolean => (
  link.blockKind === 'guestbook'
);

export const getLinkPresentationTitle = (link: CustomLink): string => link.title || '';

export const getLinkBlockKind = (link: CustomLink): string => {
  if (link.blockKind) return link.blockKind;
  if (link.type === 'sales') {
    return link.salesConfig?.salesType === 'product' ? 'product_sales' : 'digital_file_sales';
  }
  return link.type || 'link';
};

export const containsNoticeBlock = (links: CustomLink[]): boolean => links.some((link) => (
  isNoticeBlock(link) || containsNoticeBlock(link.links || [])
));

export const resolveLinkDestination = (
  link: CustomLink,
  username: string,
): LinkDestination => {
  const affiliateUrl = link.type === 'affiliate_product'
    ? link.affiliateProductConfig?.affiliateUrl
    : undefined;
  const mapQuery = link.type === 'map' ? link.mapConfig?.query.trim() : undefined;
  const rawUrl = affiliateUrl?.trim()
    || (mapQuery ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapQuery)}` : link.url?.trim())
    || '';

  if (isGuestbookBlock(link)) {
    return { href: `/${username || 'preview'}/guestbook`, isInternal: true };
  }
  if (isNoticeBlock(link)) {
    return { href: `/${username || 'preview'}/notice`, isInternal: true };
  }
  if (/^https?:\/\//.test(rawUrl) || rawUrl.startsWith('/')) {
    return { href: rawUrl, isInternal: rawUrl.startsWith('/') };
  }
  return { href: rawUrl ? `https://${rawUrl}` : '#', isInternal: false };
};
