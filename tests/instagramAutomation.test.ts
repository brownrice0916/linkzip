import assert from 'node:assert/strict';
import test from 'node:test';

import {
  hasInstagramCommentReply,
  resolveInstagramCommentReplies,
} from '../src/domain/instagramAutomation.ts';

test('treats one pending automatic comment reply as ready to save', () => {
  assert.equal(hasInstagramCommentReply([], '됐습니다'), true);
  assert.deepEqual(resolveInstagramCommentReplies([], '됐습니다'), ['됐습니다']);
});

test('trims and deduplicates automatic comment replies', () => {
  assert.deepEqual(
    resolveInstagramCommentReplies([' 확인해 주세요 ', '됐습니다'], '됐습니다 '),
    ['확인해 주세요', '됐습니다'],
  );
});

test('requires text when automatic comment replies are enabled', () => {
  assert.equal(hasInstagramCommentReply([], '   '), false);
});
