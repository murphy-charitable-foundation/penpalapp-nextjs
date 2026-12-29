"use client";

import { useSyncExternalStore } from "react";
import Link from "next/link";
import {
  getAnalyticsConsent,
  setAnalyticsConsent,
  subscribeAnalyticsConsent,
} from "../app/utils/analyticsConsent";

// "loading" on the server so the banner does not flash for people who already chose.
const useAnalyticsConsent = () =>
  useSyncExternalStore(
    subscribeAnalyticsConsent,
    getAnalyticsConsent,
    () => "loading",
  );

function ChoiceButtons() {
  const className =
    "rounded-full border border-gray-900 px-5 py-2 text-sm font-bold text-gray-900 hover:bg-gray-100";
  return (
    <div className="flex gap-3">
      <button type="button" className={className} onClick={() => setAnalyticsConsent(false)}>
        Decline
      </button>
      <button type="button" className={className} onClick={() => setAnalyticsConsent(true)}>
        Accept
      </button>
    </div>
  );
}

export function AnalyticsConsentBanner() {
  if (useAnalyticsConsent()) return null;

  return (
    <section
      aria-label="Analytics consent"
      className="fixed inset-x-0 bottom-0 z-[100] flex flex-col items-center gap-3 border-t border-gray-300 bg-white p-4 text-center text-sm text-gray-900 shadow-lg"
    >
      <p>
        May we collect analytics to improve the app? See our{" "}
        <Link href="/privacy-policy" className="underline">
          privacy policy
        </Link>
        .
      </p>
      <ChoiceButtons />
    </section>
  );
}

export function AnalyticsConsentSettings() {
  const consent = useAnalyticsConsent();
  return (
    <div className="space-y-2">
      <p>
        Analytics in this browser:{" "}
        <strong>{consent === "granted" ? "accepted" : "declined"}</strong>
      </p>
      <ChoiceButtons />
    </div>
  );
}
