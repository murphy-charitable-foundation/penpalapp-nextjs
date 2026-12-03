
import test from "node:test";
import assert from "node:assert/strict";
import {
  comparePolicyVersions,
  getPolicyConsentUpdate,
} from "../app/utils/policyVersions.js";

test("first-time consent saves both policy versions", () => {
  const result = getPolicyConsentUpdate({}, {
    privacyPolicy: "1.0",
    termsOfService: "1.0",
  });

  assert.deepEqual(result, {
    privacyPolicyVersion: "1.0",
    termsOfServiceVersion: "1.0",
  });
});

test("newer policy versions replace older accepted versions", () => {
  const result = getPolicyConsentUpdate({
    privacyPolicyVersion: "1.0",
    termsOfServiceVersion: "1.0",
  }, {
    privacyPolicy: "2.0",
    termsOfService: "2.0",
  });

  assert.deepEqual(result, {
    privacyPolicyVersion: "2.0",
    termsOfServiceVersion: "2.0",
  });
});

test("stale tab cannot downgrade newer accepted policy versions", () => {
  const result = getPolicyConsentUpdate({
    privacyPolicyVersion: "2.0",
    termsOfServiceVersion: "2.0",
  }, {
    privacyPolicy: "1.0",
    termsOfService: "1.0",
  });

  assert.equal(result, null);
});

test("accepting the same versions does not rewrite consent", () => {
  const result = getPolicyConsentUpdate({
    privacyPolicyVersion: "1.0",
    termsOfServiceVersion: "1.0",
  }, {
    privacyPolicy: "1.0",
    termsOfService: "1.0",
  });

  assert.equal(result, null);
});

test("newer privacy policy is preserved when terms are updated", () => {
  const result = getPolicyConsentUpdate({
    privacyPolicyVersion: "3.0",
    termsOfServiceVersion: "1.0",
  }, {
    privacyPolicy: "2.0",
    termsOfService: "2.0",
  });

  assert.deepEqual(result, {
    privacyPolicyVersion: "3.0",
    termsOfServiceVersion: "2.0",
  });
});

test("newer terms are preserved when privacy policy is updated", () => {
  const result = getPolicyConsentUpdate({
    privacyPolicyVersion: "1.0",
    termsOfServiceVersion: "3.0",
  }, {
    privacyPolicy: "2.0",
    termsOfService: "2.0",
  });

  assert.deepEqual(result, {
    privacyPolicyVersion: "2.0",
    termsOfServiceVersion: "3.0",
  });
});

test("policy versions are compared numerically", () => {
  assert(comparePolicyVersions("1.10", "1.9") > 0);
  assert(comparePolicyVersions("1.9", "1.10") < 0);
  assert.equal(comparePolicyVersions("1.0", "1.0"), 0);
  assert(comparePolicyVersions(undefined, "1.0") < 0);
});
