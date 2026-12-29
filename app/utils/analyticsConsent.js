const STORAGE_KEY = "analyticsConsent";
const listeners = new Set();
// Holds the choice for this page only when the browser refuses to store it.
let unsavedChoice = null;

// Returns "granted", "denied" or null (not chosen yet).
export function getAnalyticsConsent() {
  if (unsavedChoice) return unsavedChoice;
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export const hasAnalyticsConsent = () => getAnalyticsConsent() === "granted";

export function setAnalyticsConsent(granted) {
  const choice = granted ? "granted" : "denied";
  try {
    window.localStorage.setItem(STORAGE_KEY, choice);
    unsavedChoice = null;
  } catch {
    unsavedChoice = choice;
  }
  listeners.forEach((listener) => listener());
}

// Also notifies about choices made in other tabs.
export function subscribeAnalyticsConsent(listener) {
  const onStorage = (event) => {
    if (event.key === STORAGE_KEY || event.key === null) listener();
  };
  listeners.add(listener);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}
