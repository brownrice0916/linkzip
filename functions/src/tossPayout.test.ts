import assert from "node:assert/strict";
import {describe, it} from "node:test";
import {
  decryptTossPayoutBody,
  encryptTossPayoutBody,
  payoutAmountAfterRefund,
  payoutHoldUntil,
  refPayoutIdFor,
  refSellerIdFor,
  sellerCanReceivePayout,
  verifyTossPayoutWebhook,
} from "./tossPayout.js";
import {createHmac} from "node:crypto";

const securityKey = "11".repeat(32);

describe("Toss payout domain", () => {
  it("round-trips A256GCM compact JWE payloads", () => {
    const payload = {refSellerId: "lz1234567", amount: {currency: "KRW", value: 900}};
    const encrypted = encryptTossPayoutBody(payload, securityKey, new Date("2026-08-19T00:00:00.000Z"), "nonce-1");
    assert.deepEqual(decryptTossPayoutBody(encrypted, securityKey), payload);
  });

  it("verifies either Toss webhook signature value", () => {
    const rawBody = Buffer.from('{"eventType":"payout.changed"}');
    const transmissionTime = "2026-08-19T00:00:00+09:00";
    const digest = createHmac("sha256", Buffer.from(securityKey, "hex"))
      .update(Buffer.concat([rawBody, Buffer.from(`:${transmissionTime}`)]))
      .digest("base64");
    assert.equal(verifyTossPayoutWebhook({rawBody, transmissionTime, signature: `v1:bad,v1:${digest}`, hexKey: securityKey}), true);
    assert.equal(verifyTossPayoutWebhook({rawBody, transmissionTime, signature: "v1:bad", hexKey: securityKey}), false);
  });

  it("holds payouts for seven days and reduces partial refunds proportionally", () => {
    const paidAt = Date.UTC(2026, 7, 19);
    assert.equal(payoutHoldUntil(paidAt), paidAt + 7 * 86400000);
    assert.equal(payoutAmountAfterRefund(900, 1000, 0), 900);
    assert.equal(payoutAmountAfterRefund(900, 1000, 500), 450);
    assert.equal(payoutAmountAfterRefund(900, 1000, 1000), 0);
  });

  it("only allows approved seller states and produces stable reference ids", () => {
    assert.equal(sellerCanReceivePayout("APPROVAL_REQUIRED"), false);
    assert.equal(sellerCanReceivePayout("PARTIALLY_APPROVED"), true);
    assert.equal(sellerCanReceivePayout("APPROVED"), true);
    assert.equal(refSellerIdFor("naver:creator").length, 16);
    assert.match(refPayoutIdFor("LZ-20260819-ABCDEF0123"), /^LZP-/);
  });
});
