import type { CustomLink, UserProfile } from '../store/useStore.ts';
import { getAnnouncementBannerSettings, shouldShowAnnouncementBanner } from './announcementBanner.ts';

export const normalizeUsername = (username: string) =>
  username.trim().replace(/^@/, '').toLowerCase();

export const isValidUsername = (username: string) =>
  /^[\p{L}\p{N}._-]{3,30}$/u.test(normalizeUsername(username));

export const normalizeExternalUrl = (value: string | undefined) => {
  const trimmed = value?.trim() || '';
  if (!trimmed) return '';
  const candidate = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed.replace(/^\/+/, '')}`;
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? candidate : '';
  } catch {
    return '';
  }
};

export function sanitizePublicProfile(profile: UserProfile): UserProfile {
  const sanitized = { ...profile };
  if (profile.storefront) {
    sanitized.storefront = {
      ...profile.storefront,
      products: (profile.storefront.products || []).map((product) => {
        const publicProduct = {...product};
        delete publicProduct.filePath;
        delete publicProduct.fileUrl;
        return publicProduct;
      }),
    };
  }
  const contactType = sanitized.profileContactType || 'email';
  // Legacy email visibility was opt-in in the public document writer. Keep
  // that privacy default unless the new contact switch is explicitly saved.
  const showContact = sanitized.showProfileContact ?? sanitized.showEmail === true;

  delete sanitized.verifiedAccount;
  delete sanitized.phone;
  if (!showContact || contactType !== 'email') delete sanitized.email;
  if (!showContact || contactType !== 'link') {
    delete sanitized.profileContactLabel;
    delete sanitized.profileContactUrl;
  } else {
    const publicContactUrl = normalizeExternalUrl(sanitized.profileContactUrl);
    if (publicContactUrl) sanitized.profileContactUrl = publicContactUrl;
    else {
      delete sanitized.profileContactLabel;
      delete sanitized.profileContactUrl;
    }
  }
  if (!shouldShowAnnouncementBanner(sanitized.announcementBanner)) {
    // Hidden drafts stay in the owner's workspace and never enter the public
    // profile document.
    delete sanitized.announcementBanner;
  } else {
    const announcementBanner = getAnnouncementBannerSettings(sanitized.announcementBanner);
    const announcementUrl = normalizeExternalUrl(announcementBanner.url);
    sanitized.announcementBanner = {
      ...announcementBanner,
      text: announcementBanner.text.trim(),
      ...(announcementUrl ? { url: announcementUrl } : {}),
    };
    if (!announcementUrl) delete sanitized.announcementBanner.url;
  }
  return sanitized;
}

export function sanitizePublicLinks(links: CustomLink[]): CustomLink[] {
  return links.map((link) => {
    const sanitized: CustomLink = { ...link };
    if (link.type === 'affiliate_product') {
      const imageUrl = link.affiliateProductConfig?.imageUrl || link.icon || '';
      sanitized.affiliateProductConfig = {
        affiliateUrl: link.affiliateProductConfig?.affiliateUrl || link.url || '',
        ...link.affiliateProductConfig,
        ...(imageUrl ? { imageUrl } : {}),
      };
      if (imageUrl) sanitized.icon = imageUrl;
    }
    if (link.donationConfig) {
      sanitized.donationConfig = { ...link.donationConfig };
      delete sanitized.donationConfig.idNumber;
    }
    if (link.salesConfig) {
      sanitized.salesConfig = {
        ...link.salesConfig,
        products: (link.salesConfig.products || []).map((product) => {
          const publicProduct = { ...product };
          delete publicProduct.filePath;
          delete publicProduct.fileUrl;
          return publicProduct;
        }),
      };
    }
    if (link.links) sanitized.links = sanitizePublicLinks(link.links);
    return sanitized;
  });
}

export function applyLinkClicks(
  links: CustomLink[],
  linkClicks: Record<string, number>,
): CustomLink[] {
  return links.map((link) => ({
    ...link,
    clicks: linkClicks[link.id] || 0,
    links: link.links ? applyLinkClicks(link.links, linkClicks) : undefined,
  }));
}
