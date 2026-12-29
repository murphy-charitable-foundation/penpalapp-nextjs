"use client";

import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import {
  collection,
  doc,
  getDocs,
  query,
  runTransaction,
  Timestamp,
  where,
} from "firebase/firestore";
import { auth, db } from "../firebaseConfig";
import Link from "next/link";
import Image from "next/image";
import { updatePassword, signOut } from "firebase/auth";
import PasswordChecklist from "react-password-checklist";
import Input from "../../components/general/Input";
import Button from "../../components/general/Button";
import { PageBackground } from "../../components/general/PageBackground";
import { PageContainer } from "../../components/general/PageContainer";
import Dialog from "../../components/general/Dialog";
import { onAuthStateChanged } from "firebase/auth";
import InfoDisplay from "../../components/general/profile/InfoDisplay";
import { PageHeader } from "../../components/general/PageHeader";
import { saveBuddyProfile } from "../utils/confirmedSignup";
import { logButtonEvent, logError, logSignupEvent } from "../utils/analytics";
import { usePageAnalytics } from "../useAnalytics";
import { useUser } from "../../contexts/UserContext";

export default function CreateAccount() {
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [birthday, setBirthday] = useState("");
  const [password, setPassword] = useState("");
  const [repeatPassword, setRepeatPassword] = useState("");
  const [showPasswordChecklist, setShowPasswordChecklist] = useState(false);
  const [errors, setErrors] = useState({});
  const [isValidPassword, setisValidPassword] = useState(false);
  const [termsCheck, setTermsCheck] = useState(false);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [dialogMessage, setDialogMessage] = useState("");
  const [dialogTitle, setDialogTitle] = useState("");
  const router = useRouter();

  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false); // Track if there are unsaved changes
  const [showLeaveDialog, setShowLeaveDialog] = useState(false);
  const pendingNavRef = useRef(null);
  const submittingRef = useRef(false);

  const { user, userDocRef } = useUser();

  usePageAnalytics("/create-acc");

  // Pre-populate email from auth.currentUser

  useEffect(() => {
    const getEmail = onAuthStateChanged(auth, async (user) => {
      if (user?.email) {
        setEmail(user.email);
      }
    });
    return () => getEmail();
  }, []);

  useEffect(() => {
    const handleBeforeUnload = (e) => {
      if (!hasUnsavedChanges) return;
      e.preventDefault();
      e.returnValue = "";
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [hasUnsavedChanges]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submittingRef.current) return;
    submittingRef.current = true;
    let saved = false;
    // Custom validation
    const newErrors = {};
    if (!firstName.trim() && !lastName.trim()) {
      newErrors.firstName = "Name is required";
      newErrors.lastName = "Name is required";
    }

    if (!email.trim()) {
      newErrors.email = "Email is required";
    } else if (!/\S+@\S+\.\S+/.test(email)) {
      newErrors.email = "Invalid email format";
    }

    if (!isValidPassword) {
      newErrors.isValidPassword = "Not a valid password.";
    }
    if (password !== repeatPassword) {
      newErrors.repeatPassword = "Passwords do not match.";
    }
    if (!termsCheck) {
      newErrors.termsCheck = "You must agree to the terms and privacy policy.";
    }

    try {
      if (Object.keys(newErrors).length > 0) {
        setErrors(newErrors);
        throw new Error("Form validation error(s)");
      }

      //console.log(`user is :${user}`);
      const uid = user.uid;
      try {
        await updatePassword(user, password);
      } catch (error) {
        if (error.code == "auth/requires-recent-login") {
          logError(error, {description: "Account creation timed out"});
          setIsDialogOpen(true);
          setDialogTitle("Oops!");
          setDialogMessage(
            "Account creation timed out. Please try logging in again.",
          );
          await signOut(auth);
          router.push("/login");
          return;
        } else {
          logError(error, {description: "Error changing password: "});
          throw error;
        }
      }

      // Find any existing users who already have this user in their connected_penpals list
      const matchingUsersSnap = await getDocs(
        query(
          collection(db, "users"),
          where("connected_penpals", "array-contains", userDocRef),
        ),
      );
      const connectedPenpals = matchingUsersSnap.docs.map((userDoc) =>
        doc(db, "users", userDoc.id),
      );

      // The random microseconds tell this submission's write apart from another
      // made in the same millisecond (see saveBuddyProfile).
      const now = Date.now();
      const createdAt = new Timestamp(
        Math.floor(now / 1000),
        (now % 1000) * 1e6 + Math.floor(Math.random() * 1000) * 1000,
      );

      await saveBuddyProfile(
        (save) => runTransaction(db, save),
        doc(db, "users", uid),
        {
          created_at: createdAt,
          first_name: firstName,
          last_name: lastName,
          birthday,
          connected_penpals: connectedPenpals,
          connected_penpals_count: connectedPenpals.length,
          user_type: "international_buddy",
        },
        logSignupEvent,
      );
      saved = true;

      localStorage.setItem("userFirstName", firstName);
      logButtonEvent("Create Account Button Clicked!", "/create-acc");

      // Redirect to profile page or any other page as needed
      setHasUnsavedChanges(false);
      router.push("/welcome/");
    } catch (error) {
      logError(error, {
        description: "Error creating account:",
      });
      setIsDialogOpen(true);
      setDialogTitle("Oops!");
      setDialogMessage("Error: " + error.message);
    } finally {
      // Stay locked after a save so a late click cannot submit while navigating.
      submittingRef.current = saved;
    }
  };

  const attemptNavigateWithGuard = (navigate) => {
    if (!hasUnsavedChanges) {
      navigate();
      return;
    }

    pendingNavRef.current = navigate;
    setShowLeaveDialog(true);
  };

  return (
    <PageBackground className="bg-gray-100 h-screen overflow-hidden flex flex-col">
      {/* ===== DIALOG ===== */}
      <Dialog
        isOpen={isDialogOpen}
        onClose={() => setIsDialogOpen(false)}
        title={dialogTitle}
        content={dialogMessage}
      />

      <Dialog
        isOpen={showLeaveDialog}
        onClose={() => {
          setShowLeaveDialog(false);
          pendingNavRef.current = null;
        }}
        variant="confirmation"
        title="Unsaved changes"
        content={
          <p className="text-base leading-relaxed">
            You have unsaved changes. Are you sure you want to leave this page?
          </p>
        }
        buttons={[
          {
            text: "Cancel",
            variant: "secondary",
            onClick: () => {
              setShowLeaveDialog(false);
              pendingNavRef.current = null;
            },
          },
          {
            text: "Leave",
            variant: "primary",
            onClick: () => {
              setShowLeaveDialog(false);
              pendingNavRef.current?.();
              pendingNavRef.current = null;
            },
          },
        ]}
      />

      <div className="flex-1 min-h-0 flex justify-center py-2">
        <PageContainer
          width="compactXS"
          padding="none"
          center={false}
          className="min-h-[100dvh] flex flex-col bg-white rounded-2xl shadow-lg overflow-hidden"
        >
          {/* ===== HEADER ===== */}
          <PageHeader
            title="Create account"
            image={false}
            onBack={() => attemptNavigateWithGuard(() => router.push("/login"))}
          />
          {/* ===== SINGLE SCROLLER ===== */}
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-6 pb-6 pt-4">
            {/* Logo */}
            <div className="flex justify-center mb-6">
              <Image
                src="/murphylogo.png"
                alt="Your Logo"
                width={150}
                height={150}
                loading="eager"
              />
            </div>

            <form
              method="post"
              className="space-y-6"
              onSubmit={handleSubmit}
              onChange={() => setHasUnsavedChanges(true)}
            >
              <div className="flex gap-4">
                <div className="w-1/2">
                  <Input
                    label="First name"
                    id="first-name"
                    placeholder="Ex: Jane"
                    type="text"
                    value={firstName}
                    onChange={(e) => {
                      setFirstName(e.target.value);
                    }}
                    error={errors.firstName || ""}
                  />
                </div>
                <div className="w-1/2">
                  <Input
                    label="Last Name"
                    id="last-name"
                    placeholder="Ex: Doe"
                    type="text"
                    value={lastName}
                    onChange={(e) => {
                      setLastName(e.target.value);
                    }}
                    error={errors.lastName || ""}
                  />
                </div>
              </div>

              <Input
                id="birthday"
                type="date"
                label="Birthday"
                value={birthday}
                onChange={(e) => {
                  setBirthday(e.target.value);
                  setHasUnsavedChanges(true);
                }}
              />

              <InfoDisplay title="Email" info={email} />

              <Input
                id="password"
                name="password"
                type="password"
                label="New Password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setShowPasswordChecklist(e.target.value.length > 0);
                }}
                error={errors.isValidPassword || ""}
              />

              {showPasswordChecklist && (
                <PasswordChecklist
                  rules={[
                    "minLength",
                    "specialChar",
                    "number",
                    "capital",
                    "match",
                  ]}
                  minLength={8}
                  value={password}
                  valueAgain={repeatPassword}
                  onChange={(isValid, failedRules) => {
                    setisValidPassword(isValid);
                    if (
                      failedRules.length === 1 &&
                      failedRules.includes("match")
                    ) {
                      setisValidPassword(true);
                    }
                  }}
                  className="text-sm"
                />
              )}

              <Input
                id="repeat-password"
                name="repeatPassword"
                type="password"
                label="Repeat Password"
                value={repeatPassword}
                onChange={(e) => {
                  setRepeatPassword(e.target.value);
                }}
                error={errors.repeatPassword || ""}
              />

              <div>
                <div className="flex items-start gap-2">
                  <input
                    id="terms-check"
                    name="terms-check"
                    type="checkbox"
                    checked={termsCheck}
                    onChange={(e) => setTermsCheck(e.target.checked)}
                    className="mt-1 ml-2 h-4 w-4 flex-none appearance-auto accent-green-600"
                  />

                  <label
                    htmlFor="terms-check"
                    className="text-sm text-gray-900"
                  >
                    See the{" "}
                    <Link href="/terms-conditions" className="underline">
                      terms and conditions
                    </Link>{" "}
                    and{" "}
                    <Link href="/privacy-policy" className="underline">
                      privacy policy
                    </Link>
                  </label>
                </div>

                {errors.termsCheck && (
                  <p className="mt-1 text-sm text-red-500">
                    {errors.termsCheck}
                  </p>
                )}
              </div>

              <div className="pt-4 flex flex-col justify-center items-center gap-2">
                <Button
                  btnType="submit"
                  btnText="Create Account"
                  color="green"
                  disabled={!user}
                />
                <Button
                  btnType="button"
                  btnText="Log Out"
                  color="grayBlue"
                  onClick={async () => {
                    await signOut(auth);
                    router.push("/");
                  }}
                />
              </div>
            </form>
          </div>
        </PageContainer>
      </div>
    </PageBackground>
  );
}
