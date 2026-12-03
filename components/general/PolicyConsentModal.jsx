
"use client";

import { useState, useEffect } from "react";
import Link from "next/link";

export default function PolicyConsentModal({
  onAccept,
  onDecline,
}) {
  const [isSaving, setIsSaving] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState("");

  // Show a recoverable pending state if saving takes too long.
  useEffect(() => {
    if (!isSaving) return;

    const timeout = setTimeout(() => {
      setIsPending(true);
    }, 5000);

    return () => clearTimeout(timeout);
  }, [isSaving]);

  const handleAccept = async () => {
    if (isSaving || isSigningOut) return;

    setIsSaving(true);
    setIsPending(false);
    setError("");

    try {
      await onAccept();
    } catch (err) {
      console.error("Failed to save policy consent:", err);

      setError(
        "We couldn't confirm your acceptance. Please check your internet connection and try again.",
      );
    } finally {
      setIsSaving(false);
      setIsPending(false);
    }
  };

  const handleDecline = async () => {
    if (isSigningOut) return;

    setIsSigningOut(true);
    setError("");

    try {
      await onDecline();
    } catch (err) {
      console.error("Failed to sign out:", err);

      setError(
        "We couldn't sign you out. Please try again.",
      );
    } finally {
      setIsSigningOut(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="policy-consent-title"
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 p-4"
    >
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
        <h2
          id="policy-consent-title"
          className="mb-4 text-xl font-semibold text-gray-900"
        >
          Updated Privacy Policy and Terms
        </h2>

        <p className="mb-4 text-sm leading-6 text-gray-700">
          We&apos;ve updated our Privacy Policy and Terms and Conditions.
        </p>

        <div className="mb-6 flex flex-col gap-2 text-sm">
          <Link
            href="/privacy-policy"
            target="_blank"
            rel="noopener noreferrer"
            className="text-blue-700 underline"
          >
            Read Privacy Policy
          </Link>

          <Link
            href="/terms-conditions"
            target="_blank"
            rel="noopener noreferrer"
            className="text-blue-700 underline"
          >
            Read Terms and Conditions
          </Link>
        </div>

        {isSaving && isPending && (
          <p
            role="status"
            className="mb-4 text-sm text-amber-700"
          >
            Your acceptance has not been confirmed yet.
            Please check your internet connection.
            You can wait for confirmation or sign out.
          </p>
        )}

        {error && (
          <p role="alert" className="mb-4 text-sm text-red-600">
            {error}
          </p>
        )}

        <div className="flex flex-col gap-3">
          <button
            type="button"
            onClick={handleAccept}
            disabled={isSaving || isSigningOut}
            className="rounded-lg bg-green-700 px-4 py-3 text-sm font-semibold text-white disabled:opacity-50"
          >
            {isSaving
              ? isPending
                ? "Waiting for Confirmation..."
                : "Saving..."
              : "Accept and Proceed to the App"}
          </button>

          <button
            type="button"
            onClick={handleDecline}
            disabled={isSigningOut}
            className="rounded-lg border border-gray-300 px-4 py-3 text-sm font-semibold text-gray-800 disabled:opacity-50"
          >
            {isSigningOut
              ? "Signing Out..."
              : isSaving
                ? "Sign Out"
                : "Decline and Sign Out"}
          </button>
        </div>
      </div>
    </div>
  );
}
