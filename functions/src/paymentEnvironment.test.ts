import assert from "node:assert/strict";
import test from "node:test";

import {canCreateMarketplaceTossOrder} from "./paymentEnvironment.js";

test("allows production marketplace payments only after settlement is enabled", () => {
  assert.equal(canCreateMarketplaceTossOrder({
    origin: "https://linkzip.kr",
    marketplaceSettlementEnabled: true,
    tossSecretKey: "live_sk_example",
  }), true);
  assert.equal(canCreateMarketplaceTossOrder({
    origin: "https://linkzip.kr",
    marketplaceSettlementEnabled: false,
    tossSecretKey: "live_sk_example",
  }), false);
});
test("allows localhost checkout with a Toss test secret", () => {
  assert.equal(canCreateMarketplaceTossOrder({
    origin: "http://localhost:5173",
    marketplaceSettlementEnabled: false,
    tossSecretKey: "test_sk_example",
  }), true);
});

test("never bypasses settlement on localhost with a live secret", () => {
  assert.equal(canCreateMarketplaceTossOrder({
    origin: "http://localhost:5173",
    marketplaceSettlementEnabled: false,
    tossSecretKey: "live_sk_example",
  }), false);
});
