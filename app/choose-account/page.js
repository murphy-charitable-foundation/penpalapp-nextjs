//choose-account/page.js

"use client";

import { useEffect, useState, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { getReturnTo, signedInPath, withReturnTo } from "../utils/authNavigation";
import { signInWithEmailAndPassword } from "firebase/auth";
import { db, auth } from "../firebaseConfig";
import { doc, getDoc } from "firebase/firestore";
import { EllipsisVertical, Share } from "lucide-react";
import { FaAndroid, FaApple } from "react-icons/fa";
import ProfileImage from "../../components/general/ProfileImage";
import Button from "../../components/general/Button";
import Input from "../../components/general/Input";
import Dialog from "../../components/general/Dialog";
import { PageBackground } from "../../components/general/PageBackground";
import { PageContainer } from "../../components/general/PageContainer";
import { PageHeader } from "../../components/general/PageHeader";
import { useCachedUserLogins } from "../contexts/CachedUserLoginContext";
import LoadingSpinner from "../../components/loading/LoadingSpinner";
import { initializeNotifications } from '../utils/notification'
import { refreshCachedUserPhoto } from "../utils/refreshCachedUserPhoto";
import { usePageAnalytics } from "../useAnalytics";
import { logInEvent, logError } from "../utils/analytics";

export default function ChooseAccountPage() {
  const [isLoading, setIsLoading] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState("");
  const [selectedUser, setSelectedUser] = useState(null);
  const [passwordInput, setPasswordInput] = useState("");
  const [guide, setGuide] = useState(null);
  const guideTriggerRef = useRef(null);

  const router = useRouter();
  const returnTo = getReturnTo(useSearchParams());

  const {
    cachedUserLogins,
    hydrated,
    removeCachedUserLogin,
    updateCachedUserLogin,
  } = useCachedUserLogins();

  const hasRedirected = useRef(false);
  const users = cachedUserLogins ?? [];

  usePageAnalytics("/choose-account");

  useEffect(() => {
    const browser = window.matchMedia?.("(display-mode: browser)");
    if (!browser) return;

    // iPads requesting desktop sites can identify themselves as Macintosh.
    const isApple = /\b(iPhone|iPad|iPod|Macintosh)\b/i.test(navigator.userAgent);
    const updateGuide = () => {
      const inBrowser = browser.matches && !navigator.standalone;
      setGuide(inBrowser ? { isApple, open: false } : null);
    };
    updateGuide();
    browser.addEventListener?.("change", updateGuide);
    return () => browser.removeEventListener?.("change", updateGuide);
  }, []);

  const setGuideOpen = (open) => {
    setGuide((current) => current && { ...current, open });
  };

  useEffect(() => {
    if (!hydrated) return;

    if (users.length === 0) {
      if (hasRedirected.current) return;
      hasRedirected.current = true;
      router.replace(withReturnTo("/login", returnTo));
    }
  }, [hydrated, users.length, router, returnTo]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!selectedUser?.email || !passwordInput.trim()) return;

    setError("");
    setSigningIn(true);

    try {
      const userCredential =await signInWithEmailAndPassword(auth, selectedUser.email, passwordInput);
      setSelectedUser(null);
      setPasswordInput("");
      setIsLoading(true);

      const uid = userCredential.user.uid;
      const userRef = doc(db, "users", uid);
      const userSnap = await getDoc(userRef);
      if (userSnap.exists()) {
        await refreshCachedUserPhoto(uid, updateCachedUserLogin);

        await initializeNotifications().catch((err) => {
          logError(err, { description: "Notification setup failed" });
        });

        logInEvent("success", userSnap.data().user_type);

        router.replace(signedInPath(userSnap.data().user_type, returnTo));
      } else {

        logInEvent("success", "new_user");

        router.push("/create-acc");
      }
    } catch (err) {
      setIsLoading(false);
      logError(err, { description: "Error signing in" });

      if (
        err.code === "auth/wrong-password" ||
        err.code === "auth/invalid-credential"
      ) {
        setError("Incorrect password. Please try again.");
      } else if (err.code === "auth/too-many-requests") {
        setError("Too many attempts. Try again later.");
      } else {
        setError("Could not sign in. Please try again.");
      }

      setPasswordInput("");
    } finally {
      setSigningIn(false);
    }
  };

  const openModal = (user, dialogType = "signIn") => {
    setSelectedUser({ ...user, dialogType });
    setPasswordInput("");
    setError("");
  };

  const closeModal = () => {
    setSelectedUser(null);
    setPasswordInput("");
    setError("");
  };

  const handleDeleteUser = (id) => {
    removeCachedUserLogin(id);
  };

  if (!hydrated || !users.length || isLoading) return <LoadingSpinner />;

  const modalContent =
    selectedUser?.dialogType === "signIn" ? (
      <div className="space-y-4">
        <div className="flex justify-center">
          <div className="h-20 w-20 rounded-full overflow-hidden bg-gray-100">
            <ProfileImage
              photo_uri={selectedUser?.photo_uri || ""}
              name={selectedUser?.name}
              size={20}
            />
          </div>
        </div>

        <p className="text-sm text-gray-600 text-center">
          Enter your password to continue
        </p>

        <form method="post" onSubmit={handleSubmit} className="space-y-4">
          <Input
            type="password"
            value={passwordInput}
            onChange={(e) => setPasswordInput(e.target.value)}
            placeholder="******"
            id="password"
            name="password"
            label="Password"
            error={error || undefined}
            required
          />

          <div className="flex justify-center">
            <Button
              color="green"
              btnText={signingIn ? "Signing in…" : "Sign in"}
              btnType="submit"
              disabled={signingIn}
            />
          </div>
        </form>
      </div>
    ) : null;

  return (
    <PageBackground>
      <PageContainer className="!overflow-y-auto" inert={!!selectedUser || guide?.open}>
        <PageHeader
          title="Choose Account"
          subtitle="Select a profile to sign in"
          showBorder={false}
          backHref="/"
        />

        <div className="grid grid-cols-2 gap-4 px-6 mt-3">
          {users.map((user) => (
            <div key={user.id} className="relative">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  openModal(user, "delete");
                }}
                className="absolute top-2 right-2 w-6 h-6 flex items-center justify-center rounded-full bg-white shadow text-gray-400 hover:text-red-500"
              >
                ✕
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  openModal(user, "signIn")
                }}
                className="bg-white rounded-lg p-4 shadow-md border border-gray-200 flex flex-col items-center hover:shadow-lg transition focus:outline-none focus:ring-2 focus:ring-dark-green focus:ring-offset-2 w-full"
              >
                    <div className="h-20 w-20 rounded-full overflow-hidden bg-gray-100">
                      <ProfileImage
                        photo_uri={user.photo_uri || ""}
                        name={user.name}
                        size={20}
                      />
                    </div>

                <p className="mt-3 font-semibold text-gray-900 text-sm text-center line-clamp-2">
                  {user.name}
                </p>

                <span className="text-xs text-gray-500 mt-1">
                  Tap to sign in
                </span>
              </button>
            </div>
          ))}

          <button
            type="button"
            onClick={() => router.push(withReturnTo("/login?force=1", returnTo))}
            className="bg-white rounded-lg p-4 shadow-md border border-gray-200 flex flex-col items-center hover:shadow-lg transition focus:outline-none focus:ring-2 focus:ring-dark-green focus:ring-offset-2 w-full"
          >
            <div className="h-20 w-20 rounded-full border-2 border-dashed border-gray-300 bg-gray-50 flex items-center justify-center">
              <span className="text-6xl font-light text-gray-400 leading-none -mt-1">
                +
              </span>
            </div>

            <p className="mt-3 font-semibold text-gray-900 text-sm text-center line-clamp-2">
              Add a different profile
            </p>

            <span className="text-xs text-gray-500 mt-1">
              Tap to add
            </span>
          </button>
        </div>

        <div className="mt-8 flex flex-col items-center gap-3 px-6 pb-6 text-center">
          <button
            type="button"
            onClick={() => router.push(withReturnTo("/reset-password", returnTo))}
            className="text-sm text-blue-600 hover:text-blue-500 underline"
          >
            Forgot password?
          </button>
          {guide && (
            <button
              ref={guideTriggerRef}
              type="button"
              aria-haspopup="dialog"
              onClick={() => setGuideOpen(true)}
              className="text-sm text-blue-600 hover:text-blue-500 underline"
            >
              Add Pen Pal to your Home Screen
            </button>
          )}
        </div>
      </PageContainer>

      {guide?.open && (
        <HomeScreenGuide
          isApple={guide.isApple}
          triggerRef={guideTriggerRef}
          onClose={() => setGuideOpen(false)}
        />
      )}

      <Dialog
        isOpen={!!selectedUser}
        onClose={closeModal}
        title={
          selectedUser?.dialogType === "delete"
            ? "Remove profile?"
            : selectedUser?.name ?? ""
        }
        content={
          selectedUser?.dialogType === "delete" ? (
            <div className="space-y-4 text-center">
              <p className="text-sm text-gray-600">
                {`Are you sure you want to remove the profile of ${
                  selectedUser?.name ?? ""
                }?`}
              </p>

              <div className="flex justify-center gap-3">
                <Button
                  color="gray"
                  btnText="Cancel"
                  onClick={closeModal}
                />

                <Button
                  color="red"
                  btnText="Remove"
                  onClick={() => {
                    handleDeleteUser(selectedUser.id);
                    closeModal();
                  }}
                />
              </div>
            </div>
          ) : (
            modalContent
          )
        }
        width="default"
      />
    </PageBackground>
  );
}

