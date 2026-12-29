// Firestore may run the transaction callback again on contention. Only the
// caller that actually created the profile should report a registration.
export async function saveBuddyProfile(run, ref, profile, report) {
  if (profile.user_type !== "international_buddy") {
    throw new Error("Expected an international buddy profile");
  }
  const created = await run(async (transaction) => {
    const previous = await transaction.get(ref);
    if (previous.exists()) return false;
    transaction.set(ref, profile);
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
