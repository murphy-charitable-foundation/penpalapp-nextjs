"use client";

import { useState, useRef, useEffect } from "react";
import { useRouter, usePathname } from "next/navigation";
import { signOut } from "firebase/auth";
import {
  FaUserAlt,
  FaCompass,
  FaHandHoldingHeart,
  FaInfo,
  FaEnvelopeOpenText,
  FaInbox,
  FaBars,
  FaSignOutAlt,
} from "react-icons/fa";
import { doc, getDoc } from "firebase/firestore";

import { auth, db } from "../../app/firebaseConfig";
import { useUser } from "../../contexts/UserContext";
import { useNavigation } from "../../contexts/NavigationContext";
import { logButtonEvent } from "../../app/utils/analytics";

export default function NavBar() {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isAdmin, setIsAdmin] = useState(null);

  const router = useRouter();
  const pathname = usePathname();
  const { userType } = useUser();
  const { setIsNavigating } = useNavigation();

  const containerRef = useRef(null);

  useEffect(() => {
    const handleOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setIsMenuOpen(false);
      }
    };

    document.addEventListener("pointerdown", handleOutside);

    return () => {
      document.removeEventListener("pointerdown", handleOutside);
    };
  }, []);

  useEffect(() => {
    const grabUser = async () => {
      if (!auth.currentUser) return;

      const userRef = doc(db, "users", auth.currentUser.uid);
      const userSnapshot = await getDoc(userRef);
      const userData = userSnapshot.data();

      setIsAdmin(userData?.user_type === "admin");
    };

    grabUser();
  }, []);

  if (userType === null) return null;

  const startGlobalNavSpinner = () => {
    window.dispatchEvent(new Event("app:navigation-start"));
  };

  const handleNavigation = (href) => {
    setIsMenuOpen(false);

    if (pathname === href) return;

    startGlobalNavSpinner();
    setIsNavigating(true);
    router.push(href);
  };

  const handleLogout = async () => {
    setIsMenuOpen(false);
    startGlobalNavSpinner();
    setIsNavigating(true);

    try {
      await signOut(auth);
      router.push("/choose-profile");
    } catch (err) {
      console.error(err);
    } finally {
      setIsNavigating(false);
    }
  };

  const navLinks = [
    { href: "/profile", icon: <FaUserAlt />, label: "Profile" },
    userType !== "child" && {
      href: "/discovery",
      icon: <FaCompass />,
      label: "Discover",
    },
    { href: "/about", icon: <FaInfo />, label: "About" },
    { href: "/contact", icon: <FaEnvelopeOpenText />, label: "Contact" },
    ...(isAdmin
      ? [
          {
            href: "/admin",
            icon: <FaUserAlt className="h-4 w-4" />,
            label: "Admin",
          },
        ]
      : []),
    { onClick: handleLogout, icon: <FaSignOutAlt />, label: "Logout" },
  ].filter(Boolean);

  return (
    <nav
      ref={containerRef}
      className="w-full bg-blue-100 px-4 py-3 flex justify-around items-center text-zinc-900 border-t rounded-b-2xl shadow-md"
    >
      <button
        onClick={() => {
          logButtonEvent(isAdmin ? "Admin" : "inbox", "bottom-nav-bar");
          handleNavigation(isAdmin ? "/admin" : "/inbox");
        }}
        className="flex flex-col items-center hover:bg-blue-400/40 rounded-xl p-2 transition"
      >
        {isAdmin ? (
          <FaUserAlt className="h-4 w-4" />
        ) : (
          <FaInbox className="h-4 w-4" />
        )}
        <span className="text-sm">
          {isAdmin ? "Admin" : "Inbox"}
        </span>
      </button>

      {userType !== "child" && (
        <button
          onClick={() => {
            logButtonEvent("donate", "bottom-nav-bar");
            handleNavigation("/donate");
          }}
          className="flex flex-col items-center hover:bg-blue-400/40 rounded-xl p-2 transition"
        >
          <FaHandHoldingHeart className="h-4 w-4" />
          <span className="text-sm">Sponsor</span>
        </button>
      )}

      <div className="relative">
        <button
          onClick={() => setIsMenuOpen((v) => !v)}
          aria-haspopup="menu"
          aria-expanded={isMenuOpen}
          data-menu-trigger="true"
          className="flex flex-col items-center hover:bg-blue-400/40 rounded-xl p-2 transition"
        >
          <FaBars className="h-4 w-4" />
          <span className="text-sm">Menu</span>
        </button>

        {isMenuOpen && (
          <div
            className="absolute bottom-full right-0 mb-3 w-48 bg-blue-200 rounded-xl shadow-lg p-2"
            onClick={(e) => e.stopPropagation()}
          >
            {navLinks.map((link) => (
              <button
                key={link.label || link.href}
                role="menuitem"
                onClick={
                  link.onClick
                    ? link.onClick
                    : () => {
                      logButtonEvent(link.label || link.href, "bottom-nav-bar");
                      handleNavigation(link.href)
                    }
                }
                className="flex items-center gap-2 p-2 hover:bg-blue-400/50 rounded-lg w-full"
              >
                {link.icon}
                <span className="text-sm">{link.label}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </nav>
  );
}
