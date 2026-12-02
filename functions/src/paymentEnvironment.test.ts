import assert from "node:assert/strict";
import test from "node:test";

import {canCreateMarketplaceTossOrder, canUseTossSecretForOrigin} from "./paymentEnvironment.js";

test("allows production marketplace payments only with settlement and a live secret", () => {
  assert.equal(canCreateMarketplaceTossOrder({
    origin: "https://linkzip.kr",
    marketplaceSettlementEnabled: true,
    tossSecretKey: "live_sk_example",
  }), true);
  assert.equal(canCreateMarketplaceTossOrder({
    origin: "https://linkzip.kr",
    marketplaceSettlementEnabled: true,
    tossSecretKey: "test_sk_example",
  }), false);
});
test("allows localhost checkout with a Toss test secret", () => {
  assert.equal(canCreateMarketplaceTossOrder({
    origin: "http://localhost:5173",
    marketplaceSettlementEnabled: false,
    tossSecretKey: "test_sk_example",
  }), true);
});

test("never allows Toss sandbox payments on the public production origin", () => {
  assert.equal(canCreateMarketplaceTossOrder({
    origin: "https://linkzip.kr",
    marketplaceSettlementEnabled: true,
    tossSecretKey: "test_sk_example",
  }), false);
  assert.equal(canCreateMarketplaceTossOrder({
    origin: "https://untrusted.example",
    marketplaceSettlementEnabled: false,
    tossSecretKey: "test_sk_example",
  }), false);
});

test("never bypasses settlement on localhost with a live secret", () => {
  assert.equal(canCreateMarketplaceTossOrder({
    origin: "http://localhost:5173",
    marketplaceSettlementEnabled: false,
    tossSecretKey: "live_sk_example",
  }), false);
});

test("enforces test keys locally and live keys on production billing endpoints", () => {
  assert.equal(canUseTossSecretForOrigin("http://localhost:5173", "test_sk_example"), true);
  assert.equal(canUseTossSecretForOrigin("http://localhost:5173", "live_sk_example"), false);
  assert.equal(canUseTossSecretForOrigin("https://linkzip.kr", "live_sk_example"), true);
  assert.equal(canUseTossSecretForOrigin("https://linkzip.kr", "test_sk_example"), false);
  assert.equal(canUseTossSecretForOrigin("https://untrusted.example", "live_sk_example"), false);
});
