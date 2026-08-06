import assert from "node:assert/strict";
import test from "node:test";

import {
  hashGuestbookPassword,
  isValidGuestbookPassword,
  normalizeGuestbookText,
} from "./guestbookSubmission.js";

test("guestbook password hashes remain compatible with the client format", () => {
  assert.equal(
    hashGuestbookPassword("entry-1", "1234"),
    "b4b344234cfe91f3471799a88547e3dc36f9224549c98d9ae92b10e775621252",
  );
});

test("guestbook text is trimmed and capped", () => {
  assert.equal(normalizeGuestbookText("  hello  ", 1000), "hello");
  assert.equal(normalizeGuestbookText("abcdef", 4), "abcd");
  assert.equal(normalizeGuestbookText(null, 10), "");
});

test("anonymous guestbook passwords require 4 to 128 characters", () => {
  assert.equal(isValidGuestbookPassword("123"), false);
  assert.equal(isValidGuestbookPassword("1234"), true);
  assert.equal(isValidGuestbookPassword("x".repeat(128)), true);
  assert.equal(isValidGuestbookPassword("x".repeat(129)), false);
});
