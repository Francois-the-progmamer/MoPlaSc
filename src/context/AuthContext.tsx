import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  User,
} from 'firebase/auth';
import { auth, googleAuthProvider } from '../lib/firebase';
import { normalizeCurrencyCode } from '../lib/currency';

export type AuthErrorCode =
  | 'invalidEmail'
  | 'wrongCredentials'
  | 'emailInUse'
  | 'weakPassword'
  | 'tooManyRequests'
  | 'popupClosed'
  | 'emailAuthDisabled'
  | 'genericAuth';

const SESSION_CURRENCY_PREFIX = 'moplasc_session_currency_';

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
  getIdToken: () => Promise<string>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function mapFirebaseAuthCode(err: unknown): AuthErrorCode {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';

  switch (code) {
    case 'auth/invalid-email':
      return 'invalidEmail';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'wrongCredentials';
    case 'auth/email-already-in-use':
      return 'emailInUse';
    case 'auth/weak-password':
      return 'weakPassword';
    case 'auth/too-many-requests':
      return 'tooManyRequests';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'popupClosed';
    case 'auth/operation-not-allowed':
      return 'emailAuthDisabled';
    default:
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

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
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
      const credential = await signInWithPopup(auth, googleAuthProvider);
      if (credential.user && !getStoredSessionCurrency(credential.user.uid)) {
        setSessionCurrency(null);
        setNeedsSessionCurrency(true);
      }
    } catch (err: unknown) {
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
        setUser(auth.currentUser);
      }
      setSessionCurrency(null);
      setNeedsSessionCurrency(true);
    } catch (err: unknown) {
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
    setAuthErrorCode(null);
    clearStoredSessionCurrencies();
    setSessionCurrency(null);
    setNeedsSessionCurrency(false);
    await signOut(auth);
  };

  const getIdToken = async () => {
    if (!auth.currentUser) {
      throw new Error('No authenticated user session.');
    }
    return auth.currentUser.getIdToken();
  };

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
