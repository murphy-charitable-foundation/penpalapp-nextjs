import test from "node:test";
import assert from "node:assert/strict";

import {
  beginDiscoveryRequest,
  clearAllCachedDiscovery,
  clearCachedDiscovery,
  commitDiscoveryRequest,
  getCachedDiscovery,
  invalidateDiscoveryRequests,
  setCachedDiscovery,
} from "../app/utils/discoveryCache.js";

test("discovery cache retains results by user and normalized filters", () => {
  const kids = [{ id: "kid-1" }];
  const cursor = { id: "cursor-1" };

  setCachedDiscovery(
    "user-1",
    { age: { min: 8, max: 12 }, pronouns: "She/Her", hobbies: ["Art", "Reading"] },
    kids,
    cursor,
    null,
    1000,
  );

  assert.deepEqual(
    getCachedDiscovery(
      "user-1",
      { age: { min: 8, max: 12 }, pronouns: " she/her ", hobbies: ["reading", "art"] },
      2000,
    ),
    { kids, lastDoc: cursor, expiresAt: 301000 },
  );
  assert.equal(
    getCachedDiscovery(
      "user-2",
      { age: { min: 8, max: 12 }, pronouns: "She/Her", hobbies: ["Art", "Reading"] },
      2000,
    ),
    null,
  );
});

test("discovery cache expires and can be cleared per user", () => {
  setCachedDiscovery("user-1", {}, [{ id: "kid-1" }], null, null, 1000);
  setCachedDiscovery("user-1", { pronouns: "he/him" }, [{ id: "kid-2" }], null, null, 1000);
  setCachedDiscovery("user-2", {}, [{ id: "kid-3" }], null, null, 1000);

  assert.equal(getCachedDiscovery("user-1", {}, 301001), null);
  clearCachedDiscovery("user-1");
  assert.equal(getCachedDiscovery("user-1", { pronouns: "he/him" }, 2000), null);
  assert.deepEqual(
    getCachedDiscovery("user-2", {}, 2000)?.kids,
    [{ id: "kid-3" }],
  );
});

test("filter changes prevent an older asynchronous Discovery request from committing", async () => {
  clearAllCachedDiscovery();
  const firstRequest = beginDiscoveryRequest("user-1");
  let releaseFirst;
  const firstFetch = new Promise((resolve) => {
    releaseFirst = resolve;
  }).then(() => {
    let updated = false;
    commitDiscoveryRequest(firstRequest, () => {
      updated = true;
    });
    return updated;
  });

  const currentRequest = beginDiscoveryRequest("user-1");
  releaseFirst();

  assert.equal(await firstFetch, false);
  assert.equal(commitDiscoveryRequest(currentRequest, () => {}), true);
});

test("account switching invalidates pending requests from the previous account", async () => {
  clearAllCachedDiscovery();
  const previousAccountRequest = beginDiscoveryRequest("user-1");
  invalidateDiscoveryRequests("user-1");
  const currentAccountRequest = beginDiscoveryRequest("user-2");
  let previousAccountUpdated = false;

  await Promise.resolve();
  commitDiscoveryRequest(previousAccountRequest, () => {
    previousAccountUpdated = true;
  });

  assert.equal(previousAccountUpdated, false);
  assert.equal(commitDiscoveryRequest(currentAccountRequest, () => {}), true);
});

test("successful connection invalidation prevents pending results from repopulating Discovery cache", async () => {
  clearAllCachedDiscovery();
  const request = beginDiscoveryRequest("user-1");
  let releaseFetch;
  const pendingFetch = new Promise((resolve) => {
    releaseFetch = resolve;
  }).then(() => {
    commitDiscoveryRequest(request, () => {
      setCachedDiscovery(
        "user-1",
        {},
        [{ id: "newly-connected-kid" }],
        null,
        request,
      );
    });
  });

  clearCachedDiscovery("user-1");
  releaseFetch();
  await pendingFetch;

  assert.equal(getCachedDiscovery("user-1", {}), null);
});

test("unmount invalidation prevents pending results from updating state", async () => {
  clearAllCachedDiscovery();
  const request = beginDiscoveryRequest("user-1");
  let releaseFetch;
  const pendingFetch = new Promise((resolve) => {
    releaseFetch = resolve;
  }).then(() => {
    let updated = false;
    commitDiscoveryRequest(request, () => {
      updated = true;
    });
    return updated;
  });

  invalidateDiscoveryRequests("user-1");
  releaseFetch();

  assert.equal(await pendingFetch, false);
});
