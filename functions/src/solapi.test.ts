import assert from "node:assert/strict";
import {createHmac} from "node:crypto";
import test from "node:test";

import {
  normalizeSolapiPhone,
  parseApprovedSolapiTemplate,
  solapiAuthorization,
  solapiTemplateVariables,
} from "./solapi.js";

test("builds the documented SOLAPI HMAC-SHA256 authorization header", () => {
  const now = new Date("2026-10-28T07:00:00.000Z");
  const salt = "0123456789abcdef";
  const expected = createHmac("sha256", "secret")
    .update(`${now.toISOString()}${salt}`)
    .digest("hex");
  assert.equal(
    solapiAuthorization({apiKey: "public-key", apiSecret: "secret"}, now, salt),
    `HMAC-SHA256 apiKey=public-key, date=${now.toISOString()}, salt=${salt}, signature=${expected}`,
  );
});

test("normalizes only plausible recipient phone numbers", () => {
  assert.equal(normalizeSolapiPhone("010-1234-5678"), "01012345678");
  assert.equal(normalizeSolapiPhone("123"), "");
});

test("accepts only the requested approved channel template", () => {
  const template = parseApprovedSolapiTemplate({templateList: [{
    templateId: "KA01TP1234",
    channelId: "KA01PF1234",
    name: "주문 완료",
    content: "#{이름}님의 주문이 완료됐습니다.",
    status: "APPROVED",
    variables: [{name: "이름"}],
  }]}, "KA01PF1234", "KA01TP1234");
  assert.deepEqual(template?.variables, ["이름"]);
  assert.equal(
    parseApprovedSolapiTemplate({templateList: [{
      templateId: "KA01TP1234",
      channelId: "KA01PF1234",
      status: "INSPECTING",
    }]}, "KA01PF1234", "KA01TP1234"),
    null,
  );
});

test("maps approved template variables to SOLAPI placeholders", () => {
  assert.deepEqual(
    solapiTemplateVariables(["이름", "주문번호"], {이름: " 홍길동 ", 주문번호: "LZ-1", extra: "ignored"}),
    {"#{이름}": "홍길동", "#{주문번호}": "LZ-1"},
  );
});
