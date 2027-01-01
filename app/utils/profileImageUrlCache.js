export const PROFILE_IMAGE_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;
const cache = new Map();
const uidGenerations = new Map();
let globalGeneration = 0;

const setEntry = (uid, entry) => {
  cache.delete(uid);
  cache.set(uid, entry);

  while (cache.size > MAX_CACHE_ENTRIES) {
    cache.delete(cache.keys().next().value);
  }
};

const isCurrentGeneration = (uid, uidGeneration, currentGlobalGeneration) =>
  uidGenerations.get(uid) === uidGeneration &&
  globalGeneration === currentGlobalGeneration;

export const rememberProfileImageUrl = (uid, url, now = Date.now()) => {
  if (!uid) return;

  uidGenerations.set(uid, (uidGenerations.get(uid) || 0) + 1);
  setEntry(uid, {
    url: typeof url === "string" && url ? url : null,
    expiresAt: now + PROFILE_IMAGE_CACHE_TTL_MS,
    promise: null,
  });
};

export const getOrLoadProfileImageUrl = async (
  uid,
  load,
  now = Date.now(),
) => {
  if (!uid) return null;

  const cached = cache.get(uid);
  if (cached?.expiresAt > now) {
    return cached.promise || cached.url;
  }

  const uidGeneration = (uidGenerations.get(uid) || 0) + 1;
  uidGenerations.set(uid, uidGeneration);
  const currentGlobalGeneration = globalGeneration;
  const entry = {
    url: null,
    expiresAt: now + PROFILE_IMAGE_CACHE_TTL_MS,
    promise: null,
  };
  entry.promise = Promise.resolve()
    .then(load)
    .then(
      (url) => {
        if (!isCurrentGeneration(uid, uidGeneration, currentGlobalGeneration)) {
          return null;
        }

        if (cache.get(uid) === entry) {
          entry.url = typeof url === "string" && url ? url : null;
          entry.promise = null;
          entry.expiresAt = Date.now() + PROFILE_IMAGE_CACHE_TTL_MS;
        }

        return typeof url === "string" && url ? url : null;
      },
      (error) => {
        if (
          isCurrentGeneration(uid, uidGeneration, currentGlobalGeneration) &&
          cache.get(uid) === entry
        ) {
          cache.delete(uid);
        }

        throw error;
      },
    );
  setEntry(uid, entry);

  return entry.promise;
};

export const clearCachedProfileImageUrl = (uid) => {
  if (!uid) return;

  uidGenerations.set(uid, (uidGenerations.get(uid) || 0) + 1);
  cache.delete(uid);
};

export const clearAllCachedProfileImageUrls = () => {
  globalGeneration += 1;
  uidGenerations.clear();
  cache.clear();
};
