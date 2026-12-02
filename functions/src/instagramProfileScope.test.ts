import test from "node:test";
import assert from "node:assert/strict";
import {instagramConnectionId, instagramProfileId, ownsInstagramProfile} from "./instagramProfileScope.js";

test("legacy connections stay exclusively on primary while secondary profiles get separate records", () => {
  assert.equal(instagramProfileId(undefined), "primary");
  assert.equal(instagramConnectionId("owner", "primary"), "owner");
  const second = instagramConnectionId("owner", "profile-2");
  assert.notEqual(second, "owner");
  assert.notEqual(second, instagramConnectionId("owner", "profile-3"));
  assert.notEqual(second, instagramConnectionId("other-owner", "profile-2"));
  assert.equal(second, instagramConnectionId("owner", "profile-2"));
});

test("checks saved ownership and does not give a deleted primary connection to the remaining profile", () => {
  const user = {profileWorkspaces: [{id: "primary"}, {id: "profile-2"}]};
  assert.equal(ownsInstagramProfile(user, "profile-2"), true);
  assert.equal(ownsInstagramProfile(user, "someone-elses-profile"), false);
  assert.equal(ownsInstagramProfile({profileWorkspaces: [{id: "profile-2"}]}, "primary"), false);
  assert.equal(ownsInstagramProfile(undefined, "primary"), false);
  assert.equal(ownsInstagramProfile({profile: {}}, "primary"), true);
  assert.equal(ownsInstagramProfile({profileWorkspaces: []}, "profile-2"), false);
});

test("rejects malformed profile scopes instead of falling back to the primary connection", () => {
  for (const value of [null, "", 123, {}, "owner/profile", "x".repeat(129)]) {
    assert.throws(() => instagramProfileId(value));
  }
  assert.equal(instagramProfileId("profile-123"), "profile-123");
});
