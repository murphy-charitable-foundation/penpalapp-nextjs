"use client";

import { useState, useEffect, useCallback } from "react";
import { db } from "../firebaseConfig";
import { useUser } from "../../contexts/UserContext";
import { doc } from "firebase/firestore";

import NavBar from "../../components/bottom-nav-bar";
import ConversationList from "../../components/general/ConversationList";
import {
  fetchLatestMessageFromConversation,
  fetchConversations,
  fetchRecipients,
  getMessageSummary,
} from "../utils/conversationsFunctions";
import { getUserPfp } from "../utils/avatarUtils";

import InboxSkeleton from "../../components/loading/InboxSkeleton";
import ProfileHeader from "../../components/general/message/ProfileHeader";
import EmptyState from "../../components/general/inbox/EmptyState";
import { PageContainer } from "../../components/general/PageContainer";
import { PageBackground } from "../../components/general/PageBackground";
import { logButtonEvent, logError } from "../utils/analytics";
import { usePageAnalytics } from "../useAnalytics";

const toDateValue = (date) => date?.toDate?.() || date || new Date(0);

export default function Home() {
  const [userName, setUserName] = useState("");
  const [conversations, setConversations] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [, setError] = useState("");
  const [profileImage, setProfileImage] = useState("");
  const [userId, setUserId] = useState("");
  const { user, userData, loading: userLoading } = useUser();
  
  usePageAnalytics("/inbox");

  const getConversations = useCallback(async (uid) => {
    try {
      const conversations = await fetchConversations();

      if (!conversations || conversations.length === 0) {
        return [];
      }

      const conversationIds = conversations.map((conversation) => conversation.id);
      
      const userRef = doc(db, "users", uid);
      const fetchedConversations = await Promise.all(
        conversationIds.map(async (id) => {
          const message =
            (await fetchLatestMessageFromConversation(id, userRef)) || {};
          const messageSummaryPromise = getMessageSummary(message, id);

          const rec = await fetchRecipients(id);
          const recipient = rec?.[0] ?? {};

          return {
            id: message?.id || id,
            profileImage: recipient?.pfp || "",
            name: `${recipient.first_name ?? "Unknown"} ${recipient.last_name ?? ""}`.trim(),
            country: recipient.country ?? "Unknown",
            messageSummary: await messageSummaryPromise,
            lastMessageDate: message.lastMessageDate || "",
            status: message.status || "",
            conversationId: id || "",
            isRecipient: message?.sent_by?.id !== uid,
            unread: message?.unread || false,
            sent_by: recipient,
          };
        })
      );

      return fetchedConversations.sort((a, b) =>
        toDateValue(b.lastMessageDate) - toDateValue(a.lastMessageDate)
      );
    } catch (err) {
      logError(err, {
        description: "Error fetching conversations",
      });

      setError("Failed to load data.");
      throw err;
    }
  }, []);

  useEffect(() => {
    let active = true;

    const fetchData = async () => {
      if (userLoading || !user) {
        setIsLoading(true);
        return;
      }

      if (!userData) {
        setIsLoading(false);
        return;
      }

      setIsLoading(true);

      try {
        const uid = user.uid;
        setUserId(uid);

        setUserName(userData.first_name || "Unknown User");

        try {
          const downloaded = await getUserPfp(uid);
          if (active) {
            setProfileImage(downloaded || "");
          }
        } catch (error) {
          if (active) {
            logError(error, {
              description: "Failed to load profile image",
            });
            setProfileImage("");
          }
        }

        const userConversations = await getConversations(uid);
        if (active) {
          setConversations(userConversations);
        }
      } catch (err) {
        if (active) {
          logError(err, {
            description: "Error loading user data and conversations",
          });
          setError("Failed to load data.");
        }
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    };

    fetchData();
    return () => {
      active = false;
    };
  }, [user, userData, userLoading, getConversations]);

  if (userLoading || isLoading) {
    return <InboxSkeleton />;
  }

  if (user && !userData) {
    return (
      <div className="flex h-screen items-center justify-center">
        <p role="alert">
          Unable to load your profile. Please refresh the page and try again.
        </p>
      </div>
    );
  }

  return (
    <>
      <PageBackground className="bg-gray-100 h-screen flex flex-col overflow-hidden">
        <PageContainer
          width="compactXS"
          padding="none"
          center={false}
          className="min-h-[100dvh] flex flex-col bg-white rounded-2xl shadow-lg overflow-hidden"
        >
          <div
            className="shrink-0 border-b"
            onClick={() => logButtonEvent("Open profile", "/inbox")}
          >
            <ProfileHeader
              userName={userName}
              profileImage={profileImage}
              id={userId}
              showCountry={false}
            />
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto px-3 pt-2">
            {conversations.length > 0 ? (
              <ConversationList conversations={conversations} />
            ) : (
              <EmptyState
                title="New friends are coming!"
                description="Many friends are coming — hang tight!"
              />
            )}
          </div>

          <div className="shrink-0 border-t bg-blue-100 rounded-b-2xl">
            <NavBar />
          </div>
        </PageContainer>
      </PageBackground>
    </>
  );
}
