// Runs the real /create-acc and /login submit handlers with the real analytics,
// consent and sign-up modules. Only React, the UI and Firebase are faked.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { transform, loadBindings } = require("next/dist/build/swc");
await loadBindings();

async function compile(path) {
  const source = readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  const { code } = await transform(source, {
    jsc: {
      parser: { syntax: "ecmascript", jsx: true },
      transform: { react: { runtime: "automatic" } },
    },
    module: { type: "commonjs" },
  });
  return new Function("require", "module", "exports", "window", "localStorage", "process", code);
}

const [consentModule, analyticsModule, errorModule, signupModule, createPage, loginPage] =
  await Promise.all(
    [
      "app/utils/analyticsConsent.js",
      "app/utils/analytics.js",
      "app/utils/errorEvent.mjs",
      "app/utils/confirmedSignup.js",
      "app/create-acc/page.js",
      "app/login/page.js",
    ].map(compile),
  );

const stub = new Proxy({}, { get: (_, key) => (key === "__esModule" ? true : () => null) });

function find(node, match) {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = find(child, match);
      if (found) return found;
    }
    return null;
  }
  if (!node?.props) return null;
  return match(node) ? node : find(node.props.children, match);
}

// One browser tab. Pass the same `server` to several tabs to share a database.
function openTab({ consent = "granted", server = new Map(), sdk = {}, storage } = {}) {
  const events = [];
  const stored = new Map(consent ? [["analyticsConsent", consent]] : []);
  const localStorage = storage ?? {
    getItem: (key) => stored.get(key) ?? null,
    setItem: (key, value) => stored.set(key, value),
  };
  const window = {
    localStorage,
    location: { pathname: "/", search: "" },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {},
  };
  const tab = { events, server, routes: [], passwordUpdates: 0, initialized: false, enabled: true };
  const userRef = "users/me";

  const states = [];
  const refs = [];
  let stateIndex = 0;
  let refIndex = 0;
  const react = {
    useState(initial) {
      const i = stateIndex++;
      if (!(i in states)) states[i] = initial;
      return [states[i], (value) => (states[i] = value)];
    },
    useRef(initial) {
      return (refs[refIndex++] ??= { current: initial });
    },
    useEffect() {},
  };
  const jsx = (type, props) => ({ type, props });

  const firestore = {
    Timestamp: class {
      constructor(seconds, nanoseconds) {
        Object.assign(this, { seconds, nanoseconds });
      }
      isEqual(other) {
        return this.seconds === other.seconds && this.nanoseconds === other.nanoseconds;
      }
    },
    doc: (_, collection, id) => `${collection}/${id}`,
    collection: () => null,
    query: () => null,
    where: () => null,
    getDocs: async () => ({ docs: [] }),
    getDoc: async (ref) => snapshot(server.get(ref)),
    async runTransaction(_, callback) {
      if (tab.writeError) throw tab.writeError;
      for (let attempt = 0; attempt < 5; attempt++) {
        let write;
        const result = await callback({
          get: async (ref) => snapshot(server.get(ref)),
          set: (ref, value) => (write = [ref, value]),
        });
        if (tab.commitError) throw tab.commitError;
        if (!write) return result;
        if (server.has(write[0])) continue; // lost the race: run again
        server.set(...write);
        if (tab.loseResponse) {
          tab.loseResponse = false;
          continue; // committed, but the SDK never heard back and retries
        }
        return result;
      }
      throw new Error("Too much contention");
    },
  };
  function snapshot(data) {
    return { exists: () => Boolean(data), data: () => data };
  }

  const modules = {
    react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "firebase/firestore": firestore,
    "firebase/auth": {
      updatePassword: async () => tab.passwordUpdates++,
      signInWithEmailAndPassword: async () => ({ user: { uid: "me" } }),
      onAuthStateChanged: () => () => {},
      signOut: async () => {},
    },
    "firebase/analytics": {
      getAnalytics() {
        tab.initialized = true;
        return {};
      },
      logEvent: (_, name, params) => tab.enabled && events.push([name, params]),
      setUserProperties() {},
      setAnalyticsCollectionEnabled: (_, enabled) => (tab.enabled = enabled),
      ...sdk,
    },
    "next/navigation": { useRouter: () => ({ push: (p) => tab.routes.push(p), replace: (p) => tab.routes.push(p) }) },
    "../../contexts/UserContext": { useUser: () => ({ user: { uid: "me" }, userDocRef: userRef }) },
    "../contexts/CachedUserLoginContext": {
      useCachedUserLogins: () => ({ hydrated: true, addCachedUserLogin() {} }),
    },
    "../utils/notification": { initializeNotifications: async () => {} },
    "../utils/refreshCachedUserPhoto": { refreshCachedUserPhoto: async () => {} },
  };

  const cache = new Map();
  const local = {
    "./analyticsConsent": consentModule,
    "./errorEvent.mjs": errorModule,
    "../utils/analytics": analyticsModule,
    "../utils/confirmedSignup": signupModule,
  };
  function load(factory) {
    if (!cache.has(factory)) {
      const loaded = { exports: {} };
      factory(requireInTab, loaded, loaded.exports, window, localStorage, { env: {} });
      cache.set(factory, loaded.exports);
    }
    return cache.get(factory);
  }
  function requireInTab(id) {
    if (id.startsWith("@swc/helpers")) return require(id);
    if (local[id]) return load(local[id]);
    return modules[id] ?? stub;
  }

  tab.consent = load(consentModule);
  tab.analytics = load(analyticsModule);
  tab.signups = () => events.filter(([name]) => name === "sign_up");

  // Renders the page, then types into the fields with the given ids.
  tab.open = (factory, values = {}, presetState = {}) => {
    const Page = load(factory).default;
    const render = () => {
      stateIndex = 0;
      refIndex = 0;
      return Page();
    };
    render();
    Object.assign(states, presetState);
    for (const [id, value] of Object.entries(values)) {
      find(render(), (n) => n.props.id === id).props.onChange({
        target: { value, checked: value },
      });
    }
    find(render(), (n) => n.props.rules)?.props.onChange(true, []);
    const form = find(render(), (n) => n.type === "form");
    return { submit: () => form.props.onSubmit({ preventDefault() {} }) };
  };
  tab.register = (overrides) =>
    tab.open(
      createPage,
      {
        "first-name": "Jane",
        "last-name": "Doe",
        birthday: "1990-01-01",
        password: "Passw0rd!",
        "repeat-password": "Passw0rd!",
        "terms-check": true,
        ...overrides,
      },
      // Third state slot: the email, normally filled from the signed-in user.
      { 2: "jane@example.com" },
    );
  return tab;
}

