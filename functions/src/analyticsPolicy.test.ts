import assert from "node:assert/strict";
import test from "node:test";

import {shouldRecordPublicAnalyticsEvent} from "./analyticsPolicy.js";

test("excludes analytics events sent by the profile owner", () => {
  assert.equal(shouldRecordPublicAnalyticsEvent("owner-uid", "owner-uid"), false);
});

test("records anonymous and other signed-in visitors", () => {
  assert.equal(shouldRecordPublicAnalyticsEvent("owner-uid", null), true);
  assert.equal(shouldRecordPublicAnalyticsEvent("owner-uid", "visitor-uid"), true);
});
