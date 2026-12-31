import test from "node:test";
import assert from "node:assert/strict";
import {
  authPathForCurrentPage,
  conversationAccess,
  conversationIdFromPath,
  getReturnTo,
  signedInPath,
  withReturnTo,
} from "../app/utils/authNavigation.js";

const origin = "https://example.test";

test("protected pages survive sign-in, saved accounts, profile switching and password reset", () => {
  for (const path of [
    "/inbox", "/profile", "/cover", "/change-password", "/discovery?tag=a&tag=b#filters",
    "/profile-view/abc?sort=a%2Bb&force=0#info", "/conversation/chat%20%232%3Fmode%3Dold%26open",
  ]) {
    let target = path;
    for (const screen of ["/login", "/choose-account", "/login?force=1", "/reset-password", "/login"]) {
      const url = new URL(withReturnTo(screen, target), origin);
      assert.equal(url.pathname, screen.split("?")[0]);
      assert.equal(url.searchParams.get("force"), screen.includes("?") ? "1" : null);
      assert.equal(url.hash, new URL(path, origin).hash);
      assert.equal(url.searchParams.get("returnTo"), path.split("#")[0]);
      target = getReturnTo(url.searchParams, url.hash);
      assert.equal(signedInPath("international_buddy", target), path);
      assert.equal(signedInPath("admin", target), path);
    }
  }
});

test("the guard captures the current browser URL without carrying its origin", () => {
  const location = new URL("/profile-view/abc?tab=posts#third", origin);
  const previous = globalThis.window;
  try {
    globalThis.window = { location };
    assert.equal(authPathForCurrentPage(), "/login?returnTo=%2Fprofile-view%2Fabc%3Ftab%3Dposts#third");
    assert.equal(authPathForCurrentPage("/choose-account"), "/choose-account?returnTo=%2Fprofile-view%2Fabc%3Ftab%3Dposts#third");
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});

test("role defaults and restricted pages apply after an account switch", () => {
  assert.equal(withReturnTo("/login?force=1", null), "/login?force=1");
  assert.equal(signedInPath("child", null), "/inbox");
  assert.equal(signedInPath("admin", null), "/admin");
  for (const target of ["/admin?view=messages#latest", "/create-child-profile"]) {
    assert.equal(signedInPath("admin", target), target);
    assert.equal(signedInPath("international_buddy", target), "/inbox");
    assert.equal(signedInPath("child", target), "/inbox");
  }
  assert.equal(signedInPath("child", "/discovery?age=12"), "/inbox");
});

test("unsafe, unknown and circular destinations are discarded at every step", () => {
  for (const path of [
    "", "  ", "../admin", "//another.example", "/\\another.example", "https://example.test",
    "javascript:alert(1)", "/%2fanother.example", "/login?returnTo=/inbox", "/choose-account",
    "/reset-password", "/create-acc", "/choose-profile", "/_next/x", "/api/dormantConversation",
    "/unknown", "/conversation", "/conversation/a/b", "/conversation/%2Fadmin",
    "/profile-view/%5Cother", "/profile-view/%2e%2e", "/profile-view/%00", "/profile-view/a\nb",
    "/conversation/%zz", "/conversation/../admin", "/profile?x=\n",
  ]) {
    assert.equal(getReturnTo(new URLSearchParams({ returnTo: path })), null, path);
    assert.equal(withReturnTo("/login", path), "/login", path);
    assert.equal(signedInPath("child", path), "/inbox", path);
    assert.equal(signedInPath("admin", path), "/admin", path);
  }
});

test("legacy conversation links encode a single ID and cannot override returnTo", () => {
  const id = "chat #2?mode=old&open";
  const path = getReturnTo(new URLSearchParams({ conversation: id }));
  assert.equal(path, "/conversation/chat%20%232%3Fmode%3Dold%26open");
  assert.equal(conversationIdFromPath(path), id);
  assert.equal(getReturnTo(new URLSearchParams({ returnTo: "/profile", conversation: id })), "/profile");
  assert.equal(getReturnTo(new URLSearchParams({ conversation: "../admin" })), null);
  assert.equal(conversationIdFromPath("/conversation/%2Fadmin"), null);
  assert.equal(conversationIdFromPath("/conversation/%zz"), null);
});

test("only administrators can review a conversation they do not belong to", () => {
  const chat = { members: [{ id: "member" }, "peer"], deleted_at: null };
  assert.equal(conversationAccess(chat, "member", "child"), "member");
  assert.equal(conversationAccess(chat, "peer", "admin"), "member");
  assert.equal(conversationAccess(chat, "other", "admin"), "review");
  assert.equal(conversationAccess(chat, "other", "international_buddy"), null);
  assert.equal(conversationAccess(chat, "other"), null);
  assert.equal(conversationAccess(chat, null, "admin"), null);
});

test("missing, invalid and deleted conversations stay unavailable", () => {
  for (const chat of [null, {}, { members: ["member"], deleted_at: new Date() }]) {
    assert.equal(conversationAccess(chat, "member", "child"), null);
    assert.equal(conversationAccess(chat, "other", "admin"), null);
  }
});
