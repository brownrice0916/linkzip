import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import test from "node:test";

import {
  buildInstagramTemplateText,
  buildReplyText,
  decryptSecret,
  describeInstagramWebhookPayload,
  encryptSecret,
  extractInstagramInboundEvents,
  followerGateQuickReplyPayload,
  followerGateRuleId,
  isConfirmedInstagramFollower,
  latestConnectedInstagramConnectionIndex,
  matchingRule,
  normalizeAutomationRules,
} from "./instagramAutomation.js";

test("selects the newest active connection for a duplicated Instagram account", () => {
  const timestamp = (millis: number) => ({toMillis: () => millis});
  assert.equal(latestConnectedInstagramConnectionIndex([
    {status: "connected", updatedAt: timestamp(100)},
    {status: "disconnected", updatedAt: timestamp(300)},
    {status: "connected", connectedAt: timestamp(200)},
  ]), 2);
});

test("keeps the first active connection when legacy rows have no timestamps", () => {
  assert.equal(latestConnectedInstagramConnectionIndex([
    {status: "disconnected"},
    {status: "connected"},
    {status: "connected"},
  ]), 1);
  assert.equal(latestConnectedInstagramConnectionIndex([
    {status: "disconnected"},
  ]), -1);
});

test("normalizes and matches an active keyword rule", () => {
  const rules = normalizeAutomationRules([{
    id: "one",
    keyword: "링크",
    responseMessage: "보내드릴게요",
    targetLinkUrl: "https://linkzip.kr/grain",
    requireFollower: true,
    followerPromptMessage: "팔로우 후 버튼을 눌러주세요.",
    followerCheckButtonLabel: "팔로우 확인하기",
    followerRetryMessage: "아직 확인되지 않았어요.",
    isActive: true,
  }]);
  const matched = matchingRule(rules, "링크 부탁해요");
  assert.equal(matched?.id, "one");
  assert.equal(matched?.requireFollower, true);
  assert.equal(matched?.followerPromptMessage, "팔로우 후 버튼을 눌러주세요.");
  assert.equal(matched?.followerCheckButtonLabel, "팔로우 확인하기");
  assert.equal(matched?.followerRetryMessage, "아직 확인되지 않았어요.");
  assert.equal(buildReplyText(matched!), "보내드릴게요\nhttps://linkzip.kr/grain");
});

test("preserves line breaks in Instagram generic-template text", () => {
  assert.equal(
    buildInstagramTemplateText("첫 줄\r\n\r\n둘째 줄"),
    "첫 줄\r\n\r\n둘째 줄",
  );
  assert.equal(
    buildInstagramTemplateText("첫 줄\\n둘째 줄"),
    "첫 줄\r\n둘째 줄",
  );
});

test("round-trips only LinkZip follower-check quick reply payloads", () => {
  const payload = followerGateQuickReplyPayload("rule:한글-1");
  assert.equal(followerGateRuleId(payload), "rule:한글-1");
  assert.equal(followerGateRuleId("unknown:payload"), "");
  assert.equal(followerGateRuleId("linkzip:follower-check:v1:not+base64"), "");
});

test("confirms follower-only delivery only for an explicit Meta true value", () => {
  assert.equal(isConfirmedInstagramFollower({is_user_follow_business: true}), true);
  assert.equal(isConfirmedInstagramFollower({is_user_follow_business: false}), false);
  assert.equal(isConfirmedInstagramFollower({}), false);
  assert.equal(isConfirmedInstagramFollower(null), false);
});

test("keeps a next-post rule pending until a post is assigned", () => {
  const rules = normalizeAutomationRules([{
    id: "next-post",
    keyword: "구매",
    responseMessage: "보내드릴게요",
    targetLinkUrl: "https://linkzip.kr/grain",
    targetMode: "next",
    excludedPostIds: ["old-post"],
    isActive: true,
  }]);
  assert.equal(rules[0].targetMode, "next");
  assert.deepEqual(rules[0].excludedPostIds, ["old-post"]);
  assert.equal(matchingRule(rules, "구매", "new-post"), undefined);
});

test("matches comment rules only for comment events", () => {
  const rules = normalizeAutomationRules([{
    id: "selected-post",
    keyword: "*",
    responseMessage: "안녕하세요",
    postIds: ["selected-post-id"],
    applyToAllPosts: false,
    isActive: true,
  }]);

  assert.equal(matchingRule(rules, "테스트", undefined, "message"), undefined);
  assert.equal(matchingRule(rules, "테스트", "other-post-id", "comment"), undefined);
  assert.equal(matchingRule(rules, "테스트", "selected-post-id", "comment")?.id, "selected-post");
});

test("accepts long signed Instagram thumbnail URLs", () => {
  const signedThumbnailUrl = `https://scontent.cdninstagram.com/image.jpg?signature=${"a".repeat(1200)}`;
  const rules = normalizeAutomationRules([{
    id: "long-thumbnail",
    keyword: "구매",
    responseMessage: "보내드릴게요",
    targetLinkUrl: "https://linkzip.kr/grain",
    postThumbnailUrl: signedThumbnailUrl,
    isActive: true,
  }]);

  assert.equal(rules[0].postThumbnailUrl, signedThumbnailUrl);
});

