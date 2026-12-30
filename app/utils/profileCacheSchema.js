export const CACHE_TTL_MS = 5 * 60 * 1000;
export const CACHE_SCHEMA_VERSION = 1;

export const PROFILE_CACHE_ALLOWLIST = Object.freeze([
  'first_name',
  'last_name',
  'user_type',
  'country',
  'bio',
  'education_level',
  'dream_job',
  'hobbies',
  'hobby',
  'favorite_color',
  'favorite_animal',
  'profession',
]);

export const pickCachedProfileFields = (data = {}) => {
  const picked = {};

  for (const field of PROFILE_CACHE_ALLOWLIST) {
    if (!Object.prototype.hasOwnProperty.call(data, field)) continue;

    const value = data[field];
    if (value === null || value === undefined) continue;

    if (field === 'hobbies') {
      if (Array.isArray(value) && value.every((item) => typeof item === 'string')) {
        picked[field] = value;
      }
    } else if (typeof value === 'string') {
      picked[field] = value;
    }
  }

  return picked;
};

export const isValidCachedProfile = (user) => {
  if (!user || typeof user !== 'object' || Array.isArray(user)) return false;
  if (typeof user.first_name !== 'string') return false;
  if (typeof user.user_type !== 'string') return false;

  for (const field of Object.keys(user)) {
    if (!PROFILE_CACHE_ALLOWLIST.includes(field)) return false;

    const value = user[field];
    if (field === 'hobbies') {
      if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
        return false;
      }
    } else if (typeof value !== 'string') {
      return false;
    }
  }

  return true;
};

export const isValidCacheEnvelope = (envelope, now = Date.now()) => {
  if (!envelope || typeof envelope !== 'object') return false;
  if (envelope.cacheVersion !== CACHE_SCHEMA_VERSION) return false;
  if (!Number.isFinite(envelope.cachedAt)) return false;
  if (envelope.cachedAt > now) return false;
  if (now - envelope.cachedAt > CACHE_TTL_MS) return false;
  return isValidCachedProfile(envelope.user);
};
