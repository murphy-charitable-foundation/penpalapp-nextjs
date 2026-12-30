"use client";
import { createContext, useContext, useState, useEffect } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { useRouter, usePathname } from 'next/navigation';
import { auth, db } from '../app/firebaseConfig';
import { getUserPfp } from '../app/utils/avatarUtils';
import { setAnalyticsUserType } from '../app/utils/analytics';
import LoadingSpinner from '../components/loading/LoadingSpinner';
import { PUBLIC_PATHS } from "../app/utils/publicPaths";
import { conversationIdFromPath, withConversation } from "../app/utils/conversationNavigation";

const UserContext = createContext();

export function UserProvider({ children }) {
  const [user, setUser] = useState(null);
  const [userType, setUserType] = useState(null);
  const [userData, setUserData] = useState(null);
  const [profileImage, setProfileImage] = useState('');
  const [userDocRef, setUserDocRef] = useState(null);
  const [displayName, setDisplayName] = useState('');
  const [loading, setLoading] = useState(true);
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (authUser) => {
      if (authUser) {
        setUser(authUser);

        const userDocRef = doc(db, 'users', authUser.uid);  // Create the ref
        setUserDocRef(userDocRef);  // Set it in state
        
        // Fetch user type from Firestore
        try {
          const userDoc = await getDoc(userDocRef);
          
          if (userDoc.exists()) {
            const fetchedUserData = userDoc.data();
            setUserData(fetchedUserData);
            const fetchedUserType = fetchedUserData.user_type || 'Unknown Type';
            setUserType(fetchedUserType);
            setAnalyticsUserType(fetchedUserType);
            setDisplayName(fetchedUserData.first_name || '');

            try {
              const pfp = await getUserPfp(authUser.uid);
              setProfileImage(pfp || '');
            } catch (error) {
              console.error('Error fetching profile image:', error);
              setProfileImage('');
            }
          } else {
            setUserData(null);
            setUserType('Unknown Type');
            setProfileImage('');

            if (!PUBLIC_PATHS.includes(pathname) && pathname !== '/create-acc') {
              router.push('/create-acc');
            }
          }
        } catch (error) {
          console.error('Error fetching user data:', error);
          setUserData(null);
          setUserType('Unknown Type');
          setProfileImage('');
        } finally {
          setLoading(false);
        }
      } else {
        setUser(null);
        setUserType(null);
        setUserData(null);
        setProfileImage('');
        setUserDocRef(null);
        setAnalyticsUserType(null);

        if (!PUBLIC_PATHS.includes(pathname)) {
          const conversationId = conversationIdFromPath(pathname);
          if (conversationId) router.replace(withConversation('/login', conversationId));
          else router.push('/login');
        }
        setLoading(false);
      }
    });

    return () => unsubscribe();
  }, [pathname, router]);

  const value = {
    user,
    userType,
    userData,
    profileImage,
    displayName,
    userDocRef,
    loading
  };

  if (loading && !PUBLIC_PATHS.includes(pathname)) {
    return <LoadingSpinner />;
  }

  return (
    <UserContext.Provider value={value}>
      {children}
    </UserContext.Provider>
  );
}

export function useUser() {
  const context = useContext(UserContext);
  if (!context) {
    throw new Error('useUser must be used within a UserProvider');
  }
  return context;
}
