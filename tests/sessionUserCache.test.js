import test from "node:test";
import assert from "node:assert/strict";

import {
  CACHE_TTL_MS,
  isValidCacheEnvelope,
  isValidCachedProfile,
  pickCachedProfileFields,
} from "../app/utils/profileCacheSchema.js";

test("cache allowlist expands profile fields without caching unrelated fields", () => {
  const picked = pickCachedProfileFields({
    first_name: "Mia",
    last_name: "Johnson",
    user_type: "child",
    village: "Private village",
    gender: "Private gender",
    pronouns: "She/her",
    hobbies: ["Reading", "Art"],
    bio: "Likes letters",
    birthday: "2012-04-12",
    guardian: "Private",
    is_orphan: true,
    location: "Private location",
    photo_uri: "https://example.com/image",
    connected_penpals: ["secret-reference"],
    connected_penpals_count: 2,
  });

  assert.deepEqual(picked, {
    first_name: "Mia",
    last_name: "Johnson",
    user_type: "child",
    hobbies: ["Reading", "Art"],
    bio: "Likes letters",
  });
});

test("old two-field cache envelopes trigger a fresh fetch", () => {
  const now = Date.now();
  const oldEnvelope = {
    user: {
      first_name: "Mia",
      user_type: "child",
    },
    cachedAt: now,
  };

  assert.equal(isValidCacheEnvelope(oldEnvelope, now), false);
});

test("cache envelopes expire after five minutes", () => {
  const now = Date.now();
  const envelope = {
    cacheVersion: 1,
    user: {
      first_name: "Mia",
      user_type: "child",
      bio: "Likes letters",
    },
    cachedAt: now - CACHE_TTL_MS - 1,
  };

  assert.equal(isValidCacheEnvelope(envelope, now), false);
});

test("malformed or unknown cache fields are rejected", () => {
  assert.equal(isValidCachedProfile({
    first_name: "Mia",
    user_type: "child",
  }), true);

  assert.equal(isValidCachedProfile({
    first_name: "Mia",
    user_type: "child",
    hobbies: ["Reading", 42],
  }), false);

  assert.equal(isValidCachedProfile({
    first_name: "Mia",
    user_type: "child",
    connected_penpals_count: 2,
  }), false);
});