function HomeScreenGuide({ isApple, onClose, triggerRef }) {
  const headingRef = useRef(null);

  useEffect(() => {
    const trigger = triggerRef.current;
    headingRef.current?.focus({ preventScroll: true });
    return () => trigger?.focus({ preventScroll: true });
  }, [triggerRef]);

  return (
    <Dialog
      isOpen
      onClose={onClose}
      title="Add Pen Pal to your Home Screen"
      width="large"
      containerClassName="mx-4 max-h-[90dvh] overflow-y-auto overscroll-contain"
      titleClassName="text-balance"
      content={
        <div className="text-left text-gray-700">
          <h3
            ref={headingRef}
            tabIndex={-1}
            className="mb-3 flex items-center gap-2 font-semibold text-gray-800 outline-none"
          >
            {isApple ? (
              <><FaApple size={20} aria-hidden="true" /> iPhone or iPad</>
            ) : (
              <><FaAndroid size={20} className="text-primary" aria-hidden="true" /> Android</>
            )}
          </h3>
          <ol className="list-decimal space-y-2 pl-6 text-sm leading-relaxed marker:font-semibold marker:text-secondary">
            <li>
              In <strong>{isApple ? "Safari" : "Chrome"}</strong>, open{" "}
              <span className="break-words">penpal.murphycharity.org</span>.
            </li>
            {isApple ? (
              <>
                <li>
                  Tap <strong>Share</strong>{" "}
                  <Share size={16} className="inline align-text-bottom" aria-hidden="true" />{" "}
                  in the toolbar or Safari menu.
                </li>
                <li>
                  Scroll down and tap <strong>Add to Home Screen</strong>. If it’s missing,
                  tap <strong>Edit Actions</strong> to add it.
                </li>
                <li>
                  Turn on <strong>Open as Web App</strong> if shown, then tap <strong>Add</strong>.
                </li>
              </>
            ) : (
              <>
                <li>
                  Tap <strong>More</strong>{" "}
                  <EllipsisVertical size={16} className="inline align-text-bottom" aria-hidden="true" />{" "}
                  beside the address bar.
                </li>
                <li>
                  Choose <strong>Install and create shortcut</strong> or <strong>Add to Home screen</strong>.
                </li>
                <li>
                  Tap <strong>Install</strong> to open Pen Pal as an app. If you only see{" "}
                  <strong>Create shortcut</strong>, tap it, then <strong>Add</strong>.
                  This shortcut may open in Chrome.
                </li>
              </>
            )}
          </ol>
        </div>
      }
    />
  );
}
