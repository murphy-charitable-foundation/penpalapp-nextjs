const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 20;
const cache = new Map();
const activeRequests = new Map();

export const beginDiscoveryRequest = (uid) => {
  if (!uid) return null;

  const token = Symbol(uid);
  activeRequests.set(uid, token);
  return { uid, token };
};

export const isCurrentDiscoveryRequest = (request) =>
  Boolean(request && activeRequests.get(request.uid) === request.token);

export const commitDiscoveryRequest = (request, commit) => {
  if (!isCurrentDiscoveryRequest(request)) return false;

  commit();
  return true;
};

export const invalidateDiscoveryRequests = (uid) => {
  if (uid) activeRequests.delete(uid);
};

const normalizeHobbies = (hobbies = []) =>
  (Array.isArray(hobbies) ? hobbies : [])
    .map((hobby) =>
      typeof hobby === "string"
        ? hobby
        : String(hobby?.label || hobby?.id || ""),
    )
    .map((hobby) => hobby.trim().toLowerCase())
    .filter(Boolean)
    .sort();

const cacheKey = (uid, filters = {}) =>
  JSON.stringify([
    uid,
    filters.age ? [filters.age.min ?? null, filters.age.max ?? null] : null,
    String(filters.pronouns || "").trim().toLowerCase(),
    normalizeHobbies(filters.hobbies),
  ]);

export const getCachedDiscovery = (uid, filters, now = Date.now()) => {
  if (!uid) return null;

  const key = cacheKey(uid, filters);
  const entry = cache.get(key);
  if (!entry) return null;

  if (entry.expiresAt <= now) {
    cache.delete(key);
    return null;
  }

  return entry;
};

export const setCachedDiscovery = (
  uid,
  filters,
  kids,
  lastDoc,
  request = null,
  now = Date.now(),
) => {
  if (!uid) return;
  if (request && !isCurrentDiscoveryRequest(request)) return;

  const key = cacheKey(uid, filters);
  cache.delete(key);
  cache.set(key, {
    kids,
    lastDoc,
    expiresAt: now + CACHE_TTL_MS,
  });

  while (cache.size > MAX_CACHE_ENTRIES) {
    cache.delete(cache.keys().next().value);
  }
};

export const clearCachedDiscovery = (uid) => {
  if (!uid) return;
  invalidateDiscoveryRequests(uid);

  const uidPrefix = `[${JSON.stringify(uid)},`;
  for (const key of cache.keys()) {
    if (key.startsWith(uidPrefix)) {
      cache.delete(key);
    }
  }
};

export const clearAllCachedDiscovery = () => {
  activeRequests.clear();
  cache.clear();
};
