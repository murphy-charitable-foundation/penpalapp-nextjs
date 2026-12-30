"use client";

import { useState, useEffect, useCallback } from "react";
import {
  collection,
  getDocs,
  doc,
  query,
  where,
  startAfter,
  limit,
} from "firebase/firestore";
import { useRouter } from "next/navigation";

import { db } from "../firebaseConfig";
import { cacheUserPfp, getUserPfp } from "../utils/avatarUtils";
import {
  beginDiscoveryRequest,
  commitDiscoveryRequest,
  getCachedDiscovery,
  invalidateDiscoveryRequests,
  isCurrentDiscoveryRequest,
  setCachedDiscovery,
} from "../utils/discoveryCache";
import { logButtonEvent, logError } from "../utils/analytics";
import { usePageAnalytics } from "../useAnalytics";
import { useUser } from "../../contexts/UserContext";

import PageBackground from "../../components/general/PageBackground";
import { PageContainer } from "../../components/general/PageContainer";
import { PageHeader } from "../../components/general/PageHeader";
import FilterPanel from "../../components/discovery/FilterPanel";
import DiscoveryHeader from "../../components/discovery/DiscoveryHeader";
import NavBar from "../../components/bottom-nav-bar";
import KidsList from "../../components/discovery/KidsList";

const PAGE_SIZE = 20;

