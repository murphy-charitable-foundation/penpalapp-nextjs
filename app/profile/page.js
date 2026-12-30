"use client";

import { useEffect, useState, useRef } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { doc, getDoc, setDoc } from "firebase/firestore";
import { db } from "../firebaseConfig";
import { useUser } from "../../contexts/UserContext";
import { PageBackground } from "../../components/general/PageBackground";
import AvatarUploadModal from "../../components/general/AvatarUploadModal";
import { uploadProfilePicture } from "../utils/avatarUtils";

import Button from "../../components/general/Button";
import Input from "../../components/general/Input";
import { PageContainer } from "../../components/general/PageContainer";
import Dropdown from "../../components/general/Dropdown";
import HobbySelect from "../../components/general/HobbySelect";
import Dialog from "../../components/general/Dialog";
import { PageHeader } from "../../components/general/PageHeader";
import LoadingSpinner from "../../components/loading/LoadingSpinner";
import NavBar from "../../components/bottom-nav-bar";

import { usePageAnalytics } from "../useAnalytics";
import { logButtonEvent, logError } from "../utils/analytics";
import { useCachedUserLogins } from "../contexts/CachedUserLoginContext";
import { refreshCachedUserPhoto } from "../utils/refreshCachedUserPhoto";
import { clearCachedUser } from "../utils/sessionUserCache";

/* ❗ If you add new fields to the user profile, update this file as well as the view profile page, pages/createChild API, and create-child-profile page */

