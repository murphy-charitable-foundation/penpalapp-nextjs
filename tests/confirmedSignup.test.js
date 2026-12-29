import test from "node:test";
import assert from "node:assert/strict";
import { saveBuddyProfile } from "../app/utils/confirmedSignup.js";

const buddy = {
  user_type: "international_buddy",
  first_name: "test",
  birthday: "private",
  created_at: new Date(),
};

function setup() {
  const saved = new Map();
  const calls = [];
  const tx = {
    get: async ref => ({ exists: () => saved.has(ref), data: () => saved.get(ref) }),
    set: (ref, value) => saved.set(ref, value),
  };
  const report = (...args) => calls.push(args);
  const run = fn => fn(tx);
  const submit = (ref, profile = buddy) => saveBuddyProfile(run, ref, profile, report);
  return { saved, calls, tx, report, run, submit };
}

test("only a confirmed new profile emits sign_up, with no account data", async () => {
  const { saved, calls, submit } = setup();
  assert.equal(await submit("first"), true);
  const { signup_attempt_id, ...profile } = saved.get("first");
  assert.deepEqual(profile, buddy);
  assert.match(signup_attempt_id, /^[0-9a-f]{32}$/);
  assert.deepEqual(calls, [["sign_up", { method: "pen_pal" }]]);
  assert.equal(await submit("first", { ...buddy, first_name: "changed" }), false);
  assert.equal(saved.get("first").first_name, "test");
  assert.equal(calls.length, 1);
  await submit("second");
  assert.equal(calls.length, 2);
});

test("failed commit never reports even when the callback succeeded", async () => {
  const { calls, tx, report } = setup();
  const run = async fn => {
    await fn({ ...tx, set() {} });
    throw new Error("write rejected");
  };
  await assert.rejects(saveBuddyProfile(run, "test", buddy, report), /write rejected/);
  assert.deepEqual(calls, []);
});

test("database retries report only after commit", async () => {
  const { tx, report, calls } = setup();
  const run = async fn => {
    await fn({ ...tx, set() {} });
    const result = await fn(tx);
    assert.equal(calls.length, 0);
    return result;
  };
  await saveBuddyProfile(run, "test", buddy, report);
  assert.equal(calls.length, 1);
});

test("concurrent creation won elsewhere does not report locally", async () => {
  const { saved, tx, report, calls } = setup();
  const run = async fn => {
    await fn({ ...tx, set() {} });
    saved.set("test", buddy);
    return fn(tx);
  };
  assert.equal(await saveBuddyProfile(run, "test", buddy, report), false);
  assert.deepEqual(calls, []);
});

test("unavailable analytics does not fail a saved registration", async () => {
  const { saved, run } = setup();
  const fail = async () => { throw new Error("unavailable"); };
  assert.equal(await saveBuddyProfile(run, "test", buddy, fail), true);
  assert.ok(saved.has("test"));
});

test("admin and child records do not count", async () => {
  const { submit, calls, saved } = setup();
  for (const user_type of ["admin", "child"]) {
    await assert.rejects(submit("test", { user_type }), /international buddy/);
  }
  assert.equal(saved.size, 0);
  assert.deepEqual(calls, []);
});
