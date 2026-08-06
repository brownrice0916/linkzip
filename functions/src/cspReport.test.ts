import assert from "node:assert/strict";
import test from "node:test";

import {
  parseCspReportRequestBody,
  sanitizeCspReportPayload,
  sanitizeCspUrl,
} from "./cspReport.js";

const allowedHosts = new Set(["linkzip.kr", "www.linkzip.kr"]);

test("parses application/csp-report bodies delivered as buffers", () => {
  const payload = {"csp-report": {"document-uri": "https://linkzip.kr/"}};
  const buffer = Buffer.from(JSON.stringify(payload));

  assert.deepEqual(parseCspReportRequestBody(buffer, buffer), payload);
});

test("keeps JSON objects already parsed by Express", () => {
  const payload = [{type: "csp-violation", url: "https://linkzip.kr/"}];

  assert.equal(parseCspReportRequestBody(payload, Buffer.from("")), payload);
});

test("sanitizes legacy CSP reports without retaining sensitive fields", () => {
  const reports = sanitizeCspReportPayload({
    "csp-report": {
      "document-uri": "https://linkzip.kr/grain?token=secret#private",
      "blocked-uri": "https://tracker.example/pixel?id=customer",
      "source-file": "https://linkzip.kr/assets/app.js?release=secret",
      "effective-directive": "script-src-elem",
      "line-number": 42,
      "column-number": 9,
      "status-code": 200,
      "sample": "private source text",
      "referrer": "https://search.example/private",
    },
  }, allowedHosts);

  assert.deepEqual(reports, [{
    documentUrl: "https://linkzip.kr/grain",
    blockedUrl: "https://tracker.example/pixel",
    sourceFile: "https://linkzip.kr/assets/app.js",
    effectiveDirective: "script-src-elem",
    disposition: "unknown",
    statusCode: 200,
    lineNumber: 42,
    columnNumber: 9,
  }]);
  assert.equal(JSON.stringify(reports).includes("private"), false);
});

test("accepts Reporting API batches and rejects reports for foreign documents", () => {
  const reports = sanitizeCspReportPayload([
    {
      type: "csp-violation",
      url: "https://linkzip.kr/admin?session=secret",
      body: {
        blockedURL: "data:text/javascript,secret",
        effectiveDirective: "script-src-elem",
        disposition: "report",
      },
    },
    {
      type: "csp-violation",
      url: "https://attacker.example/forged",
      body: {blockedURL: "https://example.com", effectiveDirective: "img-src"},
    },
  ], allowedHosts);

  assert.equal(reports.length, 1);
  assert.equal(reports[0].documentUrl, "https://linkzip.kr/admin");
  assert.equal(reports[0].blockedUrl, "data");
  assert.equal(reports[0].disposition, "report");
});

test("caps batches and normalizes malformed values", () => {
  const payload = Array.from({length: 30}, () => ({
    type: "csp-violation",
    url: "https://linkzip.kr/",
    body: {
      blockedURL: "not a url",
      effectiveDirective: "SCRIPT-SRC https://example.com",
      lineNumber: -10,
      statusCode: 999,
    },
  }));
  const reports = sanitizeCspReportPayload(payload, allowedHosts);

  assert.equal(reports.length, 20);
  assert.equal(reports[0].blockedUrl, "invalid");
  assert.equal(reports[0].effectiveDirective, "script-src");
  assert.equal(reports[0].lineNumber, 0);
  assert.equal(reports[0].statusCode, 599);
});

test("URL sanitizer retains only safe URL components", () => {
  assert.equal(sanitizeCspUrl("blob:https://linkzip.kr/id"), "blob");
  assert.equal(sanitizeCspUrl("inline"), "inline");
  assert.equal(sanitizeCspUrl("https://user:pass@example.com/a?q=1#b"), "https://example.com/a");
});