export default function EditProfile() {
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [birthday, setBirthday] = useState("");
  const [country, setCountry] = useState("");
  const [village, setVillage] = useState("");
  const [bio, setBio] = useState("");
  const [educationLevel, setEducationLevel] = useState("");
  const [isOrphan, setIsOrphan] = useState("No");
  const [guardian, setGuardian] = useState("");
  const [dreamJob, setDreamJob] = useState("");
  const [gender, setGender] = useState("");
  const [hobbies, setHobbies] = useState([]);
  const [favoriteColor, setFavoriteColor] = useState("");
  const [photoUri, setPhotoUri] = useState("");
  const [showAvatarModal, setShowAvatarModal] = useState(false);
  const [isPhotoUploading, setIsPhotoUploading] = useState(false);

  const [isSaving, setIsSaving] = useState(false);
  const [privateFieldsState, setPrivateFieldsState] = useState({
    uid: null,
    status: "loading",
  });
  const [errors] = useState({});
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [dialogTitle, setDialogTitle] = useState("");
  const [dialogMessage, setDialogMessage] = useState("");
  const [isSaved, setIsSaved] = useState(false);
  const [userType, setUserType] = useState("international_buddy");
  const [notification, setNotification] = useState(null);

  // New fields from main
  const [favoriteAnimal, setFavoriteAnimal] = useState("");
  const [profession, setProfession] = useState("");
  const [pronouns, setPronouns] = useState("");

  // Unsaved changes guard (from HEAD)
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [showLeaveDialog, setShowLeaveDialog] = useState(false);
  const pendingNavRef = useRef(null);

  // Bio modal state
  const [isBioModalOpen, setIsBioModalOpen] = useState(false);
  const [tempBio, setTempBio] = useState("");

  const router = useRouter();
  const {
    user,
    userData,
    profileImage,
    refreshProfileImage,
    updateUserData,
    loading,
  } = useUser();
  const { updateCachedUserLogin } = useCachedUserLogins();
  usePageAnalytics("/profile");
  const privateFieldsStatus =
    privateFieldsState.uid === user?.uid
      ? privateFieldsState.status
      : "loading";
  const privateFieldsReady =
    privateFieldsStatus === "ready";

  // Populate cached profile fields from UserContext.
  useEffect(() => {
    if (!user?.uid || !userData) return;

    const timeout = setTimeout(() => {
      setFirstName(userData.first_name || "");
      setLastName(userData.last_name || "");
      setCountry(userData.country || "");
      setBio(userData.bio || "");
      setEducationLevel(userData.education_level || "");
      setDreamJob(userData.dream_job || "");
      setFavoriteColor(userData.favorite_color || "");
      setPhotoUri(profileImage || "");
      setUserType(userData.user_type || "");
      setFavoriteAnimal(userData.favorite_animal || "");
      setProfession(userData.profession || "");

      if (Array.isArray(userData.hobbies)) {
        setHobbies(userData.hobbies.map((id) => ({ id, label: id })));
      } else if (userData.hobby) {
        setHobbies([
          { id: userData.hobby.toLowerCase(), label: userData.hobby },
        ]);
      } else {
        setHobbies([]);
      }
    }, 0);

    return () => clearTimeout(timeout);
  }, [user, userData, profileImage]);

  useEffect(() => {
    const uid = user?.uid;
    if (!uid) return;

    let active = true;

    const fetchPrivateProfileFields = async () => {
      try {
        const snapshot = await getDoc(doc(db, "users", uid));
        if (!active) return;
        if (!snapshot.exists()) {
          setPrivateFieldsState({ uid, status: "error" });
          return;
        }

        const data = snapshot.data();
        setVillage(data.village || "");
        setGender(data.gender || "");
        setPronouns(data.pronouns || "");
        setBirthday(data.birthday || "");
        setIsOrphan(data.is_orphan ? "Yes" : "No");
        setGuardian(data.guardian || "");
        setPrivateFieldsState({ uid, status: "ready" });
      } catch (error) {
        if (active) {
          logError(error, { description: "Failed to load private profile fields" });
          setPrivateFieldsState({ uid, status: "error" });
        }
      }
    };

    fetchPrivateProfileFields();
    return () => {
      active = false;
    };
  }, [user?.uid]);

  // Browser close / refresh guard (from HEAD)
  useEffect(() => {
    const handler = (e) => {
      if (!hasUnsavedChanges) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [hasUnsavedChanges]);

  // Navigation guard (from HEAD)
  const attemptNavigate = (fn) => {
    if (!hasUnsavedChanges) {
      fn();
      return;
    }
    pendingNavRef.current = fn;
    setShowLeaveDialog(true);
  };

  // Bio modal handler
  const handleOpenBioModal = () => {
    setTempBio(bio);
    setIsBioModalOpen(true);
  };

  const handleAvatarSelected = async (blob) => {
    if (!user?.uid || !privateFieldsReady) return;
    setShowAvatarModal(false);
    setIsPhotoUploading(true);
    try {
      const url = await uploadProfilePicture(
        user.uid,
        blob,
        () => {},
        (error) => {
          logError(error, { description: "Profile image upload error" });
        }
      );

      if (!url) {
        setDialogTitle("Oops!");
        setDialogMessage("Unable to upload profile photo. Please try again.");
        setIsDialogOpen(true);
        return;
      }

      clearCachedUser(user.uid);

      try {
        await refreshCachedUserPhoto(user.uid, updateCachedUserLogin);
      } catch (e) {
        // Refresh failure should not block success flow
        logError(e, { description: "Failed to refresh cached user photo" });
      }

      setPhotoUri(url);
      await refreshProfileImage(url);
      setShowAvatarModal(false);
      setDialogTitle("Success!");
      setDialogMessage("Profile photo updated successfully.");
      setIsDialogOpen(true);
    } catch (e) {
      logError(e, { description: "Profile image upload error" });
      setDialogTitle("Oops!");
      setDialogMessage("Unable to upload profile photo. Please try again.");
      setIsDialogOpen(true);
    } finally {
      setIsPhotoUploading(false);
    }
  };

  const saveProfileData = async () => {

    logButtonEvent("Save profile", "/profile");

    if (!user?.uid) return;

    const ref = doc(db, "users", user.uid);
    const payload = {
      first_name: firstName,
      last_name: lastName,
      birthday,
      country,
      village,
      bio,
      education_level: educationLevel,
      is_orphan: isOrphan === "Yes",
      guardian,
      dream_job: dreamJob,
      gender,
      hobbies: hobbies.map((h) => h.label),
      favorite_color: favoriteColor,
      profession,
      favorite_animal: favoriteAnimal,
      pronouns,
    };

    try {
      setIsSaving(true);
      await setDoc(ref, payload, { merge: true });
      clearCachedUser(user.uid);
      updateUserData(payload);
      setHasUnsavedChanges(false);
      setIsSaved(true);
      setDialogTitle("Congratulations!");
      setDialogMessage("Profile saved successfully!");
      setIsDialogOpen(true);
    } catch (e) {
      setDialogTitle("Oops!");
      setDialogMessage("Error saving profile.");
      setIsDialogOpen(true);
      logError(e);
    } finally {
      setIsSaving(false);
    }
  };

  if (loading) {
    return <LoadingSpinner />;
  }
  return (
    <PageBackground className="bg-gray-100 h-screen flex flex-col overflow-hidden">
      <Dialog
        isOpen={isDialogOpen}
        onClose={() => {
          setIsDialogOpen(false);
          if (isSaved) router.push("/inbox");
        }}
        title={dialogTitle}
        content={dialogMessage}
      />

      {isPhotoUploading && <LoadingSpinner />}

      {showAvatarModal && (
        <AvatarUploadModal
          title="Update profile photo"
          autoSave={false}
          onContinue={handleAvatarSelected}
          onBackClick={() => setShowAvatarModal(false)}
          continueText="Save"
          skipText=""
          pageAnalyticsPath="/profile"
        />
      )}

      <Dialog
        isOpen={showLeaveDialog}
        variant="confirmation"
        title="Unsaved changes"
        content="You have unsaved changes. Are you sure you want to leave?"
        buttons={[
          { text: "Cancel", onClick: () => setShowLeaveDialog(false) },
          {
            text: "Leave",
            onClick: () => {
              setShowLeaveDialog(false);
              pendingNavRef.current?.();
              pendingNavRef.current = null;
            },
          },
        ]}
      />

      {/* Bio Modal */}
      <Dialog
        isOpen={isBioModalOpen}
        onClose={() => setIsBioModalOpen(false)}
        title="Edit Bio"
        content={
          <textarea
            className="w-full border border-gray-300 rounded-lg p-3 min-h-[150px] resize-none"
            value={tempBio}
            onChange={(e) => setTempBio(e.target.value)}
            placeholder="Tell us about yourself..."
          />
        }
        buttons={[
          { text: "Cancel", onClick: () => setIsBioModalOpen(false) },
          {
            text: "Save",
            onClick: () => {
              setBio(tempBio);
              setHasUnsavedChanges(true);
              setIsBioModalOpen(false);
            },
          },
        ]}
      />

      <PageContainer className="flex-1 flex flex-col bg-white">
        <PageHeader
          title="Profile"
          image={false}
          onBack={() => attemptNavigate(() => router.push("/inbox"))}
        />

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-6 py-6">
          {/* Profile image */}
          <div className="rounded-2xl p-4">
            <div className="relative w-40 h-40 mx-auto">
              <Image
                src={photoUri || "/murphylogo.png"}
                fill
                alt="Profile"
                loading="eager"
                className="rounded-full object-cover"
              />
            </div>

            <div className="mt-4 flex justify-center">
              <button
                type="button"
                onClick={() => setShowAvatarModal(true)}
                className="px-4 py-2 border border-gray-400 text-green-700 rounded-full hover:bg-gray-100 transition"
              >
                Edit Photo
              </button>
            </div>
          </div>

          <div className="space-y-6 mt-6">
            {/* Personal Info */}
            <div className="rounded-2xl bg-white p-4">
              <h3 className="text-sm font-semibold text-secondary mb-4">
                Personal Information
              </h3>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <Input
                  id="firstName"
                  label="First name"
                  value={firstName}
                  onChange={(e) => {
                    setFirstName(e.target.value);
                    setHasUnsavedChanges(true);
                  }}
                  error={errors.first_name || ""}
                />
                <Input
                  id="lastName"
                  label="Last name"
                  value={lastName}
                  onChange={(e) => {
                    setLastName(e.target.value);
                    setHasUnsavedChanges(true);
                  }}
                  error={errors.last_name || ""}
                />
              </div>

              <div className="mt-6 space-y-6">
                <Input
                  id="country"
                  label="Country"
                  value={country}
                  onChange={(e) => {
                    setCountry(e.target.value);
                    setHasUnsavedChanges(true);
                  }}
                />

                {(userType === "child") && (
                  <Input
                    id="village"
                    label="Village"
                    value={privateFieldsReady ? village : ""}
                    onChange={(e) => {
                      setVillage(e.target.value);
                      setHasUnsavedChanges(true);
                    }}
                  />
                )}

                {/* Pronouns */}
                <div className="md:col-span-2">
                  <p className="text-sm text-gray-500 mb-1">Pronouns</p>
                  <Dropdown
                    options={["He/Him", "She/Her", "Other"]}
                    currentValue={privateFieldsReady ? pronouns : ""}
                    valueChange={(v) => {
                      setPronouns(v);
                      setHasUnsavedChanges(true);
                    }}
                    text="Pronouns"
                  />
                </div>

                <div>
                  <p className="text-sm text-gray-500 mb-1">Bio</p>
                  <button
                    type="button"
                    onClick={handleOpenBioModal}
                    className="w-full border-b border-gray-300 p-2 text-left flex justify-between items-center"
                  >
                    <span className="truncate">
                      {bio || "Add your bio..."}
                    </span>
                  </button>
                </div>

                <Input
                  type="date"
                  id="birthday"
                  label="Birthday"
                  value={privateFieldsReady ? birthday : ""}
                  onChange={(e) => {
                    setBirthday(e.target.value);
                    setHasUnsavedChanges(true);
                  }}
                />
              </div>
            </div>

            {userType === "child" && (
              <>
                {/* Education */}
                <div className="rounded-2xl bg-white p-4">
                  <h3 className="text-sm font-semibold text-secondary mb-4">
                    Education & Family
                  </h3>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    {/* Education Level */}
                    <div className="md:col-span-2">
                      <p className="text-sm text-gray-500 mb-1">Education Level</p>
                      <Dropdown
                        options={[
                          "Elementary",
                          "Middle",
                          "High School",
                          "College/University",
                          "No Grade",
                        ]}
                        currentValue={educationLevel}
                        valueChange={(v) => {
                          setEducationLevel(v);
                          setHasUnsavedChanges(true);
                        }}
                        text="Education Level"
                      />
                    </div>

                          {/* Guardian */}
                          <div className="md:col-span-2 pt-6">
                            <p className="text-sm text-gray-500 mb-1">Guardian</p>
                            <Dropdown
                              options={[
                                "Parents",
                                "Adoptive Parents",
                                "Aunt/Uncle",
                                "Grandparents",
                                "Other Family",
                                "Friends",
                                "Other",
                              ]}
                              currentValue={privateFieldsReady ? guardian : ""}
                              valueChange={(v) => {
                                setGuardian(v);
                                setHasUnsavedChanges(true);
                              }}
                              text="Guardian"
                            />
                          </div>

                          {/* Orphan */}
                          <div className="md:col-span-2 pt-6">
                            <p className="text-sm text-gray-500 mb-1">Is Orphan</p>
                            <Dropdown
                              options={["Yes", "No"]}
                              currentValue={privateFieldsReady ? isOrphan : ""}
                              valueChange={(v) => {
                                setIsOrphan(v);
                                setHasUnsavedChanges(true);
                              }}
                              text="Is Orphan"
                            />
                          </div>
                    </div>
                  </div>
                </>
                )}

                {/* Interests */}
                <div className="rounded-2xl bg-white p-4">
                  <h3 className="text-sm font-semibold text-secondary mb-4">
                    Interests
                  </h3>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    {userType === "international_buddy" && (
                      <>
                        <Input
                          id="profession"
                          label="Profession"
                          value={profession}
                          onChange={(e) => {
                            setProfession(e.target.value);
                            setHasUnsavedChanges(true);
                          }}
                        />
                        <Input
                          id="favoriteAnimal"
                          label="Favorite animal"
                          value={favoriteAnimal}
                          onChange={(e) => {
                            setFavoriteAnimal(e.target.value);
                            setHasUnsavedChanges(true);
                          }}
                        />
                      </>
                    )}

                    {(userType === "child") && (
                      <>
                        <Input
                          id="dreamjob"
                          label="Dream job"
                          value={dreamJob}
                          onChange={(e) => {
                            setDreamJob(e.target.value);
                            setHasUnsavedChanges(true);
                          }}
                        />
                        <Input
                          id="favoriteColor"
                          label="Favorite color"
                          value={favoriteColor}
                          onChange={(e) => {
                            setFavoriteColor(e.target.value);
                            setHasUnsavedChanges(true);
                          }}
                        />
                        <Input
                          id="favoriteAnimal"
                          label="Favorite animal"
                          value={favoriteAnimal}
                          onChange={(e) => {
                            setFavoriteAnimal(e.target.value);
                            setHasUnsavedChanges(true);
                          }}
                        />
                      </>
                    )}

                    <div className="md:col-span-2">
                      <p className="text-sm text-gray-500 mb-1">Hobby</p>
                      <HobbySelect
                        value={hobbies}
                        onChange={(arr) => {
                          setHobbies(arr);
                          setHasUnsavedChanges(true);
                        }}
                        allowCustom
                        editable
                        placeholder="Select or add hobbies"
                      />
                    </div>
                  </div>
                </div>

            {/* Save */}
            <div className="flex justify-center py-4">
              {privateFieldsStatus === "error" && (
                  <p className="mr-3 self-center text-sm text-red-600">
                    Private profile fields could not be loaded. Reload before saving.
                  </p>
                )}
              <Button
                btnText={isSaving ? <LoadingSpinner /> : "Save"}
                disabled={isSaving || !privateFieldsReady}
                onClick={saveProfileData}
                rounded="rounded-full"
              />
            </div>
          </div>
        </div>

        <div className="shrink-0 border-t bg-blue-100">
          <NavBar />
        </div>
      </PageContainer>
    </PageBackground>
  );
}