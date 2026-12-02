import assert from "node:assert/strict";
import test from "node:test";

import {
  normalizeOrderLookupEmail,
  normalizeOrderLookupPhone,
  orderMatchesBuyerIdentity,
} from "./orderLookupIdentity.js";

test("normalizes buyer email and phone for order lookup", () => {
  assert.equal(normalizeOrderLookupEmail(" Buyer@Example.COM "), "buyer@example.com");
  assert.equal(normalizeOrderLookupPhone("010-1234-5678"), "01012345678");
});

test("matches signed-in buyers by uid or verified email", () => {
  const order = {buyerUid: "buyer-1", buyerEmail: "buyer@example.com"};
  assert.equal(orderMatchesBuyerIdentity(order, {uid: "buyer-1"}), true);
  assert.equal(orderMatchesBuyerIdentity(order, {uid: "legacy-buyer", email: "BUYER@example.com"}), true);
  assert.equal(orderMatchesBuyerIdentity(order, {uid: "someone-else", email: "other@example.com"}), false);
});

test("matches guest buyers only when email and phone both match", () => {
  const order = {buyerEmailNormalized: "buyer@example.com", buyerContactNormalized: "01012345678"};
  assert.equal(orderMatchesBuyerIdentity(order, {email: "buyer@example.com", phone: "010-1234-5678"}), true);
  assert.equal(orderMatchesBuyerIdentity(order, {email: "buyer@example.com", phone: "010-0000-0000"}), false);
  assert.equal(orderMatchesBuyerIdentity(order, {phone: "010-1234-5678"}), false);
});
