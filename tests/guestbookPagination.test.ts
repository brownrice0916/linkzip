import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GUESTBOOK_PAGE_SIZE,
  mergeGuestbookItems,
  sliceGuestbookPage,
} from '../src/domain/guestbookPagination.ts';

test('limits an initial 5,000-entry guestbook result to 20 visible records', () => {
  const records = Array.from({ length: 5_000 }, (_, index) => ({ id: `entry-${index}` }));
  const page = sliceGuestbookPage(records);

  assert.equal(GUESTBOOK_PAGE_SIZE, 20);
  assert.equal(page.items.length, 20);
  assert.equal(page.items[0]?.id, 'entry-0');
  assert.equal(page.items[19]?.id, 'entry-19');
  assert.equal(page.hasMore, true);
});

test('marks a short final guestbook page as complete', () => {
  const page = sliceGuestbookPage([{ id: 'entry-1' }, { id: 'entry-2' }]);
  assert.equal(page.hasMore, false);
});

test('merges realtime and cursor pages without duplicate ids', () => {
  const merged = mergeGuestbookItems(
    [{ id: 'same', content: 'old' }, { id: 'older', content: 'older' }],
    [{ id: 'new', content: 'new' }, { id: 'same', content: 'updated' }],
  );

  assert.equal(merged.length, 3);
  assert.equal(merged.find((item) => item.id === 'same')?.content, 'updated');
});
