"use client";

import { useRouter } from "next/navigation";
import { getDoc } from "firebase/firestore";
import { auth } from "../../app/firebaseConfig";
import Button from "../general/Button";
import { createConnection } from "../../app/utils/conversationsFunctions";
import { logError, logButtonEvent } from "../../app/utils/analytics";
import { clearCachedDiscovery } from "../../app/utils/discoveryCache";
import { useUser } from "../../contexts/UserContext";

//This is the send message button in the kid card. It also creates the connection between the user and the kid
export default function SendMessage({ kid }) {
  const router = useRouter();
  const { user, userType, userDocRef } = useUser();
  const canInitiateConversation =
    !!user?.uid &&
    !!userDocRef &&
    !!userType &&
    userType !== "admin" &&
    userType !== "Unknown Type";

  const handleClick = async () => {
    if (!canInitiateConversation || auth.currentUser?.uid !== user.uid) return;

    logButtonEvent("send message button clicked", "/discovery");
    try {
      const currentUserDoc = await getDoc(userDocRef);
      if (
        auth.currentUser?.uid !== user.uid ||
        !currentUserDoc.exists() ||
        currentUserDoc.metadata.fromCache ||
        currentUserDoc.data()?.user_type === "admin"
      ) {
        return;
      }

      const conversationsRef = await createConnection(userDocRef, kid.ref);
      if (auth.currentUser?.uid !== user.uid) return;
      clearCachedDiscovery(user.uid);
      router.push("/conversation/" + conversationsRef.id);
    } catch (error) {
      logError(error, {
        description: "Failed to create a connection from Discovery",
      });
    }
  };

  if (!canInitiateConversation) return null;

  return (
    <div>
      <Button
        btnText="Send a message"
        textColor="text-white"
        font="font-bold"
        rounded="rounded-3xl"
        size="w-28 py-2 rounded-3xl text-center text-xs"
        onClick={handleClick}
      />
    </div>
  );
}
