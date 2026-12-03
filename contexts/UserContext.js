"use client";

import { createContext, useContext, useState, useEffect } from "react";
import { onAuthStateChanged, signOut } from "firebase/auth";
import {
  doc,
  getDoc,
  getDocFromServer,
  runTransaction,
  serverTimestamp,
} from "firebase/firestore";
import { useRouter, usePathname } from "next/navigation";
import { auth, db } from "../app/firebaseConfig";
import { getUserPfp } from "../app/utils/avatarUtils";
import LoadingSpinner from "../components/loading/LoadingSpinner";
import { PUBLIC_PATHS } from "../app/utils/publicPaths";
import PolicyConsentModal from "../components/general/PolicyConsentModal";
import {
  POLICY_VERSIONS,
  comparePolicyVersions,
  getPolicyConsentUpdate,
} from "../app/utils/policyVersions";

const UserContext = createContext();

export function UserProvider({ children }) {
  const [user, setUser] = useState(null);
  const [userType, setUserType] = useState(null);
  const [userData, setUserData] = useState(null);
  const [profileImage, setProfileImage] = useState("");
  const [userDocRef, setUserDocRef] = useState(null);
  const [displayName, setDisplayName] = useState("");
  const [loading, setLoading] = useState(true);

  // Track profile loading separately from authentication.
  const [userDataStatus, setUserDataStatus] = useState("loading");

  const router = useRouter();
  const pathname = usePathname();

  const isPublicPath = PUBLIC_PATHS.includes(pathname);

  // Check whether the user needs to accept a newer policy version.
  const needsPolicyConsent =
    !loading &&
    userDataStatus === "ready" &&
    !!user &&
    !!userData &&
    !isPublicPath &&
    (comparePolicyVersions(
      userData.policyConsent?.privacyPolicyVersion,
      POLICY_VERSIONS.privacyPolicy,
    ) < 0 ||
      comparePolicyVersions(
        userData.policyConsent?.termsOfServiceVersion,
        POLICY_VERSIONS.termsOfService,
      ) < 0);

  useEffect(() => {
    let active = true;

    const unsubscribe = onAuthStateChanged(auth, async (authUser) => {
      if (!active) return;

      setLoading(true);
      setUserDataStatus("loading");

      if (authUser) {
        setUser(authUser);
        setUserData(null);
        setUserType(null);

        const currentUserDocRef = doc(db, "users", authUser.uid);
        setUserDocRef(currentUserDocRef);

        try {
          const userDoc = await getDoc(currentUserDocRef);

          if (!active || auth.currentUser?.uid !== authUser.uid) return;

          if (userDoc.exists()) {
            const fetchedUserData = userDoc.data();

            setUserData(fetchedUserData);
            setUserType(fetchedUserData.user_type || "Unknown Type");
            setDisplayName(fetchedUserData.first_name || "");
            setUserDataStatus("ready");

            try {
              const pfp = await getUserPfp(authUser.uid);

              if (!active || auth.currentUser?.uid !== authUser.uid) return;

              setProfileImage(pfp || "");
            } catch (error) {
              console.error("Error fetching profile image:", error);

              if (active) {
                setProfileImage("");
              }
            }
          } else {
            // New users may not have completed account setup yet.
            setUserData(null);
            setUserType("Unknown Type");
            setProfileImage("");
            setDisplayName("");
            setUserDataStatus("missing");
          }
        } catch (error) {
          if (!active || auth.currentUser?.uid !== authUser.uid) return;

          console.error("Error fetching user data:", error);

          setUserData(null);
          setUserType("Unknown Type");
          setProfileImage("");
          setUserDataStatus("error");
        } finally {
          if (active && auth.currentUser?.uid === authUser.uid) {
            setLoading(false);
          }
        }
      } else {
        setUser(null);
        setUserType(null);
        setUserData(null);
        setProfileImage("");
        setUserDocRef(null);
        setDisplayName("");
        setUserDataStatus("missing");
        setLoading(false);
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  // Handle route protection independently of authentication.
  useEffect(() => {
    if (loading || isPublicPath) return;

    if (!user) {
      router.replace("/login");
      return;
    }

    if (userDataStatus === "missing") {
      router.replace("/create-acc");
    }
  }, [loading, user, userDataStatus, isPublicPath, router]);

  // Refresh account information after explicit profile updates.
  const refreshUserData = async () => {
    const currentUser = auth.currentUser;

    if (!currentUser) {
      throw new Error("No authenticated user.");
    }

    const currentUserDocRef = doc(db, "users", currentUser.uid);
    const userDoc = await getDoc(currentUserDocRef);

    if (!userDoc.exists()) {
      throw new Error("User document is not available.");
    }

    const fetchedUserData = userDoc.data();

    if (auth.currentUser?.uid !== currentUser.uid) return;

    setUserDocRef(currentUserDocRef);
    setUserData(fetchedUserData);
    setUserType(fetchedUserData.user_type || "Unknown Type");
    setDisplayName(fetchedUserData.first_name || "");
    setUserDataStatus("ready");

    try {
      const pfp = await getUserPfp(currentUser.uid);

      if (auth.currentUser?.uid === currentUser.uid) {
        setProfileImage(pfp || "");
      }
    } catch (error) {
      console.error("Error refreshing profile image:", error);
    }
  };

  // Save policy consent without overwriting newer accepted versions.
  const handleAcceptPolicy = async () => {
    if (!userDocRef || !user) {
      throw new Error("User document is not available.");
    }

    const uid = user.uid;

    if (auth.currentUser?.uid !== uid || userDocRef.id !== uid) {
      throw new Error("Authenticated user has changed.");
    }

    await runTransaction(db, async (transaction) => {
      const userDoc = await transaction.get(userDocRef);

      if (!userDoc.exists()) {
        throw new Error("User document is not available.");
      }

      const existingConsent = userDoc.data().policyConsent || {};

      const consentUpdate = getPolicyConsentUpdate(existingConsent);

      // Do not overwrite newer or already accepted versions.
      if (!consentUpdate) {
        return;
      }

      if (auth.currentUser?.uid !== uid) {
        throw new Error("Authenticated user has changed.");
      }

      transaction.update(userDocRef, {
        policyConsent: {
          ...consentUpdate,
          acceptedAt: serverTimestamp(),
        },
      });
    });

    // Ensure the authenticated user has not changed.
    if (auth.currentUser?.uid !== uid) return;

    const updatedDoc = await getDocFromServer(userDocRef);

    if (auth.currentUser?.uid !== uid) return;

    if (!updatedDoc.exists()) {
      throw new Error("User document is not available.");
    }

    setUserData((previousData) => {
      if (!previousData || auth.currentUser?.uid !== uid) {
        return previousData;
      }

      return {
        ...previousData,
        policyConsent: updatedDoc.data().policyConsent,
      };
    });
  };

  // Declining the updated policies ends the current session.
  const handleDeclinePolicy = async () => {
    await signOut(auth);
    router.replace("/login");
  };

  const value = {
    user,
    userType,
    userData,
    profileImage,
    displayName,
    userDocRef,
    loading,
    refreshUserData,
  };

  if (!isPublicPath && (loading || !user)) {
    return <LoadingSpinner />;
  }

  if (!isPublicPath && user && userDataStatus === "missing") {
    return <LoadingSpinner />;
  }

  if (!isPublicPath && user && userDataStatus === "error") {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center">
        <p className="text-gray-800">
          We couldn&apos;t load your account information. Please try again.
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="rounded-lg bg-green-700 px-5 py-2 text-white"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <UserContext.Provider value={value}>
      {needsPolicyConsent ? (
        <PolicyConsentModal
          onAccept={handleAcceptPolicy}
          onDecline={handleDeclinePolicy}
        />
      ) : (
        children
      )}
    </UserContext.Provider>
  );
}

export function useUser() {
  const context = useContext(UserContext);

  if (!context) {
    throw new Error("useUser must be used within a UserProvider");
  }

  return context;
}
