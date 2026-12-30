import test from "node:test";
import assert from "node:assert/strict";
import {
  conversationAccess,
  conversationIdFromPath,
  signedInPath,
  withConversation,
} from "../app/utils/conversationNavigation.js";

test("a conversation survives login, saved-account selection and switching profiles", () => {
  const path = "/conversation/chat%20%232%3Fmode%3Dold%26open";
  let id = conversationIdFromPath(path);
  assert.equal(id, "chat #2?mode=old&open");
  for (const screen of ["/login", "/choose-account", "/login?force=1", "/reset-password", "/login"]) {
    const url = new URL(withConversation(screen, id), "https://example.test");
    assert.equal(url.pathname, screen.split("?")[0]);
    assert.equal(url.searchParams.get("force"), screen.includes("?") ? "1" : null);
    id = url.searchParams.get("conversation");
    assert.equal(signedInPath("international_buddy", id), path);
    assert.equal(signedInPath("admin", id), path);
  }
});

test("ordinary sign-in and administrator destinations are unchanged", () => {
  for (const path of ["/", "/inbox", "/profile", "/conversation", "/conversation/a/b"]) {
    assert.equal(withConversation("/login", conversationIdFromPath(path)), "/login");
  }
  assert.equal(withConversation("/login?force=1", null), "/login?force=1");
  assert.equal(signedInPath("child", null), "/inbox");
  assert.equal(signedInPath("admin", null), "/admin");
});

test("return destinations only accept one conversation ID", () => {
  for (const id of ["", "  ", ".", "..", "../admin", "//another.example", "a\\b", "https://example.test"]) {
    assert.equal(signedInPath("child", id), "/inbox");
    assert.equal(signedInPath("admin", id), "/admin");
    assert.equal(withConversation("/login", id), "/login");
  }
  assert.equal(conversationIdFromPath("/conversation/%2Fadmin"), null);
  assert.equal(conversationIdFromPath("/conversation/%zz"), null);
  assert.equal(signedInPath("child", "abc?force=1#link"), "/conversation/abc%3Fforce%3D1%23link");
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
