import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// Before hydration the browser handles Enter itself. A missing method puts
// named fields, including passwords, into the URL even with an onSubmit handler.
for (const page of ["login", "create-acc", "choose-account", "change-password", "create-child-profile"]) {
  test(`/${page} keeps passwords out of native form URLs`, async () => {
    const source = await readFile(new URL(`../app/${page}/page.js`, import.meta.url), "utf8");
    const forms = [...source.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/g)];
    const passwordForms = forms.filter(([, , body]) => /\btype=["']password["']/.test(body));
    assert.ok(passwordForms.length, "Expected a password form");
    for (const [, attributes] of passwordForms) {
      assert.match(attributes, /\bmethod=["']post["']/i);
    }
  });
}
