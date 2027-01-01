// Only page routes belong here. Auth screens, API routes and external URLs
// must never become destinations after sign-in.
const sharedPaths = new Set(["/inbox", "/profile", "/cover", "/change-password", "/discovery"]);
const adminPaths = new Set(["/admin", "/create-child-profile"]);

function validId(id) {
  return typeof id === "string" && id.trim() !== "" &&
    id !== "." && id !== ".." && !/[\/\\\p{Cc}]/u.test(id);
}

function decodeId(segment) {
  try {
    const id = decodeURIComponent(segment);
    return validId(id) ? id : null;
  } catch {
    return null;
  }
}

export function conversationIdFromPath(pathname) {
  const match = /^\/conversation\/([^/]+)\/?$/.exec(pathname);
  return match ? decodeId(match[1]) : null;
}

function returnPathname(target) {
  if (typeof target !== "string" || /\p{Cc}/u.test(target)) return null;
  const [path] = target.split(/[?#]/, 1);
  if (sharedPaths.has(path) || adminPaths.has(path)) return path;
  const match = /^\/(conversation|profile-view)\/([^/]+)\/?$/.exec(path);
  return match && decodeId(match[2]) ? path : null;
}

export function getReturnTo(params, hash = globalThis.location?.hash || "") {
  let target = params.get("returnTo");
  if (target === null) {
    // Older sign-in links only carried a conversation ID.
    const id = params.get("conversation");
    if (validId(id)) target = `/conversation/${encodeURIComponent(id)}`;
  }
  if (!returnPathname(target)) return null;
  return target.includes("#") ? target : target + hash;
}

export function withReturnTo(authPath, target) {
  if (!returnPathname(target)) return authPath;
  // Keep fragments client-side through every sign-in step.
  const index = target.indexOf("#");
  const path = index < 0 ? target : target.slice(0, index);
  const hash = index < 0 ? "" : target.slice(index);
  return `${authPath}${authPath.includes("?") ? "&" : "?"}returnTo=${encodeURIComponent(path)}${hash}`;
}

export function authPathForCurrentPage(authPath = "/login") {
  const { pathname, search, hash } = window.location;
  return withReturnTo(authPath, pathname + search + hash);
}

export function signedInPath(userType, target) {
  const path = returnPathname(target);
  if (adminPaths.has(path) && userType !== "admin") return "/inbox";
  if (path === "/discovery" && userType === "child") return "/inbox";
  if (path) return target;
  return userType === "admin" ? "/admin" : "/inbox";
}

export function conversationAccess(conversation, uid, userType) {
  if (!uid || !conversation || conversation.deleted_at != null || !Array.isArray(conversation.members)) {
    return null;
  }
  const isMember = conversation.members.some(member =>
    (typeof member === "string" ? member : member?.id) === uid);
  if (isMember) return "member";
  return userType === "admin" ? "review" : null;
}
