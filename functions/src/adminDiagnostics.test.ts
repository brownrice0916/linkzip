import assert from "node:assert/strict";
import test from "node:test";

import {toAdminClientErrorDiagnostic, toAdminCspDiagnostic} from "./adminDiagnostics.js";

test("client error diagnostics expose only bounded admin fields", () => {
  const result = toAdminClientErrorDiagnostic("report-1", {
    signature: "abc123",
    message: "boom",
    stack: "stack",
    route: "/:profile",
    count: 3.9,
    secret: "must-not-leak",
  }, "2026-08-04T00:00:00.000Z");

  assert.equal(result.count, 3);
  assert.equal(result.message, "boom");
  assert.equal(result.lastSeenAt, "2026-08-04T00:00:00.000Z");
  assert.equal("secret" in result, false);
});

test("CSP diagnostics normalize malformed numeric values", () => {
  const result = toAdminCspDiagnostic("csp-1", {
    effectiveDirective: "script-src-elem",
    count: -10,
    lineNumber: Number.POSITIVE_INFINITY,
    statusCode: "200",
  }, null);

  assert.equal(result.count, 0);
  assert.equal(result.lineNumber, 0);
  assert.equal(result.statusCode, 200);
});