test("accepts up to 100 Instagram automation rules", () => {
  const rules = Array.from({length: 100}, (_, index) => ({
    id: `rule-${index}`,
    keyword: `keyword-${index}`,
    responseMessage: `response-${index}`,
    targetLinkUrl: "",
    isActive: true,
  }));

  assert.equal(normalizeAutomationRules(rules).length, 100);
  assert.throws(
    () => normalizeAutomationRules([...rules, {...rules[0], id: "rule-100"}]),
    /maximum of 100 rules/i,
  );
});

test("extracts message and comment webhook events", () => {
  const events = extractInstagramInboundEvents({
    entry: [{
      id: "business-id",
      messaging: [{
        sender: {id: "sender-id"},
        recipient: {id: "business-id"},
        message: {mid: "message-id", text: "링크"},
      }],
      changes: [{
        field: "comments",
        value: {id: "comment-id", text: "구매", from: {id: "commenter-id"}},
      }],
    }],
  });
  assert.deepEqual(events.map((event) => event.kind), ["message", "comment"]);
  assert.equal(events[1].commentId, "comment-id");
});

test("ignores comments authored by the connected business account", () => {
  const events = extractInstagramInboundEvents({
    entry: [{
      id: "business-id",
      changes: [
        {
          field: "comments",
          value: {
            id: "automated-reply-id",
            text: "디엠확인해",
            from: {id: "business-id"},
          },
        },
        {
          field: "comments",
          value: {
            id: "customer-comment-id",
            text: "테스트",
            from: {id: "customer-id"},
          },
        },
      ],
    }],
  });

  assert.deepEqual(events, [{
    kind: "comment",
    sourceId: "customer-comment-id",
    commentId: "customer-comment-id",
    senderId: "customer-id",
    recipientId: "business-id",
    text: "테스트",
  }]);
});

test("extracts the current Instagram Login messages change format", () => {
  const events = extractInstagramInboundEvents({
    entry: [{
      id: "business-id",
      changes: [{
        field: "messages",
        value: {
          sender: {id: "sender-id"},
          recipient: {id: "business-id"},
          message: {mid: "message-id", text: "싸리"},
        },
      }],
    }],
  });

  assert.deepEqual(events, [{
    kind: "message",
    sourceId: "message-id",
    senderId: "sender-id",
    recipientId: "business-id",
    text: "싸리",
  }]);
});

test("extracts follower-check quick replies from both webhook envelopes", () => {
  const payload = followerGateQuickReplyPayload("rule-1");
  const events = extractInstagramInboundEvents({
    entry: [{
      id: "business-id",
      messaging: [{
        sender: {id: "sender-1"},
        recipient: {id: "business-id"},
        message: {
          mid: "quick-reply-1",
          text: "팔로우 확인하기",
          quick_reply: {payload},
        },
      }],
      changes: [{
        field: "messages",
        value: {
          sender: {id: "sender-2"},
          recipient: {id: "business-id"},
          message: {
            mid: "quick-reply-2",
            text: "팔로우 확인하기",
            quick_reply: {payload},
          },
        },
      }],
    }],
  });

  assert.deepEqual(events, [
    {
      kind: "quick_reply",
      sourceId: "quick-reply-1",
      senderId: "sender-1",
      recipientId: "business-id",
      text: "팔로우 확인하기",
      payload,
    },
    {
      kind: "quick_reply",
      sourceId: "quick-reply-2",
      senderId: "sender-2",
      recipientId: "business-id",
      text: "팔로우 확인하기",
      payload,
    },
  ]);
});

test("encrypts and decrypts an access token", () => {
  const key = randomBytes(32).toString("base64");
  const encrypted = encryptSecret("secret-access-token", key);
  assert.notEqual(encrypted.ciphertext, "secret-access-token");
  assert.equal(decryptSecret(encrypted, key), "secret-access-token");
});

test("summarises what a webhook delivery contained", () => {
  assert.deepEqual(
    describeInstagramWebhookPayload({
      object: "instagram",
      entry: [
        {id: "17841400000000000", changes: [{field: "comments", value: {}}]},
        {
          id: "17841400000000000",
          messaging: [
            {sender: {}, recipient: {}, timestamp: 1, message: {}},
            {sender: {}, recipient: {}, timestamp: 2, read: {}},
          ],
          changes: [{field: "mentions", value: {}}],
        },
      ],
    }),
    {
      object: "instagram",
      entryIds: ["17841400000000000"],
      fields: ["comments", "messaging.message", "messaging.read", "mentions"],
    },
  );

  // A messaging entry carrying nothing but envelope fields still has to be
  // reported, otherwise it is indistinguishable from no delivery at all.
  assert.deepEqual(
    describeInstagramWebhookPayload({
      object: "instagram",
      entry: [{id: "1", messaging: [{sender: {}, recipient: {}, timestamp: 1}]}],
    }),
    {object: "instagram", entryIds: ["1"], fields: ["messaging.messaging"]},
  );

  // A delivery that arrives with nothing we act on still has to be describable,
  // because that is exactly the case the log line exists to identify.
  assert.deepEqual(
    describeInstagramWebhookPayload({object: "instagram", entry: []}),
    {object: "instagram", entryIds: [], fields: []},
  );
  assert.deepEqual(
    describeInstagramWebhookPayload({object: "instagram", entry: "not-a-list"}),
    {object: "instagram", entryIds: [], fields: []},
  );
  assert.deepEqual(
    describeInstagramWebhookPayload(null),
    {object: "", entryIds: [], fields: []},
  );
});
