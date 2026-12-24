import assert from "node:assert/strict";
import { register } from "node:module";
import { beforeEach, mock, test } from "node:test";

const route = new URL("../app/api/createChild/route.js", import.meta.url).href;
const guard = new URL("../app/utils/requireAdmin.js", import.meta.url).href;

// Run the actual route and its admin guard. Only these two modules use the
// Firebase and analytics doubles exported by this test file.
const imports = {
  [route]: {
    "next/server": import.meta.resolve("next/server.js"),
    "../../utils/requireAdmin": guard,
    "../../firebaseAdmin": import.meta.url,
    "../../utils/serverAnalytics.mjs": import.meta.url,
  },
  [guard]: { "../firebaseAdmin": import.meta.url },
};
register(`data:text/javascript,${encodeURIComponent(`
  export function resolve(name, context, next) {
    const url = ${JSON.stringify(imports)}[context.parentURL]?.[name];
    return url ? { url, shortCircuit: true } : next(name, context);
  }
`)}`);

export const logError = () => {};
export const FieldValue = { serverTimestamp: () => "server-time" };
export const auth = {
  verifyIdToken: async (uid) => ({ uid }),
  createUser: mock.fn(async () => ({ uid: "child" })),
  deleteUser: mock.fn(async () => {}),
};

const createProfile = mock.fn();
export const db = {
  collection: (name) => ({
    doc: (uid) => ({
      get: async () => ({ exists: true, data: () => ({ user_type: uid }) }),
      create: (data) => createProfile(name, uid, data),
    }),
  }),
};

beforeEach(() => {
  auth.createUser.mock.resetCalls();
  auth.deleteUser.mock.resetCalls();
  createProfile.mock.resetCalls();
});

function request(role) {
  return new Request("https://example.test/api/createChild", {
    method: "POST",
    headers: role ? { authorization: `Bearer ${role}` } : {},
    body: JSON.stringify({
      email: "child@example.test",
      password: "example",
      userData: {
        first_name: "Test",
        user_type: "admin",
        fcmToken: "spoofed",
        connected_penpals: ["other"],
        connected_penpals_count: 1,
        created_at: "yesterday",
      },
    }),
  });
}

test("child registration checks admin access before creating an account", async () => {
  const { POST } = await import(route);
  assert.equal((await POST(request())).status, 401);
  assert.equal((await POST(request("international_buddy"))).status, 403);
  assert.equal(auth.createUser.mock.callCount(), 0);
  assert.equal(createProfile.mock.callCount(), 0);
});

test("the server sets the child role, connections and creation time", async () => {
  const { POST } = await import(route);
  const response = await POST(request("admin"));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { uid: "child" });
  assert.equal(createProfile.mock.callCount(), 1);
  assert.deepEqual(createProfile.mock.calls[0].arguments, ["users", "child", {
    first_name: "Test",
    user_type: "child",
    created_at: "server-time",
    connected_penpals: [],
    connected_penpals_count: 0,
  }]);
});

test("a failed profile write rolls back the newly created auth account", async () => {
  const { POST } = await import(route);
  createProfile.mock.mockImplementationOnce(async () => {
    throw new Error("Profile creation failed");
  });
  assert.equal((await POST(request("admin"))).status, 500);
  assert.equal(auth.deleteUser.mock.callCount(), 1);
  assert.deepEqual(auth.deleteUser.mock.calls[0].arguments, ["child"]);
});