export default function ChooseKid() {
  const router = useRouter();
  usePageAnalytics("/discovery");

  const [kids, setKids] = useState([]);
  const [lastKidDoc, setLastKidDoc] = useState(null);
  const [loading, setLoading] = useState(false);
  const [initialLoad, setInitialLoad] = useState(true);
  const [error, setError] = useState("");

  const [age, setAge] = useState(null);
  const [pronouns, setPronouns] = useState("");
  const [hobbies, setHobbies] = useState([]);

  const [filtersOpen, setFiltersOpen] = useState(false);
  const { user, loading: userLoading } = useUser();
  const userId = user?.uid || "";

  useEffect(() => {
    if (userLoading) return;
    if (!user) {
      router.push("/login");
    }
  }, [router, user, userLoading]);

  const calculateAge = (birthdayTimestamp) => {
    if (!birthdayTimestamp) return null;

    try {
      let date;

      if (birthdayTimestamp instanceof Date) {
        date = birthdayTimestamp;
      } else if (birthdayTimestamp?.toDate) {
        date = birthdayTimestamp.toDate();
      } else if (birthdayTimestamp?._seconds) {
        date = new Date(birthdayTimestamp._seconds * 1000);
      } else if (typeof birthdayTimestamp === "string") {
        const [year, month, day] = birthdayTimestamp.split("-");
        date = new Date(year, month - 1, day);
      } else {
        return null;
      }

      if (isNaN(date.getTime())) return null;

      const now = new Date();
      let years = now.getFullYear() - date.getFullYear();

      if (
        now.getMonth() < date.getMonth() ||
        (now.getMonth() === date.getMonth() && now.getDate() < date.getDate())
      ) {
        years -= 1;
      }

      return years;
    } catch {
      return null;
    }
  };

  const fetchKids = useCallback(
    async (uid, reset = false, cursor = null) => {
      const request = beginDiscoveryRequest(uid);
      if (!request) return;
      const isCurrentRequest = () => isCurrentDiscoveryRequest(request);

      setLoading(true);
      if (reset) {
        setLastKidDoc(null);
        setInitialLoad(true);
      }
      setError("");

      try {
        const filters = { age, pronouns, hobbies };
        if (reset) {
          const cached = getCachedDiscovery(uid, filters);
          if (cached && isCurrentRequest()) {
            setKids(cached.kids);
            setLastKidDoc(cached.lastDoc);
            return;
          }
        }

        const userRef = doc(db, "users", uid);
        const usersRef = collection(db, "users");

        let q = query(
          usersRef,
          where("user_type", "==", "child"),
          where("connected_penpals_count", "<", 3),
        );

        const selectedPronouns = pronouns?.trim();
        const selectedPronounsLower = selectedPronouns?.toLowerCase();
        const usingAgeFilter = age?.min != null && age?.max != null;
        const usingPronounsFilter = Boolean(selectedPronouns);

        if (!reset && cursor) {
          q = query(q, startAfter(cursor));
        }

        q = query(q, limit(PAGE_SIZE));

        const snapshot = await getDocs(q);
        if (!isCurrentRequest()) return;

        const selectedHobbies = (hobbies ?? [])
          .map((h) =>
            typeof h === "string" ? h : String(h?.label || h?.id || ""),
          )
          .map((h) => h.toLowerCase())
          .filter(Boolean);

        const filteredDocs = snapshot.docs.filter((d) => {
          const data = d.data();

          if (
            data.connected_penpals?.some((ref) => ref?.path === userRef.path)
          ) {
            return false;
          }

          if (usingPronounsFilter) {
            if (
              String(data.pronouns || "")
                .trim()
                .toLowerCase() !== selectedPronounsLower
            ) {
              return false;
            }
          }

          if (usingAgeFilter) {
            const calculatedAge = calculateAge(data.birthday);

            if (
              calculatedAge == null ||
              calculatedAge < age.min ||
              calculatedAge > age.max
            ) {
              return false;
            }
          }

          // CLEANED hobby handling (supports both but not messy)
          if (selectedHobbies.length > 0) {
            const hobby = data.hobbies ?? data.hobby;

            const normalizedHobbies = Array.isArray(hobby)
              ? hobby
              : typeof hobby === "string"
                ? [hobby]
                : [];

            const lower = normalizedHobbies.map((h) => String(h).toLowerCase());

            return lower.some((h) => selectedHobbies.includes(h));
          }

          return true;
        });

        const kidsList = await Promise.all(
          filteredDocs.map(async (d) => {
            const data = d.data();

            try {
              const photoURL =
                typeof data.photo_uri === "string" && data.photo_uri
                  ? data.photo_uri
                  : await getUserPfp(d.id);
              if (typeof data.photo_uri === "string" && data.photo_uri) {
                cacheUserPfp(d.id, data.photo_uri);
              }

              return {
                id: d.id,
                ref: d.ref,
                first_name: data.first_name || "",
                last_name: data.last_name || "",
                age: calculateAge(data.birthday),
                bio: data.bio || "",
                hobbies: data.hobbies,
                hobby: data.hobby,
                photoURL: photoURL || "/usericon.png",
              };
            } catch {
              return {
                id: d.id,
                ref: d.ref,
                first_name: data.first_name || "",
                last_name: data.last_name || "",
                age: calculateAge(data.birthday),
                bio: data.bio || "",
                hobbies: data.hobbies,
                hobby: data.hobby,
                photoURL: "/usericon.png",
              };
            }
          }),
        );
        if (!isCurrentRequest()) return;

        const nextCursor = snapshot.docs.length
          ? snapshot.docs[snapshot.docs.length - 1]
          : null;
        commitDiscoveryRequest(request, () => {
          if (reset) {
            setKids(kidsList);
            setCachedDiscovery(uid, filters, kidsList, nextCursor, request);
          } else {
            setKids((prev) => [...prev, ...kidsList]);
            const cached = getCachedDiscovery(uid, filters);
            if (cached) {
              setCachedDiscovery(
                uid,
                filters,
                [...cached.kids, ...kidsList],
                nextCursor,
                request,
              );
            }
          }
          setLastKidDoc(nextCursor);
        });
      } catch (e) {
        if (isCurrentRequest()) {
          setError("Error fetching kids");
          logError(e, { description: "Error fetching kids" });
        }
      } finally {
        if (isCurrentRequest()) {
          setLoading(false);
          setInitialLoad(false);
        }
      }
    },
    [age, pronouns, hobbies],
  );

  // Refetch when filters change
  useEffect(() => {
    if (!userId) return;

    const timeout = setTimeout(() => fetchKids(userId, true, null), 0);
    return () => {
      clearTimeout(timeout);
      invalidateDiscoveryRequests(userId);
    };
  }, [userId, fetchKids]);

  const loadMoreKids = () => {
    if (loading || !userId) return;
    fetchKids(userId, false, lastKidDoc);
    logButtonEvent("Load more kids", "/discovery");
  };

  const handleApplyFilters = ({ age, pronouns, hobbies }) => {
    setAge(age ?? null);
    setPronouns(pronouns ?? "");
    setHobbies(hobbies ?? []);
    setFiltersOpen(false);
    logButtonEvent("Apply filters", "/discovery");
  };

  const handleClearFilters = () => {
    setAge(null);
    setPronouns("");
    setHobbies([]);
    setFiltersOpen(false);
    logButtonEvent("Clear filters", "/discovery");
  };

  return (
    <PageBackground className="bg-gray-100 h-screen flex flex-col overflow-hidden">
      <div className="flex-1 min-h-0 flex justify-center">
        <PageContainer
          width="compactXS"
          padding="none"
          center={false}
          className="min-h-[100dvh] flex flex-col bg-white rounded-2xl shadow-lg overflow-hidden"
        >
          <PageHeader title="Discovery" image={false} showBackButton backHref="/inbox" />

          <DiscoveryHeader
            activeFilter={filtersOpen}
            setActiveFilter={setFiltersOpen}
          />

          <div className="flex-1 overflow-y-auto px-6 py-6">
            {error && <div className="text-red-600 mb-3">{error}</div>}

            {filtersOpen ? (
              <FilterPanel
                open={filtersOpen}
                initial={{ age, pronouns, hobbies }}
                onApply={handleApplyFilters}
                onClose={() => setFiltersOpen(false)}
              />
            ) : (
              <KidsList
                kids={kids}
                calculateAge={calculateAge}
                loadMoreKids={loadMoreKids}
                lastKidDoc={lastKidDoc}
                loading={loading}
                showEmpty={!initialLoad}
                onClearFilters={handleClearFilters}
                onEditFilters={() => setFiltersOpen(true)}
              />
            )}
          </div>

          <div className="shrink-0 border-t bg-blue-100 rounded-b-2xl">
            <NavBar />
          </div>
        </PageContainer>
      </div>
    </PageBackground>
  );
}
