import assert from 'node:assert/strict';
import test from 'node:test';
import { isSocialAuthCompletionPath } from '../src/domain/authFlow.ts';

test('keeps social OAuth completion routes mounted during auth bootstrap', () => {
  assert.equal(isSocialAuthCompletionPath('/auth/naver/complete'), true);
  assert.equal(isSocialAuthCompletionPath('/auth/kakao/complete'), true);
  assert.equal(isSocialAuthCompletionPath('/login'), false);
  assert.equal(isSocialAuthCompletionPath('/signup'), false);
});
