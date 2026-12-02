import assert from 'node:assert/strict';
import test from 'node:test';
import {
  containsNoticeBlock,
  getLinkBlockKind,
  getLinkPresentationTitle,
  isGuestbookBlock,
  isNoticeBlock,
  resolveLinkDestination,
} from '../src/domain/linkBehavior.ts';
import type { CustomLink } from '../src/store/useStore.ts';

const regularLink = (overrides: Partial<CustomLink> = {}): CustomLink => ({
  id: 'regular',
  type: 'link',
  blockKind: 'link',
  title: '[봄쌤 클래스] 구경가기',
  url: 'https://bomssamchinese.liveklass.com/notices/7863',
  ...overrides,
});

test('keeps notice-like URL paths as ordinary links', () => {
  const link = regularLink();

  assert.equal(getLinkPresentationTitle(link), '[봄쌤 클래스] 구경가기');
  assert.equal(isNoticeBlock(link), false);
  assert.deepEqual(resolveLinkDestination(link, 'grain'), {
    href: 'https://bomssamchinese.liveklass.com/notices/7863',
    isInternal: false,
  });
});

test('does not infer a block type from titles, URLs, or icons', () => {
  const link = regularLink({
    title: '공지와 방명록 notice guestbook',
    url: 'https://example.com/guestbook/notice',
    iconName: 'megaphone',
  });

  assert.equal(getLinkBlockKind(link), 'link');
  assert.equal(isNoticeBlock(link), false);
  assert.equal(isGuestbookBlock(link), false);
  assert.equal(containsNoticeBlock([link]), false);
  assert.deepEqual(resolveLinkDestination(link, 'grain'), {
    href: 'https://example.com/guestbook/notice',
    isInternal: false,
  });
});

test('uses explicitly selected notice and guestbook behavior', () => {
  const notice = regularLink({ type: 'notice', blockKind: 'notice', title: '내 소식' });
  const guestbook = regularLink({ type: 'link', blockKind: 'guestbook', title: '메모 남기기' });

  assert.equal(isNoticeBlock(notice), true);
  assert.equal(isGuestbookBlock(guestbook), true);
  assert.equal(containsNoticeBlock([{ ...regularLink(), links: [notice] }]), true);
  assert.deepEqual(resolveLinkDestination(notice, 'grain'), { href: '/grain/notice', isInternal: true });
  assert.deepEqual(resolveLinkDestination(guestbook, 'grain'), { href: '/grain/guestbook', isInternal: true });
});
