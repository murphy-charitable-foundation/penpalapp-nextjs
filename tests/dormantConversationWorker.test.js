import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { canStartDormantConversationCheck, handleDormantConversationResult } from "../app/utils/dormantConversationResult.js";

const workerSource = readFileSync(
  new URL("../public/workers/dormantConversationWorker.js", import.meta.url),
  "utf8"
);

function createWorker(fetch) {
  const messages = [];
  const self = { postMessage: (message) => messages.push(structuredClone(message)) };
  const unexpectedLog = () => assert.fail("Worker logged request/response details");
  // Execute the shipped worker, including its actual onmessage entry point.
  runInNewContext(workerSource, {
    self,
    fetch,
    console: { log: unexpectedLog, info: unexpectedLog, warn: unexpectedLog, error: unexpectedLog },
  }, { filename: "dormantConversationWorker.js" });
  return {
    async send(data = { idToken: "test-token" }) {
      await self.onmessage({ data });
      assert.equal(messages.length, 1, "Each request must produce one result");
      return messages[0];
    },
  };
}

function apiResponse(data, status = 200) {
  let reads = 0;
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      assert.equal(++reads, 1, "Response must be parsed exactly once");
      return data;
    },
    get reads() { return reads; },
  };
}

const completeBatch = {
  successEmails: [
    { success: true, reason: "user" },
    { success: true, reason: "admin" },
  ],
  failedEmails: [],
};

const partialBatch = {
  successEmails: [{ success: true, reason: "user", email: "private@example.com" }],
  failedEmails: [{ error: "private message", conversationId: "private-conversation" }],
};
const privateFixturePattern = /private@example\.com|private message|private-conversation/;

function applyResult(result, initialTimestamp) {
  const storage = new Map();
  if (initialTimestamp) storage.set("dormantConversationLiveSuccess.v1", initialTimestamp);
  const events = [];
  const errors = [];
  const complete = handleDormantConversationResult(result, {
    storage: { setItem: (key, value) => storage.set(key, value) },
    logDormantMessageSent: (...args) => events.push(args),
    logError: (...args) => errors.push(args),
    now: () => new Date("2026-11-18T12:00:00.000Z"),
  });
  return { complete, storage, events, errors };
}

test("production worker rejects missing tokens without making requests", async () => {
  for (const idToken of [undefined, null, "", "   ", 42]) {
    const worker = createWorker(() => assert.fail("Missing token reached API"));
    const result = await worker.send({ idToken });
    assert.equal(result.success, false);
    assert.equal(result.errorCode, "no-auth-token");
    assert.equal(result.stage, "auth");
  }
});

test("production worker POSTs its bearer token and parses the result once", async () => {
  let calls = 0;
  const response = apiResponse(completeBatch);
  const worker = createWorker(async (url, options) => {
    calls++;
    assert.equal(url, "/api/dormantConversation");
    assert.equal(options.method, "POST");
    assert.deepEqual({ ...options.headers }, {
      "Content-Type": "application/json",
      Authorization: "Bearer test-token",
    });
    return response;
  });
  const result = await worker.send();
  assert.equal(calls, 1);
  assert.equal(response.reads, 1);
  assert.deepEqual(result, { success: true, data: completeBatch });

  const applied = applyResult(result);
  assert.equal(applied.complete, true);
  assert.equal(applied.storage.get("dormantConversationLiveSuccess.v1"), "2026-11-18T12:00:00.000Z");
  assert.deepEqual(applied.events, [["user"], ["admin"]]);
  assert.deepEqual(applied.errors, []);
});

test("the first live scan respects the hourly attempt limit and completed scans allow another after 24 hours", async () => {
  const now = Date.parse("2026-11-18T12:00:00Z");
  const hour = 60 * 60 * 1000;
  const values = new Map([
    ["dormantConversationTimestamp", new Date(now).toISOString()],
    ["dormantConversationAttemptTimestamp", new Date(now).toISOString()],
  ]);
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
  assert.equal(canStartDormantConversationCheck(storage, now + hour - 1), false);
  const firstLiveRun = now + hour;
  assert.equal(canStartDormantConversationCheck(storage, firstLiveRun), true);
  const worker = createWorker(async () => apiResponse({ successEmails: [], failedEmails: [] }));
  handleDormantConversationResult(await worker.send(), { storage, now: () => new Date(firstLiveRun) });
  const nextLiveRun = firstLiveRun + 24 * hour;
  assert.equal(canStartDormantConversationCheck(storage, nextLiveRun - 1), false);
  assert.equal(canStartDormantConversationCheck(storage, nextLiveRun), true);
});

test("deferred reminders leave the browser eligible for the next scan, including day 14", async () => {
  const hour = 60 * 60 * 1000;
  const start = Date.parse("2026-11-18T12:00:00Z");
  const values = new Map([["dormantConversationAttemptTimestamp", new Date(start + hour).toISOString()]]);
  const storage = {
    getItem: (key) => values.get(key),
    setItem: (key, value) => values.set(key, value),
  };
  const data = {
    success: false,
    successEmails: [{ success: true, reason: "admin" }],
    failedEmails: [],
    deferredEmails: [{ reason: "user", deferred: true }],
  };
  const worker = createWorker(async () => apiResponse(data));
  const result = await worker.send();
  assert.deepEqual(result, { success: false, deferred: true, data });
  const events = [];
  assert.equal(handleDormantConversationResult(result, {
    storage, logError: assert.fail, logDormantMessageSent: (reason) => events.push(reason),
    now: () => new Date(start + hour),
  }), false);
  assert.deepEqual(events, ["admin"]);
  assert.equal(values.has("dormantConversationLiveSuccess.v1"), false);
  assert.equal(canStartDormantConversationCheck(storage, start + 2 * hour - 1), false);
  assert.equal(canStartDormantConversationCheck(storage, start + 2 * hour), true);
  assert.equal(canStartDormantConversationCheck(storage, start + 14 * 24 * hour), true);
});

