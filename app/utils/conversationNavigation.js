// Carry only a single conversation ID between sign-in screens. Never accept
// an arbitrary return URL, or persist the destination across accounts or tabs.
function validId(id) {
  return typeof id === "string" && id.trim() !== "" &&
    id !== "." && id !== ".." && !/[\/\\]/.test(id);
}

export function conversationIdFromPath(pathname) {
  const match = /^\/conversation\/([^/]+)\/?$/.exec(pathname);
  if (!match) return null;
  try {
    const id = decodeURIComponent(match[1]);
    return validId(id) ? id : null;
  } catch {
    return null;
  }
}

export function withConversation(path, id) {
  if (!validId(id)) return path;
  return `${path}${path.includes("?") ? "&" : "?"}conversation=${encodeURIComponent(id)}`;
}

export function signedInPath(userType, id) {
  if (validId(id)) return `/conversation/${encodeURIComponent(id)}`;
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
