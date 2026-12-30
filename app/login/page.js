"use client";

import { useState } from "react";
import { signInWithEmailAndPassword } from "firebase/auth";
import { db, auth } from "../firebaseConfig";
import { doc, getDoc } from "firebase/firestore";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { signedInPath, withConversation } from "../utils/conversationNavigation";

import Button from "../../components/general/Button";
import Input from "../../components/general/Input";
import { PageContainer } from "../../components/general/PageContainer";
import { PageHeader } from "../../components/general/PageHeader";
import LoadingSpinner from "../../components/loading/LoadingSpinner";
import { usePageAnalytics } from "../useAnalytics";
import { useEffect, useRef } from "react";
import { logInEvent, logError } from "../utils/analytics";
import { initializeNotifications } from "../utils/notification";
import { useCachedUserLogins } from "../contexts/CachedUserLoginContext";
import { PageBackground } from "../../components/general/PageBackground";
import { refreshCachedUserPhoto } from "../utils/refreshCachedUserPhoto";
export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [isNavigating, setIsNavigating] = useState(false);

  const router = useRouter();
  const searchParams = useSearchParams();
  const conversationId = searchParams.get("conversation");
  const forceLogin = Boolean(searchParams.get("force"));
  const {
    hydrated,
    addCachedUserLogin,
    updateCachedUserLogin,
    cachedUserLogins,
    clearAllCachedUserLogins,
  } = useCachedUserLogins();
  const hasRedirected = useRef(false);

  const handleInputFocus = (event) => {
    const input = event.currentTarget;

    window.setTimeout(() => {
      if (document.activeElement === input) {
        input.scrollIntoView({
          behavior: "smooth",
          block: "center",
        });
      }
    }, 300);
  };

  usePageAnalytics(`/login`);

  // Adding an account after successful login must not reopen the chooser.
  useEffect(() => {
    if (!hydrated || hasRedirected.current || forceLogin) return;
    if (cachedUserLogins?.length > 0) {
      hasRedirected.current = true;
      router.replace(withConversation("/choose-account", conversationId));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, forceLogin, conversationId]);

  const startNavigationSpinner = () => {
    window.dispatchEvent(new Event("app:navigation-start"));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      if (!email) throw new Error("Please enter your email.");
      if (!password) throw new Error("Please enter your password.");

      const userCredential = await signInWithEmailAndPassword(
        auth,
        email,
        password,
      );

      const uid = userCredential.user.uid;
      const userRef = doc(db, "users", uid);
      const userSnap = await getDoc(userRef);
      const data = userSnap.data();

      setIsNavigating(true);
      startNavigationSpinner();

      if (userSnap.exists()) {
        addCachedUserLogin({
          id: uid,
          email,
          name: `${data.first_name ?? ""} ${data.last_name ?? ""}`.trim(),
          photo_uri: data?.photo_uri ?? "",
        });

        await refreshCachedUserPhoto(uid, updateCachedUserLogin);

        await initializeNotifications().catch((err) => {
          logError(err, {description: "Notification setup failed during login."});
        });

        logInEvent("success", data.user_type);

        router.push(signedInPath(data.user_type, conversationId));
      } else {

        logInEvent("success", "new_user");

        router.replace("/create-acc");
      }
    } catch (err) {

      setLoading(false);
      setIsNavigating(false);

      logError(err, {description: "Error logging in: "});

      switch (err.code) {
        case "auth/user-not-found":
          setError("No user found with this email.");
          break;
        case "auth/wrong-password":
          setError("Wrong password.");
          break;
        case "auth/too-many-requests":
          setError("Too many attempts. Try again later.");
          break;
        default: {
          if (!err.code) setError(err.message);
          else setError("Failed to log in.");
        }
      }
    }
  };

  const handleInputChange = () => {
    setError("");
  };

  const handleForgotPassword = () => {
    startNavigationSpinner();
    clearAllCachedUserLogins();
    router.push(withConversation("/reset-password", conversationId));
  };

  if (loading || isNavigating) {
    return (
      <PageBackground>
        <PageContainer maxWidth="md" padding="p-8">
          <LoadingSpinner />
        </PageContainer>
      </PageBackground>
    );
  }

  return (
    <PageBackground>
      <PageContainer maxWidth="md" padding="p-8" className="!overflow-y-auto">
        <PageHeader title="Login" backHref="/" />

        <form className="mt-8 space-y-6" onSubmit={handleSubmit} suppressHydrationWarning>
          <Input
            suppressHydrationWarning
            type="email"
            onFocus={handleInputFocus}
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              handleInputChange();
            }}
            placeholder="Ex. user@gmail.com"
            id="email"
            name="email"
            label="Email"
            error={error && error.toLowerCase().includes("email") ? error : ""}
          />

          <Input
            suppressHydrationWarning
            type="password"
            onFocus={handleInputFocus}
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              handleInputChange();
            }}
            placeholder="******"
            id="password"
            name="password"
            label="Password"
            error={
              error && error.toLowerCase().includes("password") ? error : ""
            }
          />

          <div className="block text-md text-center">
            <button
              type="button"
              onClick={handleForgotPassword}
              className="text-sm text-gray-500 hover:text-gray-700 underline"
            >
              Forget saved logins
            </button>
          </div>

          {error &&
            !error.toLowerCase().includes("email") &&
            !error.toLowerCase().includes("password") && (
              <p className="text-red-500 text-sm text-center">{error}</p>
            )}

          <div className="flex justify-center pt-2">
            <Button
              btnType="submit"
              btnText="Log in"
              color="green"
              disabled={loading}
            />
          </div>
        </form>
      </PageContainer>
    </PageBackground>
  );
}
