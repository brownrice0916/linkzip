import assert from "node:assert/strict";
import test from "node:test";

import {
  isNonActionableInjectedBridgeError,
  normalizeClientRoute,
  redactClientDiagnosticText,
  sanitizeClientErrorPayload,
} from "./clientError.js";

test("redacts personal data, credentials, order IDs and URL parameters", () => {
  const text = redactClientDiagnosticText(
    "buyer@example.com 010-1234-5678 Bearer abc.def https://linkzip.kr/admin?token=secret#private LZ-20260803-A1B2C3D4E5",
    500,
  );
  assert.equal(text.includes("buyer@example.com"), false);
  assert.equal(text.includes("010-1234-5678"), false);
  assert.equal(text.includes("secret"), false);
  assert.equal(text.includes("A1B2C3D4E5"), false);
  assert.match(text, /https:\/\/linkzip\.kr\/admin/);
});

test("normalizes public profile paths without retaining usernames", () => {
  assert.equal(normalizeClientRoute("/grain?email=buyer@example.com"), "/:profile");
  assert.equal(normalizeClientRoute("/grain/shop/product-1"), "/:profile/shop");
  assert.equal(normalizeClientRoute("/admin/content?draft=private"), "/admin/content");
});

test("accepts only bounded supported error payloads", () => {
  const error = sanitizeClientErrorPayload({
    kind: "react",
    name: "TypeError",
    message: "Failed for buyer@example.com",
    stack: "TypeError: failed at https://linkzip.kr/assets/app.js?token=private",
    componentStack: "Component 010-1234-5678",
    route: "/grain/shop?order=LZ-20260803-A1B2C3D4E5",
    release: "web-2026-08-03",
    localStorage: "must not survive",
  });
  assert.deepEqual(error, {
    kind: "react",
    name: "TypeError",
    message: "Failed for [email]",
    stack: "TypeError: failed at https://linkzip.kr/assets/app.js",
    componentStack: "Component [phone]",
    route: "/:profile/shop",
    release: "web-2026-08-03",
  });
  assert.equal(sanitizeClientErrorPayload({kind: "other", message: "x"}), null);
  assert.equal(sanitizeClientErrorPayload({kind: "react", message: ""}), null);
});

test("drops known errors from native WebView bridges but keeps other postMessage errors", () => {
  assert.equal(isNonActionableInjectedBridgeError(
    "TypeError: undefined is not an object (evaluating 'window.webkit.messageHandlers')",
  ), true);
  assert.equal(sanitizeClientErrorPayload({
    kind: "window-error",
    name: "Error",
    message: "Error invoking postMessage: Java object is gone",
    stack: "",
    route: "/grain",
    release: "test",
  }), null);
  assert.notEqual(sanitizeClientErrorPayload({
    kind: "window-error",
    name: "DOMException",
    message: "Failed to execute postMessage because the target origin did not match",
    stack: "",
    route: "/grain",
    release: "test",
  }), null);
});
