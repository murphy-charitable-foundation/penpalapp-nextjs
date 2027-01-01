import test from "node:test";
import assert from "node:assert/strict";

import {
  PROFILE_IMAGE_CACHE_TTL_MS,
  clearAllCachedProfileImageUrls,
  clearCachedProfileImageUrl,
  getOrLoadProfileImageUrl,
  rememberProfileImageUrl,
} from "../app/utils/profileImageUrlCache.js";

test("profile image URL cache reuses values within the five-minute TTL", async () => {
  clearAllCachedProfileImageUrls();
  rememberProfileImageUrl("profile-1", "https://example.com/image.jpg", 1000);
  let loadCount = 0;

  const url = await getOrLoadProfileImageUrl(
    "profile-1",
    async () => {
      loadCount += 1;
      return "https://example.com/new-image.jpg";
    },
    1000 + PROFILE_IMAGE_CACHE_TTL_MS - 1,
  );

  assert.equal(url, "https://example.com/image.jpg");
  assert.equal(loadCount, 0);
});

test("profile image URL cache reloads after five minutes", async () => {
  clearAllCachedProfileImageUrls();
  rememberProfileImageUrl("profile-1", "https://example.com/old.jpg", 1000);
  let loadCount = 0;

  const url = await getOrLoadProfileImageUrl(
    "profile-1",
    async () => {
      loadCount += 1;
      return "https://example.com/new.jpg";
    },
    1000 + PROFILE_IMAGE_CACHE_TTL_MS + 1,
  );

  assert.equal(url, "https://example.com/new.jpg");
  assert.equal(loadCount, 1);
});

test("clearing an account's profile image invalidates its pending lookup", async () => {
  clearAllCachedProfileImageUrls();
  let releaseLookup;
  const pending = getOrLoadProfileImageUrl(
    "profile-1",
    () =>
      new Promise((resolve) => {
        releaseLookup = resolve;
      }),
  );

  await Promise.resolve();
  clearCachedProfileImageUrl("profile-1");
  releaseLookup("https://example.com/stale.jpg");

  assert.equal(await pending, null);
  assert.equal(
    await getOrLoadProfileImageUrl("profile-1", async () => "fresh"),
    "fresh",
  );
});

test("clearing all profile images invalidates pending lookups across accounts", async () => {
  clearAllCachedProfileImageUrls();
  let releaseLookup;
  const pending = getOrLoadProfileImageUrl(
    "profile-1",
    () =>
      new Promise((resolve) => {
        releaseLookup = resolve;
      }),
  );

  await Promise.resolve();
  clearAllCachedProfileImageUrls();
  releaseLookup("https://example.com/stale.jpg");

  assert.equal(await pending, null);
  assert.equal(
    await getOrLoadProfileImageUrl("profile-1", async () => "fresh"),
    "fresh",
  );
});