test("a deferred response cannot start a cooldown with an older worker or mask real failures", async () => {
  const deferredEmails = [{ deferred: true, reason: "user" }];
  const prior = "2026-10-01T00:00:00Z";
  const held = applyResult({ success: true, data: { ...completeBatch, deferredEmails } }, prior);
  assert.equal(held.complete, false);
  assert.equal(held.storage.get("dormantConversationLiveSuccess.v1"), prior);
  assert.deepEqual(held.errors, []);
  const mixed = createWorker(async () => apiResponse({ ...partialBatch, deferredEmails }, 500));
  const failed = applyResult(await mixed.send());
  assert.equal(failed.complete, false);
  assert.equal(failed.errors.length, 1);
  assert.deepEqual(failed.events, [["user"]]);
});

test("no reminders needed is a successful completed batch", async () => {
  const worker = createWorker(async () => apiResponse({ successEmails: [], failedEmails: [] }));
  const applied = applyResult(await worker.send());
  assert.equal(applied.complete, true);
  assert.equal(applied.storage.size, 1);
  assert.deepEqual(applied.events, []);
  assert.deepEqual(applied.errors, []);
});

for (const status of [401, 403, 500]) {
  test(`HTTP ${status} never completes the batch or logs response contents`, async () => {
    const response = apiResponse({ error: "private@example.com", message: "private message" }, status);
    const worker = createWorker(async () => response);
    const result = await worker.send();
    assert.equal(response.reads, 1);
    assert.equal(result.success, false);
    assert.equal(result.errorCode, "http-error");
    assert.equal(result.httpStatus, status);
    assert.match(result.error, new RegExp(`HTTP ${status}`));
    const applied = applyResult(result);
    assert.equal(applied.complete, false);
    assert.equal(applied.storage.size, 0);
    assert.equal(applied.errors.length, 1);
    const [error, context] = applied.errors[0];
    assert.equal(error.name, result.errorName);
    assert.equal(error.code, result.errorCode);
    assert.equal(error.stack, result.errorStack);
    assert.doesNotMatch(`${error.message} ${error.stack} ${JSON.stringify(context)}`, privateFixturePattern);
  });
}

for (const status of [200, 500]) {
  test(`partial HTTP ${status} batches preserve successful-send analytics and allow retry`, async () => {
    const response = apiResponse(partialBatch, status);
    const worker = createWorker(async () => response);
    const result = await worker.send();
    assert.equal(response.reads, 1);
    assert.equal(result.success, false);
    assert.equal(result.errorCode, status === 200 ? "partial-failure" : "http-error");
    assert.deepEqual(result.data, partialBatch);

    const priorTimestamp = "2026-10-01T12:00:00.000Z";
    const applied = applyResult(result, priorTimestamp);
    assert.equal(applied.complete, false);
    assert.equal(applied.storage.get("dormantConversationLiveSuccess.v1"), priorTimestamp);
    assert.deepEqual(applied.events, [["user"]]);
    const [error, context] = applied.errors[0];
    assert.doesNotMatch(`${error.message} ${error.stack} ${JSON.stringify(context)}`, privateFixturePattern);
  });
}

test("client also refuses a mixed batch marked successful by an older worker", () => {
  const applied = applyResult({ success: true, data: partialBatch });
  assert.equal(applied.complete, false);
  assert.equal(applied.storage.size, 0);
  assert.deepEqual(applied.events, [["user"]]);
  assert.equal(applied.errors[0][0].code, "partial-failure");
});

test("network failures expose a stable code without forwarding exception contents", async () => {
  const worker = createWorker(async () => {
    throw new TypeError("private@example.com network details");
  });
  const result = await worker.send();
  assert.equal(result.success, false);
  assert.equal(result.errorCode, "network-error");
  assert.equal(result.stage, "request");
  assert.doesNotMatch(result.errorStack, privateFixturePattern);
  assert.equal(applyResult(result).storage.size, 0);
});

for (const status of [200, 502]) {
  test(`malformed HTTP ${status} JSON does not expose parser contents`, async () => {
    let reads = 0;
    const worker = createWorker(async () => ({
      ok: status === 200,
      status,
      async json() {
        reads++;
        throw new SyntaxError('Unexpected token in "private message from private@example.com"');
      },
    }));
    const result = await worker.send();
    assert.equal(reads, 1);
    assert.equal(result.success, false);
    assert.equal(result.errorCode, status === 200 ? "invalid-response" : "http-error");
    assert.doesNotMatch(result.errorStack, privateFixturePattern);
    assert.equal(applyResult(result).storage.size, 0);
  });
}

test("invalid success response schemas do not start the success cooldown", async () => {
  for (const data of [null, "ok", {}, { successEmails: [], failedEmails: null }, { ...completeBatch, deferredEmails: {} }]) {
    const worker = createWorker(async () => apiResponse(data));
    const result = await worker.send();
    assert.equal(result.success, false);
    assert.equal(result.errorCode, "invalid-response");
    assert.equal(applyResult(result).storage.size, 0);
  }
});

test("explicit API failure cannot be mistaken for an empty successful batch", async () => {
  const worker = createWorker(async () => apiResponse({ success: false, successEmails: [], failedEmails: [] }));
  const result = await worker.send();
  assert.equal(result.success, false);
  assert.equal(result.errorCode, "partial-failure");
  assert.equal(applyResult(result).storage.size, 0);
});