const signUp = [["sign_up", { method: "pen_pal" }]];

test("first-time registration emits one sign_up with only the method", async () => {
  const tab = openTab();
  await tab.register().submit();
  assert.ok(tab.server.has("users/me"));
  assert.deepEqual(tab.signups(), signUp);
  assert.deepEqual(tab.routes, ["/welcome/"]);
});

test("an existing account is not overwritten or counted", async () => {
  const existing = { first_name: "Old", created_at: new Date(0) };
  const tab = openTab({ server: new Map([["users/me", existing]]) });
  await tab.register().submit();
  assert.equal(tab.server.get("users/me"), existing);
  assert.deepEqual(tab.signups(), []);
});

test("a normal login emits login and no sign_up", async () => {
  const profile = { user_type: "international_buddy", created_at: new Date(0) };
  const tab = openTab({ server: new Map([["users/me", profile]]) });
  await tab.open(loginPage, { email: "jane@example.com", password: "Passw0rd!" }).submit();
  assert.deepEqual(tab.events.map(([name]) => name), ["login"]);
});

test("an abandoned or invalid form writes and reports nothing", async () => {
  const tab = openTab();
  const form = tab.register({ "terms-check": false }); // filled in, not submitted
  assert.deepEqual(tab.events, []);
  await form.submit();
  assert.equal(tab.server.size, 0);
  assert.deepEqual(tab.signups(), []);
});

test("a failed write or commit reports nothing, and a retry counts once", async () => {
  for (const failure of ["writeError", "commitError"]) {
    const tab = openTab();
    tab[failure] = new Error("permission-denied");
    await tab.register().submit();
    assert.deepEqual(tab.signups(), []);
    assert.deepEqual(tab.routes, []);

    tab[failure] = null;
    await tab.register().submit();
    assert.deepEqual(tab.signups(), signUp);
  }
});

test("a commit whose response is lost is still counted once", async () => {
  const tab = openTab();
  tab.loseResponse = true;
  await tab.register().submit();
  assert.deepEqual(tab.signups(), signUp);
});

test("a double submit in one tab is processed once", async () => {
  const tab = openTab();
  const form = tab.register();
  await Promise.all([form.submit(), form.submit()]);
  await form.submit();
  assert.equal(tab.passwordUpdates, 1);
  assert.deepEqual(tab.signups(), signUp);
});

test("two tabs submitting together produce one sign_up between them", async (t) => {
  t.mock.method(Date, "now", () => 1_000); // same millisecond in both tabs
  let random = 0;
  t.mock.method(Math, "random", () => (random += 0.1));
  const server = new Map();
  const tabs = [openTab({ server }), openTab({ server })];
  await Promise.all(tabs.map((tab) => tab.register().submit()));
  assert.deepEqual(tabs.flatMap((tab) => tab.signups()), signUp);
});

test("declined or unanswered consent never starts analytics", async () => {
  for (const consent of ["denied", null]) {
    const tab = openTab({ consent });
    await tab.register().submit();
    tab.analytics.logButtonEvent("button", "/");
    assert.ok(tab.server.has("users/me"));
    assert.equal(tab.initialized, false);
    assert.deepEqual(tab.events, []);
    // Accepting later must not replay the registration.
    tab.consent.setAnalyticsConsent(true);
    assert.equal(tab.initialized, true);
    assert.deepEqual(tab.events, []);
  }
});

test("accepting enables collection and withdrawing disables it", async () => {
  const tab = openTab({ consent: null });
  tab.consent.setAnalyticsConsent(true);
  assert.equal(tab.enabled, true);
  tab.consent.setAnalyticsConsent(false);
  assert.equal(tab.enabled, false);
  await tab.register().submit();
  assert.deepEqual(tab.events, []);
});

test("a refused storage write cannot leave an earlier acceptance in force", async () => {
  const tab = openTab({
    storage: {
      getItem: (key) => (key === "analyticsConsent" ? "granted" : null),
      setItem(key) {
        if (key === "analyticsConsent") throw new Error("QuotaExceededError");
      },
    },
  });
  tab.consent.setAnalyticsConsent(false);
  await tab.register().submit();
  assert.deepEqual(tab.signups(), []);
});

test("blocked analytics does not break registration", async () => {
  const blocked = () => {
    throw new Error("blocked");
  };
  for (const sdk of [{ getAnalytics: blocked }, { logEvent: blocked }]) {
    const tab = openTab({ sdk });
    await tab.register().submit();
    assert.ok(tab.server.has("users/me"));
    assert.deepEqual(tab.signups(), []);
    assert.deepEqual(tab.routes, ["/welcome/"]);
  }
});
