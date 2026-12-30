"use client";

import { useRouter } from "next/navigation";
import Button from "../general/Button";
import { createConnection } from "../../app/utils/conversationsFunctions";
import { logError, logButtonEvent } from "../../app/utils/analytics";
import { clearCachedDiscovery } from "../../app/utils/discoveryCache";
import { useUser } from "../../contexts/UserContext";

//This is the send message button in the kid card. It also creates the connection between the user and the kid
export default function SendMessage({ kid }) {
  const router = useRouter();
  const { user, userDocRef } = useUser();

  const handleClick = async () => {
    logButtonEvent("send message button clicked", "/discovery");
    if (!user?.uid || !userDocRef) {
      logError(new Error("No user logged in"), {
        description: "Attempted to create a Discovery connection without a logged-in user.",
      });
      router.push("/login");
      return;
    }
    try {
      const conversationsRef = await createConnection(userDocRef, kid.ref);
      clearCachedDiscovery(user.uid);
      router.push("/conversation/" + conversationsRef.id);
    } catch (error) {
      logError(error, {
        description: "Failed to create a connection from Discovery",
      });
    }
  };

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
