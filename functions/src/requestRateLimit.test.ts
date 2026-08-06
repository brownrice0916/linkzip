import assert from "node:assert/strict";
import test from "node:test";

import {advanceFixedWindowRateLimit} from "./requestRateLimit.js";

test("allows requests until the fixed-window limit is reached", () => {
  const decision = advanceFixedWindowRateLimit({
    nowMs: 20_000,
    windowMs: 60_000,
    maxRequests: 3,
    windowStartedAtMs: 10_000,
    count: 2,
  });

  assert.deepEqual(decision, {
    allowed: true,
    count: 3,
    windowStartedAtMs: 10_000,
    retryAfterSeconds: 0,
  });
});

test("blocks excess requests and returns a retry delay", () => {
  const decision = advanceFixedWindowRateLimit({
    nowMs: 20_000,
    windowMs: 60_000,
    maxRequests: 3,
    windowStartedAtMs: 10_000,
    count: 3,
  });

  assert.equal(decision.allowed, false);
  assert.equal(decision.count, 3);
  assert.equal(decision.retryAfterSeconds, 50);
});

test("starts a fresh counter after the window expires", () => {
  const decision = advanceFixedWindowRateLimit({
    nowMs: 70_000,
    windowMs: 60_000,
    maxRequests: 3,
    windowStartedAtMs: 10_000,
    count: 99,
  });

  assert.deepEqual(decision, {
    allowed: true,
    count: 1,
    windowStartedAtMs: 70_000,
    retryAfterSeconds: 0,
  });
});
