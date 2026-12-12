import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { setUnauthorizedHandler } from '../api/client';
import { clearSession, loadSession, saveSession } from '../api/session';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [isLoading, setIsLoading] = useState(true);

  const signOut = useCallback(async () => {
    await clearSession();
    setSession(null);
  }, []);

  const signIn = useCallback(async (accessToken, user) => {
    await saveSession(accessToken, user);
    setSession({ accessToken, user });
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(signOut);
    loadSession()
      .then((saved) => setSession(saved))
      .finally(() => setIsLoading(false));
  }, [signOut]);

  const value = useMemo(
    () => ({ user: session?.user || null, isSignedIn: !!session, isLoading, signIn, signOut }),
    [session, isLoading, signIn, signOut]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
