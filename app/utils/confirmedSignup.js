// Firestore may run the transaction callback again on contention. Only the
// caller that actually created the profile should report a registration.
export async function saveBuddyProfile(run, ref, profile, report) {
  if (profile.user_type !== "international_buddy") {
    throw new Error("Expected an international buddy profile");
  }
  // Unique to this submission. getRandomValues, unlike randomUUID, also works
  // over plain HTTP.
  const attemptId = Array.from(
    crypto.getRandomValues(new Uint32Array(4)),
    (part) => part.toString(16).padStart(8, "0"),
  ).join("");
  const created = await run(async (transaction) => {
    const previous = await transaction.get(ref);
    if (previous.exists()) {
      // Firestore also retries when a commit succeeded but its response was
      // lost. In that case the profile found here is the one we just wrote.
      return previous.data().signup_attempt_id === attemptId;
    }
    transaction.set(ref, { ...profile, signup_attempt_id: attemptId });
    return true;
  });

  if (created) {
    try {
      // Do not forward profile fields, contact information or the Firebase ID.
      await report("sign_up", { method: "pen_pal" });
    } catch {
      // The write already committed. Analytics must never make the form retry.
    }
  }
  return created;
}
