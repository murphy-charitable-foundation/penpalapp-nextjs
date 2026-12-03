export const POLICY_VERSIONS = {
  privacyPolicy: "1.0",
  termsOfService: "1.0",
};

// Compare numeric policy versions without allowing downgrades.
export function comparePolicyVersions(first, second) {
  const a = (first || "0").split(".").map(Number);
  const b = (second || "0").split(".").map(Number);

  const length = Math.max(a.length, b.length);

  for (let i = 0; i < length; i++) {
    const difference = (a[i] || 0) - (b[i] || 0);

    if (difference !== 0) {
      return difference;
    }
  }

  return 0;
}

// Determine which policy versions need to be updated.
export function getPolicyConsentUpdate(existingConsent = {}, currentVersions = POLICY_VERSIONS) {
  const updatePrivacy =
    comparePolicyVersions(
      existingConsent.privacyPolicyVersion,
      currentVersions.privacyPolicy,
    ) < 0;

  const updateTerms =
    comparePolicyVersions(
      existingConsent.termsOfServiceVersion,
      currentVersions.termsOfService,
    ) < 0;

  if (!updatePrivacy && !updateTerms) {
    return null;
  }

  return {
    ...existingConsent,
    privacyPolicyVersion: updatePrivacy
      ? currentVersions.privacyPolicy
      : existingConsent.privacyPolicyVersion,
    termsOfServiceVersion: updateTerms
      ? currentVersions.termsOfService
      : existingConsent.termsOfServiceVersion,
  };
}