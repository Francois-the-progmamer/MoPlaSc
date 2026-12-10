import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  getRedirectResult,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateProfile,
  User,
} from 'firebase/auth';
import {
  auth,
  browserPopupRedirectResolver,
  googleAuthProvider,
  isCapacitorNative,
} from '../lib/firebase';
import { normalizeCurrencyCode } from '../lib/currency';

export type AuthErrorCode =
  | 'invalidEmail'
  | 'missingPassword'
  | 'wrongCredentials'
  | 'emailInUse'
  | 'weakPassword'
  | 'tooManyRequests'
  | 'popupClosed'
  | 'popupBlocked'
  | 'unauthorizedDomain'
  | 'networkError'
  | 'userDisabled'
  | 'emailAuthDisabled'
  | 'unsupportedEnvironment'
  | 'genericAuth';

const SESSION_CURRENCY_PREFIX = 'moplasc_session_currency_';
const REDIRECT_PENDING_KEY = 'moplasc_pending_redirect_auth';

function getStoredSessionCurrency(uid: string): string | null {
  try {
    const val = sessionStorage.getItem(`${SESSION_CURRENCY_PREFIX}${uid}`);
    return val ? normalizeCurrencyCode(val, 'RWF') : null;
  } catch {
    return null;
  }
}

function storeSessionCurrency(uid: string, currency: string): string {
  const safe = normalizeCurrencyCode(currency, 'RWF');
  try {
    sessionStorage.setItem(`${SESSION_CURRENCY_PREFIX}${uid}`, safe);
  } catch {
    // Ignore storage unavailability
  }
  return safe;
}

function clearStoredSessionCurrencies(): void {
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < sessionStorage.length; i += 1) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith(SESSION_CURRENCY_PREFIX)) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      sessionStorage.removeItem(k);
    }
  } catch {
    // Ignore storage unavailability
  }
}

function hasPendingRedirectFlag(): boolean {
  try {
    return sessionStorage.getItem(REDIRECT_PENDING_KEY) === '1';
  } catch {
    return false;
  }
}

function setPendingRedirectFlag(active: boolean): void {
  try {
    if (active) {
      sessionStorage.setItem(REDIRECT_PENDING_KEY, '1');
    } else {
      sessionStorage.removeItem(REDIRECT_PENDING_KEY);
    }
  } catch {
    // Ignore storage unavailability
  }
}

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  authErrorCode: AuthErrorCode | null;
  sessionCurrency: string | null;
  needsSessionCurrency: boolean;
  confirmSessionCurrency: (currency: string) => void;
  clearAuthError: () => void;
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signUpWithEmail: (fullName: string, email: string, password: string) => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  logout: () => Promise<void>;
  getIdToken: (forceRefresh?: boolean) => Promise<string>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function extractFirebaseErrorCode(err: unknown): string {
  return typeof err === 'object' && err !== null && 'code' in err
    ? String((err as { code?: unknown }).code)
    : '';
}

