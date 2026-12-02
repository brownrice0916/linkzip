import assert from "node:assert/strict";
import test from "node:test";
import {isValidFirebaseUid} from "./firebaseUid.js";

test("accepts Firebase and social-login user IDs", () => {
  assert.equal(isValidFirebaseUid("AbCdEf0123456789_-"), true);
  assert.equal(isValidFirebaseUid("naver:abc123"), true);
  assert.equal(isValidFirebaseUid("kakao:123456789"), true);
});

test("rejects unsafe Firestore document path values", () => {
  assert.equal(isValidFirebaseUid("naver/user"), false);
  assert.equal(isValidFirebaseUid("short"), false);
  assert.equal(isValidFirebaseUid(""), false);
});
