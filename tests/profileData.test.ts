import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyLinkClicks,
  isValidUsername,
  normalizeExternalUrl,
  normalizeUsername,
  sanitizePublicLinks,
  sanitizePublicProfile,
} from '../src/domain/profileData.ts';

test('normalizes public usernames consistently', () => {
  assert.equal(normalizeUsername('  @CreatorName '), 'creatorname');
  assert.equal(isValidUsername('creator_name'), true);
  assert.equal(isValidUsername('bad/name'), false);
});

test('normalizes website contact URLs to safe HTTP links', () => {
  assert.equal(normalizeExternalUrl(' example.com/profile '), 'https://example.com/profile');
  assert.equal(normalizeExternalUrl('http://example.com/profile'), 'http://example.com/profile');
  assert.equal(normalizeExternalUrl('javascript:alert(1)'), '');
});

test('publishes only the selected visible profile contact type', () => {
  const baseProfile = {
    name: 'Creator',
    username: 'creator',
    bio: '',
    avatarUrl: '',
    email: 'private@example.com',
    phone: '010-0000-0000',
    profileContactLabel: '공식 사이트',
    profileContactUrl: 'https://example.com',
  };

  const websiteProfile = sanitizePublicProfile({
    ...baseProfile,
    showProfileContact: true,
    profileContactType: 'link',
  });
  assert.equal(websiteProfile.email, undefined);
  assert.equal(websiteProfile.phone, undefined);
  assert.equal(websiteProfile.profileContactUrl, 'https://example.com');

  const hiddenProfile = sanitizePublicProfile({
    ...baseProfile,
    showProfileContact: false,
    profileContactType: 'link',
  });
  assert.equal(hiddenProfile.email, undefined);
  assert.equal(hiddenProfile.profileContactLabel, undefined);
  assert.equal(hiddenProfile.profileContactUrl, undefined);

  const legacyEmailProfile = sanitizePublicProfile({
    ...baseProfile,
    showEmail: true,
    profileContactType: 'email',
  });
  assert.equal(legacyEmailProfile.email, 'private@example.com');
  assert.equal(legacyEmailProfile.profileContactUrl, undefined);
});

test('publishes only enabled announcement banners and normalizes their links', () => {
  const baseProfile = {
    name: 'Creator',
    username: 'creator',
    bio: '',
    avatarUrl: '',
  };
  const hiddenProfile = sanitizePublicProfile({
    ...baseProfile,
    announcementBanner: {
      enabled: false,
      text: '아직 공개하지 않은 소식',
      backgroundColor: '#314D91',
      textColor: '#FFD1E8',
      speed: 'normal',
    },
  });
  assert.equal(hiddenProfile.announcementBanner, undefined);

  const visibleProfile = sanitizePublicProfile({
    ...baseProfile,
    announcementBanner: {
      enabled: true,
      text: '  새 소식을 확인하세요  ',
      backgroundColor: '#111827',
      textColor: '#FFFFFF',
      speed: 'fast',
      url: 'example.com/news',
    },
  });
  assert.deepEqual(visibleProfile.announcementBanner, {
    enabled: true,
    text: '새 소식을 확인하세요',
    backgroundColor: '#111827',
    textColor: '#FFFFFF',
    speed: 'fast',
    durationSeconds: 10,
    url: 'https://example.com/news',
  });
});

test('removes private digital storefront file locations from public profiles', () => {
  const sanitized = sanitizePublicProfile({
    name: 'Seller',
    username: 'seller',
    bio: '',
    avatarUrl: '',
    storefront: {
      enabled: true,
      products: [{
        id: 'digital-1',
        name: 'Digital file',
        price: 1000,
        productType: 'digital_file',
        fileName: 'guide.pdf',
        filePath: 'digital-products/private/guide.pdf',
        fileUrl: 'https://example.com/private',
      }],
    },
  });

  assert.equal(sanitized.storefront?.products?.[0].filePath, undefined);
  assert.equal(sanitized.storefront?.products?.[0].fileUrl, undefined);
  assert.equal(sanitized.storefront?.products?.[0].fileName, 'guide.pdf');
});

test('removes identity numbers from nested public donation blocks', () => {
  const links = sanitizePublicLinks([{
    id: 'collection',
    type: 'collection',
    title: 'group',
    links: [{
      id: 'donation',
      type: 'donation',
      title: 'support',
      donationConfig: {
        mainText: 'support',
        minAmount: 1000,
        buttonText: 'donate',
        idNumber: 'secret',
      },
    }],
  }]);

  assert.equal(links[0].links?.[0].donationConfig?.idNumber, undefined);
});

test('keeps legacy affiliate product images on public profiles', () => {
  const [product] = sanitizePublicLinks([{
    id: 'affiliate',
    type: 'affiliate_product',
    title: 'product',
    url: 'https://example.com/product',
    icon: 'https://example.com/product.jpg',
    affiliateProductConfig: {
      affiliateUrl: 'https://example.com/product',
      currency: 'KRW',
    },
  }]);

  assert.equal(product.affiliateProductConfig?.imageUrl, 'https://example.com/product.jpg');
  assert.equal(product.icon, 'https://example.com/product.jpg');
});

test('removes paid digital file locations from public profiles', () => {
  const [sales] = sanitizePublicLinks([{
    id: 'digital-sales',
    type: 'sales',
    title: 'ebook',
    salesConfig: {
      salesType: 'digital_file',
      mainText: 'ebook',
      products: [{
        id: 'ebook-1',
        name: 'ebook',
        price: 5000,
        fileName: 'ebook.pdf',
        filePath: 'digital-products/owner/ebook.pdf',
        fileUrl: 'https://storage.example/private-token',
      }],
    },
  }]);

  assert.equal(sales.salesConfig?.products[0].filePath, undefined);
  assert.equal(sales.salesConfig?.products[0].fileUrl, undefined);
  assert.equal(sales.salesConfig?.products[0].fileName, 'ebook.pdf');
});

test('applies server click totals recursively without mutating input', () => {
  const source = [{
    id: 'collection',
    type: 'collection' as const,
    title: 'group',
    links: [{ id: 'child', title: 'child', clicks: 1 }],
  }];
  const result = applyLinkClicks(source, { child: 9 });

  assert.equal(result[0].links?.[0].clicks, 9);
  assert.equal(source[0].links?.[0].clicks, 1);
});
