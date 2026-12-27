"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { api, ApiError, onExpiredSession, type Profile, type ProfilePatch, type TokenResponse } from "@/lib/api";

const tokenKey = "twiggy.genie.session";
type Session = { token: string; profile: Profile };
type AuthContextValue = {
  session: Session | null;
  restoring: boolean;
  restoreError: string | null;
  sessionExpired: boolean;
  retryRestore: () => void;
  signIn: (request: () => Promise<TokenResponse>) => Promise<void>;
  signOut: () => void;
  saveProfile: (patch: ProfilePatch) => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [restoring, setRestoring] = useState(true);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [restoreAttempt, setRestoreAttempt] = useState(0);

  function signOut() {
    try {
      localStorage.removeItem(tokenKey);
    } catch {
      // Browser storage may be disabled.
    }
    setSession(null);
    setRestoreError(null);
    setSessionExpired(false);
  }

  function retryRestore() {
    setRestoreError(null);
    setRestoring(true);
    setRestoreAttempt((attempt) => attempt + 1);
  }

  useEffect(() => {
    function syncSession(event: StorageEvent) {
      if (event.storageArea !== localStorage || (event.key !== tokenKey && event.key !== null)) return;
      setSession(null);
      retryRestore();
    }
    window.addEventListener("storage", syncSession);
    return () => window.removeEventListener("storage", syncSession);
  }, []);

  useEffect(() => onExpiredSession((token) => {
    let activeToken = session?.token;
    try {
      activeToken = localStorage.getItem(tokenKey) ?? activeToken;
    } catch {
      // Compare against the in-memory session if storage is disabled.
    }
    if (activeToken !== token) return;
    signOut();
    setSessionExpired(true);
  }), [session?.token]);

  useEffect(() => {
    const controller = new AbortController();

    async function restore() {
      let token: string | null = null;
      try {
        token = localStorage.getItem(tokenKey);
        if (token) {
          const profile = await api.getProfile(token, controller.signal);
          if (!controller.signal.aborted && localStorage.getItem(tokenKey) === token) {
            setSession({ token, profile });
          }
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) {
          if (localStorage.getItem(tokenKey) === token) signOut();
        } else {
          setRestoreError(error instanceof ApiError ? error.message : "Couldn’t restore your session.");
        }
      } finally {
        if (!controller.signal.aborted) setRestoring(false);
      }
    }

    void restore();
    return () => controller.abort();
  }, [restoreAttempt]);

  async function signIn(request: () => Promise<TokenResponse>) {
    setSessionExpired(false);
    const { token } = await request();
    try {
      localStorage.setItem(tokenKey, token);
    } catch {
      // Preserve this login in memory when browser storage is unavailable.
      const profile = await api.getProfile(token);
      setSession({ token, profile });
      return;
    }
    retryRestore();
  }

  async function saveProfile(patch: ProfilePatch) {
    if (!session) throw new Error("Sign in to update your profile.");
    const { token } = session;
    const profile = await api.updateProfile(token, patch);
    setSession((current) => current?.token === token ? { token, profile } : current);
  }

  return (
    <AuthContext.Provider value={{ session, restoring, restoreError, sessionExpired, retryRestore, signIn, signOut, saveProfile }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const auth = useContext(AuthContext);
  if (!auth) throw new Error("useAuth requires AuthProvider");
  return auth;
}