function mapFirebaseAuthCode(err: unknown): AuthErrorCode {
  const code = extractFirebaseErrorCode(err);

  switch (code) {
    case 'auth/invalid-email':
      return 'invalidEmail';
    case 'auth/missing-password':
      return 'missingPassword';
    case 'auth/invalid-credential':
    case 'auth/invalid-login-credentials':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'wrongCredentials';
    case 'auth/email-already-in-use':
    case 'auth/credential-already-in-use':
      return 'emailInUse';
    case 'auth/weak-password':
      return 'weakPassword';
    case 'auth/too-many-requests':
      return 'tooManyRequests';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
    case 'auth/redirect-cancelled-by-user':
      return 'popupClosed';
    case 'auth/popup-blocked':
      return 'popupBlocked';
    case 'auth/unauthorized-domain':
      return 'unauthorizedDomain';
    case 'auth/network-request-failed':
      return 'networkError';
    case 'auth/user-disabled':
      return 'userDisabled';
    case 'auth/operation-not-allowed':
    case 'auth/admin-restricted-operation':
      return 'emailAuthDisabled';
    case 'auth/operation-not-supported-in-this-environment':
    case 'auth/web-storage-unsupported':
      return 'unsupportedEnvironment';
    default:
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return 'networkError';
      }
      return 'genericAuth';
  }
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [authErrorCode, setAuthErrorCode] = useState<AuthErrorCode | null>(null);
  const [sessionCurrency, setSessionCurrency] = useState<string | null>(null);
  const [needsSessionCurrency, setNeedsSessionCurrency] = useState(false);
  const pendingSignUpRef = useRef(false);

  useEffect(() => {
    const redirectPending = hasPendingRedirectFlag();
    if (redirectPending || isCapacitorNative()) {
      void getRedirectResult(auth, browserPopupRedirectResolver)
        .then((res) => {
          setPendingRedirectFlag(false);
          if (res?.user && !getStoredSessionCurrency(res.user.uid)) {
            setSessionCurrency(null);
            setNeedsSessionCurrency(true);
          }
        })
        .catch((err) => {
          setPendingRedirectFlag(false);
          const code = extractFirebaseErrorCode(err);
          const isBenignPassiveError =
            !redirectPending &&
            (code === 'auth/operation-not-supported-in-this-environment' ||
              code === 'auth/web-storage-unsupported' ||
              code === 'auth/missing-initial-state' ||
              code === 'auth/no-auth-event');
          if (err && !isBenignPassiveError) {
            setAuthErrorCode(mapFirebaseAuthCode(err));
          }
        });
    }

    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      if (pendingSignUpRef.current) {
        return;
      }
      setUser(firebaseUser);
      if (firebaseUser) {
        const stored = getStoredSessionCurrency(firebaseUser.uid);
        if (stored) {
          setSessionCurrency(stored);
          setNeedsSessionCurrency(false);
        } else {
          setSessionCurrency(null);
          setNeedsSessionCurrency(true);
        }
      } else {
        setSessionCurrency(null);
        setNeedsSessionCurrency(false);
      }
      setLoading(false);
    });
    return () => unsubscribe();
  }, []);

  const clearAuthError = () => setAuthErrorCode(null);

  const confirmSessionCurrency = (currency: string) => {
    const current = auth.currentUser;
    if (!current) return;
    const saved = storeSessionCurrency(current.uid, currency);
    setSessionCurrency(saved);
    setNeedsSessionCurrency(false);
  };

  const signInWithGoogle = async () => {
    setAuthErrorCode(null);
    clearStoredSessionCurrencies();
    setSessionCurrency(null);
    try {
      const credential = await signInWithPopup(
        auth,
        googleAuthProvider,
        browserPopupRedirectResolver
      );
      if (credential.user && !getStoredSessionCurrency(credential.user.uid)) {
        setSessionCurrency(null);
        setNeedsSessionCurrency(true);
      }
    } catch (err: unknown) {
      const code = extractFirebaseErrorCode(err);
      if (
        isCapacitorNative() &&
        (code === 'auth/popup-blocked' ||
          code === 'auth/operation-not-supported-in-this-environment')
      ) {
        try {
          setPendingRedirectFlag(true);
          await signInWithRedirect(
            auth,
            googleAuthProvider,
            browserPopupRedirectResolver
          );
          return;
        } catch (redirectErr) {
          setPendingRedirectFlag(false);
          setAuthErrorCode(mapFirebaseAuthCode(redirectErr));
          throw redirectErr;
        }
      }
      setAuthErrorCode(mapFirebaseAuthCode(err));
      throw err;
    }
  };

  const signInWithEmail = async (email: string, password: string) => {
    setAuthErrorCode(null);
    clearStoredSessionCurrencies();
    setSessionCurrency(null);
    try {
      const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
      if (credential.user && !getStoredSessionCurrency(credential.user.uid)) {
        setSessionCurrency(null);
        setNeedsSessionCurrency(true);
      }
    } catch (err: unknown) {
      setAuthErrorCode(mapFirebaseAuthCode(err));
      throw err;
    }
  };

  const signUpWithEmail = async (
    fullName: string,
    email: string,
    password: string
  ) => {
    setAuthErrorCode(null);
    clearStoredSessionCurrencies();
    setSessionCurrency(null);
    pendingSignUpRef.current = true;
    try {
      const credential = await createUserWithEmailAndPassword(
        auth,
        email.trim(),
        password
      );
      const cleanName = fullName.trim();
      if (cleanName) {
        await updateProfile(credential.user, { displayName: cleanName });
        await credential.user.reload();
        await credential.user.getIdToken(true);
      }
      pendingSignUpRef.current = false;
      setUser(auth.currentUser ?? credential.user);
      setSessionCurrency(null);
      setNeedsSessionCurrency(true);
      setLoading(false);
    } catch (err: unknown) {
      pendingSignUpRef.current = false;
      if (auth.currentUser) {
        setUser(auth.currentUser);
        if (!getStoredSessionCurrency(auth.currentUser.uid)) {
          setSessionCurrency(null);
          setNeedsSessionCurrency(true);
        }
        setLoading(false);
      }
      setAuthErrorCode(mapFirebaseAuthCode(err));
      throw err;
    }
  };

  const sendPasswordReset = async (email: string) => {
    setAuthErrorCode(null);
    try {
      await sendPasswordResetEmail(auth, email.trim());
    } catch (err: unknown) {
      setAuthErrorCode(mapFirebaseAuthCode(err));
      throw err;
    }
  };

  const logout = async () => {
    pendingSignUpRef.current = false;
    setAuthErrorCode(null);
    clearStoredSessionCurrencies();
    setSessionCurrency(null);
    setNeedsSessionCurrency(false);
    await signOut(auth);
  };

  const getIdToken = useCallback(async (forceRefresh = false) => {
    if (!auth.currentUser) {
      throw new Error('No authenticated user session.');
    }
    return auth.currentUser.getIdToken(Boolean(forceRefresh));
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        authErrorCode,
        sessionCurrency,
        needsSessionCurrency,
        confirmSessionCurrency,
        clearAuthError,
        signInWithGoogle,
        signInWithEmail,
        signUpWithEmail,
        sendPasswordReset,
        logout,
        getIdToken,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
